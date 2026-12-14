import {
  CodeAction,
  CodeActionKind,
  CompletionItem,
  CompletionItemKind,
  createConnection,
  FoldingRange,
  SemanticTokensBuilder,
  SignatureHelp,
  Diagnostic,
  DiagnosticSeverity,
  DidChangeWatchedFilesParams,
  DocumentSymbol,
  SymbolKind,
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
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import {
  analyzeProject,
  CalDiagnostic,
  CompletionKind,
  CONFIG_FILE,
  foldingRanges,
  LanguageServices,
  SEMANTIC_TOKEN_MODIFIERS,
  SEMANTIC_TOKEN_TYPES,
  semanticTokens,
  describeTarget,
  FileAnalysis,
  findReferences,
  ensureBound,
  ObjectSymbol,
  SymbolTarget,
  loadConfig,
  ParseCache,
  DeclarationCache,
  pathKey,
  ProjectAnalysis,
  Reference,
  targetLocation,
  TOOL_VERSION,
} from '@cal-workbench/core';

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

let debounceMs = 300;
/** The language server writes the declaration cache after its first run, then at most this often. */
const CACHE_SAVE_INTERVAL_MS = 5 * 60_000;
/** Workspace folders as file system paths (multi-root, WS-011). */
let workspaceFolders: string[] = [];

const log = (m: string) => connection.console.log(`[C/AL] ${m}`);

/**
 * URIs the client used for open documents, by path key. Clients spell file URIs differently
 * (`file:///F:/x` vs `file:///f%3A/x`); diagnostics must use the client's spelling, otherwise a
 * client sees every finding twice: once for its document and once for the "disk" URI.
 */
const clientUris = new Map<string, string>();
/** Spelling of the workspace folder URIs (`file:///F:/` without percent-encoding the colon). */
let rawDriveLetters = false;

function uriFor(absolutePath: string): string {
  const known = clientUris.get(pathKey(absolutePath));
  if (known) return known;
  const uri = URI.file(absolutePath).toString();
  return rawDriveLetters ? uri.replace(/^file:\/\/\/([a-z])%3A/i, (_m, d: string) => `file:///${d.toUpperCase()}:`) : uri;
}

function keyOfUri(uri: string): string | undefined {
  const u = URI.parse(uri);
  return u.scheme === 'file' ? pathKey(u.fsPath) : undefined;
}

function isInside(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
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

/**
 * One isolated project context per workspace folder with a calconfig.json (WS-011): own index,
 * own diagnostics, own analysis generation. Equal object IDs in different projects never mix.
 */
class Project {
  current?: ProjectAnalysis;
  private analysedOverlayText = new Map<string, string>();
  private filesByKey = new Map<string, FileAnalysis>();
  private published = new Set<string>();
  private generation = 0;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private rerunRequested = false;
  private abort?: AbortController;
  /** Unchanged files are not parsed again between runs (PKG-007). */
  private readonly parseCache = new ParseCache();
  /**
   * Same declaration cache as the CLI (`.calbuild/cache/declarations.json`, 0.3.9, B1): unchanged
   * files keep their declarations and results, only changed files and their dependents are bound.
   */
  private declCache?: DeclarationCache;
  private declCacheKey = '';
  private lastCacheSave = 0;
  /** Diagnostics last sent per URI (only changes are sent again). */
  private sent = new Map<string, string>();

  constructor(readonly root: string) {}

  owns(fsPath: string): boolean {
    return fsPath === this.root || isInside(this.root, fsPath);
  }

  private overlays(): Map<string, { text: string; uri: string; version: number }> {
    const m = new Map<string, { text: string; uri: string; version: number }>();
    for (const doc of documents.all()) {
      const u = URI.parse(doc.uri);
      if (u.scheme !== 'file' || projectFor(u.fsPath) !== this) continue;
      m.set(pathKey(u.fsPath), { text: doc.getText(), uri: doc.uri, version: doc.version });
    }
    return m;
  }

  private async analyseNow(): Promise<void> {
    const myGeneration = ++this.generation;
    this.abort?.abort();
    const controller = new AbortController();
    this.abort = controller;
    const ov = this.overlays();
    const started = Date.now();
    const hitsBefore = this.parseCache.hits;
    let analysis: ProjectAnalysis;
    try {
      const loaded = loadConfig(this.root);
      const key = `${loaded.config.build.directory}|${loaded.config.sources.encoding}`;
      if (!this.declCache || key !== this.declCacheKey) {
        this.declCache = DeclarationCache.load(this.root, loaded.config.build.directory, loaded.config.sources.encoding);
        this.declCacheKey = key;
        this.lastCacheSave = 0;
      }
      // Open documents are bound first; on the first run (no results yet, e.g. no cache: about a
      // minute on 9000 files) their findings are published as soon as they are known (0.3.11, B17/B23).
      // The list is taken when binding starts, so documents opened after the run began count too.
      const early = !this.current;
      analysis = await analyzeProject({
        root: this.root,
        loaded,
        overlays: ov,
        signal: controller.signal,
        uriFor,
        parseCache: this.parseCache,
        declarationCache: this.declCache,
        retainSyntax: 'overlays',
        bindFirst: () => this.openPaths(),
        onFileChecked: early ? (fa, diags) => this.publishEarly(fa, diags, myGeneration) : undefined,
      });
    } catch (e) {
      if (controller.signal.aborted) return;
      log(`analysis of ${this.root} failed: ${(e as Error).stack ?? e}`);
      return;
    }
    // Never let an older run overwrite a newer one (UX-003).
    if (myGeneration !== this.generation) return;
    this.current = analysis;
    // writing a large cache takes a moment: after the first run, then at most every 5 minutes
    if (Date.now() - this.lastCacheSave > CACHE_SAVE_INTERVAL_MS) this.saveCache();
    this.analysedOverlayText = new Map([...ov].map(([k, v]) => [k, v.text]));
    this.filesByKey = new Map(analysis.files.filter((f) => f.file.path).map((f) => [pathKey(f.file.path!), f]));
    this.publish(analysis, new Map([...ov.values()].map((o) => [o.uri, o.version])));
    const s = this.summary();
    void connection.sendNotification('calWorkbench/analysisFinished', { root: this.root, snapshotId: analysis.snapshotId, durationMs: Date.now() - started, coverage: analysis.coverage, summary: s });
    log(
      `${this.root}: ${analysis.coverage.filesDiscovered} files, ${analysis.coverage.objectsIndexed} objects in ${Date.now() - started} ms, ${this.parseCache.hits - hitsBefore} parses reused (snapshot ${analysis.snapshotId}, coverage ${analysis.coverage.status})`,
    );
  }

  /** Paths of the open documents of this project. */
  private openPaths(): string[] {
    const out: string[] = [];
    for (const doc of documents.all()) {
      const u = URI.parse(doc.uri);
      if (u.scheme === 'file' && projectFor(u.fsPath) === this) out.push(u.fsPath);
    }
    return out;
  }

  /** Findings of an open document during the first run, if the analysed text is the document's text. */
  private publishEarly(fa: FileAnalysis, diags: CalDiagnostic[], generation: number): void {
    if (generation !== this.generation || !fa.file.path) return;
    const doc = documents.all().find((d) => URI.parse(d.uri).scheme === 'file' && pathKey(URI.parse(d.uri).fsPath) === pathKey(fa.file.path!));
    if (!doc || doc.getText() !== fa.file.text) return;
    const diagnostics = diags.map(toLspDiagnostic).filter((d): d is Diagnostic => !!d);
    connection.sendDiagnostics({ uri: doc.uri, diagnostics, version: doc.version });
    this.sent.set(doc.uri, `${doc.version}|${JSON.stringify(diagnostics)}`);
    this.published.add(doc.uri);
    log(`${this.root}: ${path.basename(fa.file.path)} checked first (${diags.length} finding(s)) while the project is analysed`);
  }

  saveCache(): void {
    if (this.declCache?.save()) log(`${this.root}: declaration cache written`);
    this.lastCacheSave = Date.now();
  }

  /** Diagnostics carry the document version they were computed for (UX-003: no stale results). */
  private publish(analysis: ProjectAnalysis, versions: Map<string, number>, onlyUris?: Set<string>): void {
    const byUri = new Map<string, Diagnostic[]>();
    for (const f of analysis.files) if (!onlyUris || onlyUris.has(f.file.uri)) byUri.set(f.file.uri, []);
    for (const d of analysis.diagnostics) {
      if (onlyUris && !onlyUris.has(d.uri)) continue;
      const ld = toLspDiagnostic(d);
      if (!ld) continue;
      if (!byUri.has(d.uri)) byUri.set(d.uri, []);
      byUri.get(d.uri)!.push(ld);
    }
    // only what changed since the last run (0.3.9, B1: 18202 messages per run on 9101 files)
    for (const [uri, diagnostics] of byUri) {
      const version = versions.get(uri);
      const sig = `${version ?? ''}|${JSON.stringify(diagnostics)}`;
      if (this.sent.get(uri) === sig) continue;
      if (!this.sent.has(uri) && diagnostics.length === 0 && version === undefined) {
        this.sent.set(uri, sig); // nothing to clear
        continue;
      }
      connection.sendDiagnostics({ uri, diagnostics, version });
      this.sent.set(uri, sig);
    }
    if (onlyUris) {
      for (const uri of byUri.keys()) this.published.add(uri);
      return;
    }
    // deleted, renamed or newly excluded files: clear stale diagnostics (WS-012)
    for (const uri of this.published) {
      if (byUri.has(uri)) continue;
      connection.sendDiagnostics({ uri, diagnostics: [] });
      this.sent.delete(uri);
    }
    this.published = new Set(byUri.keys());
  }

  get isRunning(): boolean {
    return !!this.running || !!this.timer;
  }

  summary(): { errors: number; warnings: number; infos: number } | undefined {
    const d = this.current?.diagnostics;
    if (!d) return undefined;
    return { errors: d.filter((x) => x.severity === 'error').length, warnings: d.filter((x) => x.severity === 'warning').length, infos: d.filter((x) => x.severity === 'info').length };
  }

  /** Clears diagnostics published under a URI spelling that is no longer used. */
  forgetUri(uri: string): void {
    if (!this.published.has(uri)) return;
    connection.sendDiagnostics({ uri, diagnostics: [] });
    this.published.delete(uri);
    this.sent.delete(uri);
    this.schedule();
  }

  clear(): void {
    this.dispose();
    for (const uri of this.published) connection.sendDiagnostics({ uri, diagnostics: [] });
    this.published.clear();
    this.sent.clear();
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.abort?.abort();
    this.generation++;
  }

  run(): Promise<void> {
    if (this.running) {
      this.rerunRequested = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.rerunRequested = false;
        await this.analyseNow();
      } while (this.rerunRequested);
    })().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run();
    }, debounceMs);
  }

  private isFresh(): boolean {
    if (!this.current || this.timer || this.running) return false;
    for (const doc of documents.all()) {
      const k = keyOfUri(doc.uri);
      if (k && this.filesByKey.has(k) && this.analysedOverlayText.get(k) !== doc.getText()) return false;
    }
    return true;
  }

  /** Make sure language features answer from the latest text (no stale offsets). */
  async ensureFresh(): Promise<void> {
    if (this.isFresh()) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    await this.run();
    if (!this.isFresh()) await this.run();
  }

  /** File analysis of a document, with syntax tree and binding (rebuilt for files released after the run). */
  fileFor(uri: string): FileAnalysis | undefined {
    const k = keyOfUri(uri);
    const fa = k ? this.filesByKey.get(k) : undefined;
    if (fa && this.current) ensureBound(this.current, fa);
    return fa;
  }
}

