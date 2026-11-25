import {
  createConnection,
  Diagnostic,
  DiagnosticSeverity,
  DidChangeConfigurationNotification,
  Hover,
  InitializeParams,
  InitializeResult,
  Location,
  MarkupKind,
  ProposedFeatures,
  TextDocuments,
  TextDocumentSyncKind,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import {
  analyzeProject,
  CalDiagnostic,
  describeTarget,
  FileAnalysis,
  loadConfig,
  pathKey,
  ProjectAnalysis,
  Reference,
  targetLocation,
  TOOL_VERSION,
} from '@cal-workbench/core';

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

let root: string | undefined;
let debounceMs = 300;
let current: ProjectAnalysis | undefined;
/** Text of each overlay as analysed in `current`, keyed by path key. */
let analysedOverlayText = new Map<string, string>();
let filesByKey = new Map<string, FileAnalysis>();
let published = new Set<string>();
let generation = 0;
let timer: NodeJS.Timeout | undefined;
let running: Promise<void> | undefined;
let rerunRequested = false;
let abort: AbortController | undefined;

const log = (m: string) => connection.console.log(`[C/AL] ${m}`);

/** VS Code-style URI for a file system path, so diagnostics and documents share one URI. */
function uriFor(absolutePath: string): string {
  return URI.file(absolutePath).toString();
}

function keyOfUri(uri: string): string | undefined {
  const u = URI.parse(uri);
  return u.scheme === 'file' ? pathKey(u.fsPath) : undefined;
}

function toLspSeverity(s: CalDiagnostic['severity']): DiagnosticSeverity | undefined {
  switch (s) {
    case 'error':
      return DiagnosticSeverity.Error;
    case 'warning':
      return DiagnosticSeverity.Warning;
    case 'info':
      return DiagnosticSeverity.Information;
    default:
      return undefined; // hidden: not shown (ANA-005)
  }
}

function toLspDiagnostic(d: CalDiagnostic): Diagnostic | undefined {
  const severity = toLspSeverity(d.severity);
  if (severity === undefined) return undefined;
  return {
    range: d.range,
    severity,
    code: d.id,
    codeDescription: d.helpUri ? { href: d.helpUri } : undefined,
    source: 'C/AL Workbench',
    message: d.message,
    relatedInformation: d.relatedInformation?.map((r) => ({ location: { uri: r.location.uri, range: r.location.range }, message: r.message })),
  };
}

function overlays(): Map<string, { text: string; uri: string }> {
  const m = new Map<string, { text: string; uri: string }>();
  for (const doc of documents.all()) {
    const k = keyOfUri(doc.uri);
    if (k) m.set(k, { text: doc.getText(), uri: doc.uri });
  }
  return m;
}

async function analyseNow(): Promise<void> {
  if (!root) return;
  const myGeneration = ++generation;
  abort?.abort();
  const controller = new AbortController();
  abort = controller;
  const ov = overlays();
  const started = Date.now();
  let analysis: ProjectAnalysis;
  try {
    analysis = await analyzeProject({ root, loaded: loadConfig(root), overlays: ov, signal: controller.signal, uriFor });
  } catch (e) {
    if (controller.signal.aborted) return;
    log(`analysis failed: ${(e as Error).stack ?? e}`);
    return;
  }
  // Never let an older run overwrite a newer one (UX-003, S08 acceptance).
  if (myGeneration !== generation) return;
  current = analysis;
  analysedOverlayText = new Map([...ov].map(([k, v]) => [k, v.text]));
  filesByKey = new Map(analysis.files.filter((f) => f.file.path).map((f) => [pathKey(f.file.path!), f]));

  const byUri = new Map<string, Diagnostic[]>();
  for (const f of analysis.files) byUri.set(f.file.uri, []);
  for (const d of analysis.diagnostics) {
    const ld = toLspDiagnostic(d);
    if (ld) (byUri.get(d.uri) ?? byUri.set(d.uri, []).get(d.uri)!).push(ld);
  }
  for (const [uri, diagnostics] of byUri) connection.sendDiagnostics({ uri, diagnostics });
  for (const uri of published) if (!byUri.has(uri)) connection.sendDiagnostics({ uri, diagnostics: [] });
  published = new Set(byUri.keys());
  log(`analysed ${analysis.coverage.filesDiscovered} files, ${analysis.coverage.objectsIndexed} objects in ${Date.now() - started} ms (snapshot ${analysis.snapshotId}, coverage ${analysis.coverage.status})`);
}

function runAnalysis(): Promise<void> {
  if (running) {
    rerunRequested = true;
    return running;
  }
  running = (async () => {
    do {
      rerunRequested = false;
      await analyseNow();
    } while (rerunRequested);
  })().finally(() => {
    running = undefined;
  });
  return running;
}

function schedule(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void runAnalysis();
  }, debounceMs);
}

