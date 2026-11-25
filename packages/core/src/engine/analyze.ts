import { readFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseExport } from '../export-parser/parser';
import type { ExportParseResult } from '../export-parser/model';
import { SourceFile, sha256, sourceFileFromBytes, sourceFileFromText } from '../source-model/source-file';
import { detectUtf8Suspicion, findUnencodable } from '../source-model/encoding';
import { CalDiagnostic, helpUriFor, sortDiagnostics } from '../analyzers/diagnostics';
import { extractObjectSymbol } from '../symbols/extract';
import { ProjectIndex } from '../symbols/index-store';
import type { ObjectSymbol } from '../symbols/model';
import { Binder, BindResult } from '../binder/binder';
import { TOOL_VERSION } from '../version';
import { PLATFORM_MODEL_VERSION } from '../platform-model/builtins';
import { discoverSources } from './discover';
import { CONFIG_FILE, loadConfig, LoadedConfig, locateConfigProblem } from './config';

/** Hard per-file limit (§9.2: payload sizes). Larger files are reported, not parsed. */
export const MAX_FILE_BYTES = 64 * 1024 * 1024;

export interface FileAnalysis {
  file: SourceFile;
  parse?: ExportParseResult;
  /** Objects of this file that made it into the index. */
  objects: ObjectSymbol[];
  bind?: BindResult;
  diagnostics: CalDiagnostic[];
  /** File could not be fully extracted (syntax/structure errors, multiple objects, read error). */
  extractionGap: boolean;
}

export interface Coverage {
  status: 'complete-for-supported-scope' | 'partial';
  filesDiscovered: number;
  filesParsed: number;
  objectsIndexed: number;
  extractionGaps: number;
  unsupportedConstructs: number;
  missingExternalMetadata: number;
  unresolvedStaticReferences: number;
  /** Simple names the platform model could not resolve (reported as CAL9001 coverage). */
  unresolvedNames: number;
  /** Profile not confirmed in calconfig.json: exploration mode (§3.3). */
  profileConfirmed: boolean;
}

export interface ProjectAnalysis {
  root: string;
  loaded: LoadedConfig;
  files: FileAnalysis[];
  index: ProjectIndex;
  diagnostics: CalDiagnostic[];
  coverage: Coverage;
  snapshotId: string;
  targetProfile: string;
}

export interface AnalyzeOptions {
  root: string;
  loaded?: LoadedConfig;
  /**
   * Unsaved editor buffers keyed by absolute path (language server only). The CLI never
   * passes overlays (J3: no hidden reading of editor buffers).
   */
  overlays?: Map<string, { text: string; uri: string }>;
  signal?: AbortSignal;
  onProgress?: (p: { phase: 'discover' | 'read' | 'parse' | 'index' | 'bind'; done: number; total: number }) => void;
  /** Map absolute path -> URI (language server passes client URIs). */
  uriFor?: (absolutePath: string) => string;
}

export class AnalysisCancelledError extends Error {
  constructor() {
    super('Analysis cancelled.');
    this.name = 'AnalysisCancelledError';
  }
}

function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AnalysisCancelledError();
}

export function pathKey(p: string): string {
  const n = path.resolve(p);
  return process.platform === 'win32' ? n.toLowerCase() : n;
}

function fileDiagnostic(file: SourceFile, d: { id: string; message: string; start: number; end: number; severity: CalDiagnostic['severity']; category: CalDiagnostic['category'] }): CalDiagnostic {
  const len = file.text.length;
  const start = Math.min(Math.max(0, d.start), len);
  const end = Math.min(Math.max(start, d.end), len);
  return {
    id: d.id,
    category: d.category,
    severity: d.severity,
    message: d.message,
    uri: file.uri,
    file: file.relativePath,
    range: file.lineMap.rangeOf(start, end),
    confidence: 'certain',
    helpUri: helpUriFor(d.id),
  };
}

/** Maximum number of CAL0006 diagnostics per file; the message of the last one says how many more. */
const MAX_UNENCODABLE_REPORTS = 20;