const projects = new Map<string, Project>();

/** Innermost project containing the path. */
function projectFor(fsPath: string): Project | undefined {
  let best: Project | undefined;
  for (const p of projects.values()) if (p.owns(fsPath) && (!best || p.root.length > best.root.length)) best = p;
  return best;
}

function projectForUri(uri: string): Project | undefined {
  const u = URI.parse(uri);
  return u.scheme === 'file' ? projectFor(u.fsPath) : undefined;
}

/** Recompute the set of projects from workspace folders that contain calconfig.json. */
function refreshProjects(): void {
  const wanted = new Set(workspaceFolders.filter((f) => existsSync(path.join(f, CONFIG_FILE))).map((f) => pathKey(f)));
  for (const [key, p] of projects) {
    if (!wanted.has(key)) {
      p.clear();
      projects.delete(key);
      log(`project removed: ${p.root}`);
    }
  }
  for (const f of workspaceFolders) {
    const key = pathKey(f);
    if (wanted.has(key) && !projects.has(key)) {
      const p = new Project(f);
      projects.set(key, p);
      log(`project added: ${f}`);
      void p.run();
    }
  }
}

async function referenceAt(uri: string, position: { line: number; character: number }): Promise<{ ref: Reference; file: FileAnalysis } | undefined> {
  const project = projectForUri(uri);
  if (!project) return undefined;
  await project.ensureFresh();
  const file = project.fileFor(uri);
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
  const folders = params.workspaceFolders?.map((f) => f.uri) ?? (params.rootUri ? [params.rootUri] : []);
  workspaceFolders = folders.map((u) => URI.parse(u)).filter((u) => u.scheme === 'file').map((u) => u.fsPath);
  rawDriveLetters = folders.some((u) => /^file:\/\/\/[A-Za-z]:/.test(u));
  const init = params.initializationOptions as { debounceMs?: number } | undefined;
  if (typeof init?.debounceMs === 'number' && init.debounceMs >= 0) debounceMs = init.debounceMs;
  const supportsFolders = !!params.capabilities.workspace?.workspaceFolders;
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      definitionProvider: true,
      hoverProvider: true,
      referencesProvider: true,
      documentSymbolProvider: true,
      completionProvider: { triggerCharacters: ['.', ':'] },
      signatureHelpProvider: { triggerCharacters: ['(', ','], retriggerCharacters: [','] },
      semanticTokensProvider: { legend: { tokenTypes: [...SEMANTIC_TOKEN_TYPES], tokenModifiers: [...SEMANTIC_TOKEN_MODIFIERS] }, full: true },
      foldingRangeProvider: true,
      codeActionProvider: { codeActionKinds: [CodeActionKind.QuickFix] },
      workspace: supportsFolders ? { workspaceFolders: { supported: true, changeNotifications: true } } : undefined,
    },
    serverInfo: { name: 'C/AL Workbench Language Server', version: TOOL_VERSION },
  };
});