function isFresh(): boolean {
  if (!current || timer || running) return false;
  for (const doc of documents.all()) {
    const k = keyOfUri(doc.uri);
    if (k && filesByKey.has(k) && analysedOverlayText.get(k) !== doc.getText()) return false;
  }
  return true;
}

/** Make sure language features answer from the latest text (no stale offsets). */
async function ensureFresh(): Promise<void> {
  if (isFresh()) return;
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  await runAnalysis();
  if (!isFresh()) await runAnalysis();
}

async function referenceAt(uri: string, position: { line: number; character: number }): Promise<{ ref: Reference; file: FileAnalysis } | undefined> {
  await ensureFresh();
  const k = keyOfUri(uri);
  const file = k ? filesByKey.get(k) : undefined;
  if (!file?.bind) return undefined;
  let offset: number;
  try {
    offset = file.file.lineMap.offsetAt(position);
  } catch {
    return undefined;
  }
  const ref = file.bind.references.find((r) => r.start <= offset && offset <= r.end);
  return ref ? { ref, file } : undefined;
}

connection.onInitialize((params: InitializeParams): InitializeResult => {
  const folder = params.workspaceFolders?.[0]?.uri ?? params.rootUri ?? undefined;
  if (folder) root = URI.parse(folder).fsPath;
  const init = params.initializationOptions as { debounceMs?: number } | undefined;
  if (typeof init?.debounceMs === 'number' && init.debounceMs >= 0) debounceMs = init.debounceMs;
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      definitionProvider: true,
      hoverProvider: true,
    },
    serverInfo: { name: 'C/AL Workbench Language Server', version: TOOL_VERSION },
  };
});

connection.onInitialized(() => {
  void connection.client.register(DidChangeConfigurationNotification.type, undefined).catch(() => undefined);
  log(`root ${root ?? '(none)'}; debounce ${debounceMs} ms`);
  void runAnalysis();
});

connection.onRequest('calWorkbench/reanalyze', async () => {
  await runAnalysis();
  return current ? { snapshotId: current.snapshotId, coverage: current.coverage } : null;
});

documents.onDidChangeContent(() => schedule());
documents.onDidClose(() => schedule());
connection.onDidChangeWatchedFiles(() => schedule());

connection.onDefinition(async (params): Promise<Location | null> => {
  const hit = await referenceAt(params.textDocument.uri, params.position);
  if (!hit) return null;
  const loc = targetLocation(hit.ref.target);
  return loc ? { uri: loc.uri, range: loc.range } : null;
});

connection.onHover(async (params): Promise<Hover | null> => {
  const hit = await referenceAt(params.textDocument.uri, params.position);
  if (!hit) return null;
  const t = hit.ref.target;
  let text = '```\n' + describeTarget(t) + '\n```';
  if (t.kind === 'field' && t.object.extraction !== 'complete') text += '\n\n_Object not fully extracted; information may be incomplete._';
  if (t.kind === 'builtin') text += '\n\n_Built-in: signature and return type are not modelled yet._';
  return { contents: { kind: MarkupKind.Markdown, value: text }, range: hit.ref.range };
});

documents.listen(connection);
connection.listen();