/** WS-007 (UTF-8 suspicion on disk bytes) and WS-010 (unsavable characters in editor buffers). */
function encodingDiagnostics(file: SourceFile, rawBytes: Buffer | undefined): CalDiagnostic[] {
  const out: CalDiagnostic[] = [];
  if (rawBytes) {
    const s = detectUtf8Suspicion(rawBytes);
    if (s) {
      const d = fileDiagnostic(file, {
        id: 'CAL0008',
        severity: 'warning',
        category: 'core',
        message: `File contains ${s.sequences} byte sequence(s) that look like UTF-8, but is decoded as CP850. If the file was saved as UTF-8, umlauts appear garbled; re-export it from C/SIDE or convert it explicitly. The file was not changed.`,
        start: s.offset,
        end: Math.min(s.offset + 1, file.text.length),
      });
      d.confidence = 'heuristic';
      out.push(d);
    }
  }
  if (file.overlay && file.encoding === 'cp850') {
    const bad = findUnencodable(file.text);
    bad.slice(0, MAX_UNENCODABLE_REPORTS).forEach((u, i) => {
      const more = i === MAX_UNENCODABLE_REPORTS - 1 && bad.length > MAX_UNENCODABLE_REPORTS ? ` (${bad.length - MAX_UNENCODABLE_REPORTS} more in this file)` : '';
      out.push(
        fileDiagnostic(file, {
          id: 'CAL0006',
          severity: 'warning',
          category: 'core',
          message: `'${u.char}' (U+${u.codePoint.toString(16).toUpperCase().padStart(4, '0')}) cannot be saved as CP850 and would be lost on save${more}.`,
          start: u.offset,
          end: u.offset + u.char.length,
        }),
      );
    });
  }
  return out;
}

/** Configuration problems as diagnostics on calconfig.json (S02: understandable config errors). */
function configDiagnostics(root: string, loaded: LoadedConfig, uriFor: (p: string) => string): CalDiagnostic[] {
  if (!loaded.problems.length || !loaded.configPath) return [];
  const file = sourceFileFromText(loaded.rawText ?? '', { uri: uriFor(loaded.configPath), path: loaded.configPath, relativePath: CONFIG_FILE });
  return loaded.problems.map((p) => {
    const span = loaded.syntaxErrorOffset !== undefined && p.path === '' ? { start: loaded.syntaxErrorOffset, end: loaded.syntaxErrorOffset } : locateConfigProblem(file.text, p.path);
    return fileDiagnostic(file, { id: 'CAL0007', severity: 'error', category: 'core', message: p.message, start: span.start, end: span.end });
  });
}

const yieldToEventLoop = () => new Promise<void>((r) => setImmediate(r));

/**
 * Full project analysis on a consistent snapshot: discover → decode → parse export → collect
 * declarations → bind → coverage (§8). Pure with respect to the file system: nothing is written.
 */