connection.onInitialized(() => {
  log(`workspace folders: ${workspaceFolders.join(', ') || '(none)'}; debounce ${debounceMs} ms`);
  refreshProjects();
  connection.workspace?.onDidChangeWorkspaceFolders?.((e) => {
    const removed = new Set(e.removed.map((f) => pathKey(URI.parse(f.uri).fsPath)));
    workspaceFolders = workspaceFolders.filter((f) => !removed.has(pathKey(f)));
    for (const f of e.added) workspaceFolders.push(URI.parse(f.uri).fsPath);
    refreshProjects();
  });
});

const projectStatus = () =>
  [...projects.values()].map((p) => ({ root: p.root, running: p.isRunning, snapshotId: p.current?.snapshotId, coverage: p.current?.coverage, summary: p.summary() }));

/**
 * Re-analyse all projects. `{ "wait": false }` returns at once with `status: "started"`; the
 * end of each run is announced with the notification `calWorkbench/analysisFinished`, and
 * `calWorkbench/status` answers the current state at any time. Without parameters (or with
 * `wait: true`) the request answers when the analysis is done (0.1 behaviour).
 */
connection.onRequest('calWorkbench/reanalyze', async (params?: { wait?: boolean }) => {
  const runs = Promise.all([...projects.values()].map((p) => p.run()));
  if (params && params.wait === false) {
    void runs;
    return { status: 'started', projects: projectStatus() };
  }
  await runs;
  return [...projects.values()].map((p) => ({ root: p.root, snapshotId: p.current?.snapshotId, coverage: p.current?.coverage }));
});

connection.onRequest('calWorkbench/status', () => ({ toolVersion: TOOL_VERSION, projects: projectStatus() }));

documents.onDidOpen((e) => {
  const u = URI.parse(e.document.uri);
  if (u.scheme !== 'file') return;
  const key = pathKey(u.fsPath);
  const before = clientUris.get(key);
  clientUris.set(key, e.document.uri);
  // a previous publish under another spelling of the same file must not linger
  if (before !== e.document.uri) projectForUri(e.document.uri)?.forgetUri(before ?? URI.file(u.fsPath).toString());
});
documents.onDidChangeContent((e) => projectForUri(e.document.uri)?.schedule());
documents.onDidClose((e) => projectForUri(e.document.uri)?.schedule());

connection.onDidChangeWatchedFiles((params: DidChangeWatchedFilesParams) => {
  // calconfig.json created/deleted: the set of projects may change
  if (params.changes.some((c) => URI.parse(c.uri).path.toLowerCase().endsWith(`/${CONFIG_FILE}`))) refreshProjects();
  const touched = new Set<Project>();
  for (const c of params.changes) {
    const p = projectForUri(c.uri);
    if (p) touched.add(p);
  }
  for (const p of touched) p.schedule();
});

type Pos = { line: number; character: number };
const before = (a: Pos, b: Pos) => a.line < b.line || (a.line === b.line && a.character <= b.character);
const contains = (r: { start: Pos; end: Pos }, p: Pos) => before(r.start, p) && before(p, r.end);