export async function analyzeProject(opts: AnalyzeOptions): Promise<ProjectAnalysis> {
  const root = path.resolve(opts.root);
  const loaded = opts.loaded ?? loadConfig(root);
  const { config } = loaded;
  const uriFor = opts.uriFor ?? ((p: string) => pathToFileURL(p).href);

  opts.onProgress?.({ phase: 'discover', done: 0, total: 0 });
  const discovered = discoverSources(root, config);
  const total = discovered.files.length;
  const files: FileAnalysis[] = [];

  // read + parse
  for (let i = 0; i < discovered.files.length; i++) {
    checkCancelled(opts.signal);
    if (i % 50 === 0) {
      opts.onProgress?.({ phase: 'parse', done: i, total });
      await yieldToEventLoop();
    }
    const d = discovered.files[i];
    const overlay = opts.overlays?.get(pathKey(d.absolutePath));
    let file: SourceFile;
    let rawBytes: Buffer | undefined;
    try {
      if (overlay) {
        file = sourceFileFromText(overlay.text, { uri: overlay.uri, path: d.absolutePath, relativePath: d.relativePath });
      } else {
        const size = statSync(d.absolutePath).size;
        if (size > MAX_FILE_BYTES) throw new Error(`File is larger than ${MAX_FILE_BYTES} bytes.`);
        rawBytes = readFileSync(d.absolutePath);
        file = sourceFileFromBytes(rawBytes, { uri: uriFor(d.absolutePath), path: d.absolutePath, relativePath: d.relativePath, encoding: config.sources.encoding });
      }
    } catch (e) {
      const empty = sourceFileFromText('', { uri: uriFor(d.absolutePath), path: d.absolutePath, relativePath: d.relativePath });
      files.push({
        file: empty,
        objects: [],
        diagnostics: [fileDiagnostic(empty, { id: 'CAL0005', message: `File could not be read: ${(e as Error).message}`, start: 0, end: 0, severity: 'error', category: 'core' })],
        extractionGap: true,
      });
      continue;
    }
    const parse = parseExport(file.text);
    const diagnostics = parse.diagnostics.map((pd) => fileDiagnostic(file, pd));
    diagnostics.push(...encodingDiagnostics(file, rawBytes));
    const structuralErrors = parse.diagnostics.some((pd) => pd.severity === 'error');
    const multi = parse.objects.length > 1;
    files.push({ file, parse, objects: [], diagnostics, extractionGap: structuralErrors || multi });
  }
  opts.onProgress?.({ phase: 'parse', done: total, total });

  // declarations (PKG-005: all declarations before any binding)
  const index = new ProjectIndex();
  for (const fa of files) {
    if (!fa.parse || fa.parse.objects.length !== 1) continue;
    const node = fa.parse.objects[0];
    const sym = extractObjectSymbol(fa.file, node, fa.extractionGap);
    fa.objects.push(sym);
    index.add(sym);
  }
  opts.onProgress?.({ phase: 'index', done: index.size, total });

  // duplicate identities (WS-004)
  for (const [key, dups] of index.duplicates) {
    for (const o of dups) {
      const fa = files.find((f) => f.file.uri === o.uri)!;
      fa.extractionGap = true;
      fa.diagnostics.push({
        id: 'CAL0004',
        category: 'core',
        severity: 'error',
        message: `Duplicate object identity ${key.replace(':', ' ')}: declared in ${dups.length} files. The object is not indexed until the conflict is resolved.`,
        uri: o.uri,
        file: o.relativePath,
        range: o.location.range,
        confidence: 'certain',
        relatedInformation: dups.filter((x) => x !== o).map((x) => ({ location: x.location, message: `Also declared in ${x.relativePath}` })),
        helpUri: helpUriFor('CAL0004'),
      });
    }
  }

  // bind
  let bound = 0;
  for (const fa of files) {
    checkCancelled(opts.signal);
    if (fa.objects.length !== 1) continue;
    const sym = fa.objects[0];
    if (index.get(sym.type, sym.id) !== sym) continue; // duplicate: not bound
    if (bound % 50 === 0) {
      opts.onProgress?.({ phase: 'bind', done: bound, total: index.size });
      await yieldToEventLoop();
    }
    const binder = new Binder(fa.file, fa.parse!.objects[0], sym, index);
    fa.bind = binder.bind();
    fa.diagnostics.push(...fa.bind.diagnostics);
    bound++;
  }
  opts.onProgress?.({ phase: 'bind', done: bound, total: index.size });

  const coverage: Coverage = {
    status: 'complete-for-supported-scope',
    filesDiscovered: total,
    filesParsed: files.filter((f) => f.parse && f.parse.objects.length === 1 && !f.extractionGap).length,
    objectsIndexed: index.size,
    extractionGaps: files.filter((f) => f.extractionGap).length,
    unsupportedConstructs: 0,
    missingExternalMetadata: 0,
    unresolvedStaticReferences: 0,
    unresolvedNames: 0,
    profileConfirmed: loaded.profileConfirmed,
  };
  for (const fa of files) {
    if (fa.parse) coverage.unsupportedConstructs += fa.parse.structuralOnlySections + fa.parse.payloadSections;
    if (!fa.bind) continue;
    coverage.unsupportedConstructs += fa.bind.coverage.unsupportedConstructs;
    coverage.missingExternalMetadata += fa.bind.coverage.missingExternalMetadata;
    coverage.unresolvedStaticReferences += fa.bind.coverage.unresolvedStaticReferences;
    coverage.unresolvedNames += fa.bind.coverage.unresolvedNames;
  }
  if (
    coverage.extractionGaps > 0 ||
    coverage.unsupportedConstructs > 0 ||
    coverage.missingExternalMetadata > 0 ||
    coverage.unresolvedNames > 0 ||
    !coverage.profileConfirmed ||
    discovered.truncated
  ) {
    coverage.status = 'partial';
  }

  const targetProfile = config.target.version ?? 'unconfirmed';
  const snapshotId = sha256(
    JSON.stringify({
      tool: TOOL_VERSION,
      model: PLATFORM_MODEL_VERSION,
      profile: targetProfile,
      config: loaded.hash,
      files: files.map((f) => [f.file.relativePath, f.file.hash]),
    }),
  ).slice(0, 32);

  const diagnostics = sortDiagnostics([...configDiagnostics(root, loaded, uriFor), ...files.flatMap((f) => f.diagnostics)]);
  return { root, loaded, files, index, diagnostics, coverage, snapshotId, targetProfile };
}