/** Target under the cursor: a reference, or a declaration (field, procedure, variable, object). */
async function targetAt(uri: string, position: Pos): Promise<{ target: SymbolTarget; project: Project } | undefined> {
  const project = projectForUri(uri);
  if (!project) return undefined;
  const hit = await referenceAt(uri, position);
  if (hit) return { target: hit.ref.target, project };
  const analysis = project.current;
  const file = project.fileFor(uri);
  if (!analysis || !file) return undefined;
  const key = keyOfUri(uri);
  const sameFile = (u: string) => keyOfUri(u) === key;
  // declarations of this file that are referenced in it (covers locals and parameters)
  for (const fa of [file]) {
    for (const r of fa.bind?.references ?? []) {
      const loc = targetLocation(r.target);
      if (loc && sameFile(loc.uri) && contains(loc.range, position)) return { target: r.target, project };
    }
  }
  const obj = file.objects[0];
  if (!obj) return undefined;
  for (const f of obj.fields) if (contains(f.location.range, position)) return { target: { kind: 'field', object: obj, field: f }, project };
  for (const p of obj.procedures) if (contains(p.location.range, position)) return { target: { kind: 'procedure', object: obj, procedure: p }, project };
  for (const g of obj.globals) if (contains(g.location.range, position)) return { target: { kind: 'variable', variable: g, scope: 'global' }, project };
  if (contains(obj.location.range, position)) return { target: { kind: 'object', object: obj }, project };
  return undefined;
}

/** "Configure rule …" for every C/AL diagnostic under the cursor (ANA-009); the client writes the ruleset. */
connection.onCodeAction((params): CodeAction[] => {
  const ids = [...new Set(params.context.diagnostics.filter((d) => d.source === 'C/AL Workbench' && typeof d.code === 'string').map((d) => d.code as string))];
  return ids
    .filter((id) => id !== 'CAL0007')
    .map((id) => ({ title: `Configure rule ${id}…`, kind: CodeActionKind.QuickFix, command: { title: `Configure rule ${id}…`, command: 'calWorkbench.configureRule', arguments: [id] } }));
});

/** Up-to-date file analysis and offset for a position (answers use the unsaved editor text). */
async function fileAt(uri: string, position?: Pos): Promise<{ project: Project; file: FileAnalysis; offset: number } | undefined> {
  const project = projectForUri(uri);
  if (!project) return undefined;
  await project.ensureFresh();
  const file = project.fileFor(uri);
  if (!file || !project.current) return undefined;
  let offset = 0;
  if (position) {
    try {
      offset = file.file.lineMap.offsetAt(position);
    } catch {
      return undefined;
    }
  }
  return { project, file, offset };
}

const COMPLETION_KIND: Record<CompletionKind, CompletionItemKind> = {
  variable: CompletionItemKind.Variable,
  field: CompletionItemKind.Field,
  procedure: CompletionItemKind.Function,
  method: CompletionItemKind.Method,
  function: CompletionItemKind.Function,
  keyword: CompletionItemKind.Keyword,
  enumMember: CompletionItemKind.EnumMember,
  object: CompletionItemKind.Class,
  namespace: CompletionItemKind.Module,
};

connection.onCompletion(async (params): Promise<CompletionItem[]> => {
  const at = await fileAt(params.textDocument.uri, params.position);
  if (!at) return [];
  const result = new LanguageServices(at.project.current!).completions(at.file, at.offset);
  return result.items.map((i, n) => ({
    label: i.label,
    kind: COMPLETION_KIND[i.kind],
    detail: i.detail,
    insertText: i.insertText,
    sortText: `${['variable', 'field', 'enumMember', 'object'].includes(i.kind) ? 0 : i.kind === 'procedure' || i.kind === 'method' ? 1 : 2}${String(n).padStart(5, '0')}`,
  }));
});

connection.onSignatureHelp(async (params): Promise<SignatureHelp | null> => {
  const at = await fileAt(params.textDocument.uri, params.position);
  if (!at) return null;
  const sig = new LanguageServices(at.project.current!).signature(at.file, at.offset);
  if (!sig) return null;
  return { signatures: [{ label: sig.label, parameters: sig.parameters.map((p) => ({ label: p })) }], activeSignature: 0, activeParameter: sig.activeParameter };
});

connection.languages.semanticTokens.on(async (params) => {
  const builder = new SemanticTokensBuilder();
  const at = await fileAt(params.textDocument.uri);
  if (!at) return builder.build();
  for (const t of semanticTokens(at.file)) {
    const mods = t.modifiers.reduce((m, x) => m | (1 << SEMANTIC_TOKEN_MODIFIERS.indexOf(x)), 0);
    builder.push(t.line, t.character, t.length, SEMANTIC_TOKEN_TYPES.indexOf(t.type), mods);
  }
  return builder.build();
});

connection.onFoldingRanges(async (params): Promise<FoldingRange[]> => {
  const at = await fileAt(params.textDocument.uri);
  return at ? foldingRanges(at.file) : [];
});

connection.onReferences(async (params): Promise<Location[]> => {
  const hit = await targetAt(params.textDocument.uri, params.position);
  if (!hit?.project.current) return [];
  return findReferences(hit.project.current, hit.target, params.context.includeDeclaration).map((l) => ({ uri: l.uri, range: l.range }));
});

function documentSymbols(obj: ObjectSymbol, whole: DocumentSymbol['range']): DocumentSymbol[] {
  const sym = (name: string, detail: string | undefined, kind: SymbolKind, range: DocumentSymbol['range'], children?: DocumentSymbol[]): DocumentSymbol => ({
    name: name || '(unnamed)',
    detail,
    kind,
    range,
    selectionRange: range,
    children,
  });
  const children: DocumentSymbol[] = [
    ...obj.fields.map((f) => sym(f.name, `${f.id} · ${f.dataType}`, SymbolKind.Field, f.location.range)),
    ...obj.globals.map((g) => sym(g.name, g.typeText, SymbolKind.Variable, g.location.range)),
    ...obj.procedures.map((p) => sym(p.name, p.local ? 'LOCAL' : undefined, p.kind === 'event' ? SymbolKind.Event : SymbolKind.Method, p.location.range)),
    ...obj.elements.filter((e) => e.name).map((e) => sym(e.name!, `${e.kind} · ${e.elementType}`, e.kind === 'dataItem' ? SymbolKind.Struct : SymbolKind.Property, e.location.range)),
  ];
  // the object spans the whole file so that every child lies inside it
  return [{ ...sym(`${obj.type} ${obj.id} ${obj.name}`, obj.extraction === 'complete' ? undefined : 'partial', SymbolKind.Class, whole, children), selectionRange: obj.location.range }];
}

connection.onDocumentSymbol(async (params): Promise<DocumentSymbol[]> => {
  const project = projectForUri(params.textDocument.uri);
  if (!project) return [];
  await project.ensureFresh();
  const fa = project.fileFor(params.textDocument.uri);
  const obj = fa?.objects[0];
  return obj && fa ? documentSymbols(obj, fa.file.lineMap.rangeOf(0, fa.file.text.length)) : [];
});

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
connection.onShutdown(() => {
  for (const p of projects.values()) p.saveCache();
});

connection.listen();
