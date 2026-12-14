import { readFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseExport } from '../export-parser/parser';
import type { ExportParseResult } from '../export-parser/model';
import { SourceFile, releaseSourceText, sha256, sourceFileFromBytes, sourceFileFromText } from '../source-model/source-file';
import { ConfigEncoding, detectUtf8Suspicion, findUnencodable } from '../source-model/encoding';
import { CalDiagnostic, helpUriFor, sortDiagnostics } from '../analyzers/diagnostics';
import { extractObjectSymbol } from '../symbols/extract';
import { ProjectIndex } from '../symbols/index-store';
import type { ObjectSymbol } from '../symbols/model';
import { Binder, BindResult, trackMemberNames } from '../binder/binder';
import { TOOL_VERSION } from '../version';
import { PLATFORM_MODEL_VERSION } from '../platform-model/builtins';
import { findProfile, TargetProfile } from '../platform-model/profiles';
import type { ObjectNode } from '../export-parser/model';
import type { CodeSection, TriggerBody, TypeRef, VariableDecl } from '../cal-parser/ast';
import { discoverSources } from './discover';
import { runCops } from '../analyzers/cops';
import { actionToSeverity, COP_RULE_BY_ID, copHelpUri, RuleInfo } from '../analyzers/rules';
import { ruleCatalog } from './ruleset';
import { CONFIG_FILE, loadConfig, LoadedConfig, locateConfigProblem } from './config';
import { bloomMayContain, DeclarationCache, declarationHash, FileResult, MemberChange, nameBloom } from './decl-cache';
import { applyBaseline, loadBaseline } from './baseline';
import { ExternalObjects } from '../platform-model/system-objects';

/** Hard per-file limit (§9.2: payload sizes). Larger files are reported, not parsed. */
export const MAX_FILE_BYTES = 64 * 1024 * 1024;
/** A file modified less than this long ago gets no size/time stamp in the declaration cache. */
const STAMP_SETTLE_MS = 2000;

export interface FileAnalysis {
  file: SourceFile;
  parse?: ExportParseResult;
  /** Objects of this file that made it into the index. */
  objects: ObjectSymbol[];
  bind?: BindResult;
  diagnostics: CalDiagnostic[];
  /** File could not be fully extracted (syntax/structure errors, multiple objects, read error). */
  extractionGap: boolean;
  /** Objects (keys, `N:type:NAME` for name lookups) the binding of this file looked up (0.3.9). */
  deps?: string[];
  /** False when the file only contributed declarations (`check --files`): not bound, no diagnostics. */
  checked: boolean;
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
  /** Files whose code was checked; smaller than filesDiscovered with `check --files`. */
  filesChecked: number;
  /** Findings not reported because they are recorded in the baseline (analysis.baseline). */
  suppressedByBaseline: number;
  /**
   * What the counters above consist of, per counter and construct, largest first (0.3.9, B12),
   * e.g. `"unsupportedConstructs: methods of TESTPAGE": 4300`.
   */
  breakdown: Record<string, number>;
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
  /** Rule catalogue with effective actions for this project (S06). */
  rules: RuleInfo[];
  /** Work counters of this run (`calcheck --timings`, 0.3.6): where a cached run spends its time. */
  stats: AnalysisStats;
}

export interface AnalysisStats {
  filesRead: number;
  bytesRead: number;
  /** Files whose declarations came from the declaration cache. */
  declarationsFromCache: number;
  /** Files whose export text was parsed in this run. */
  filesParsed: number;
  /** Checked files whose diagnostics were reused from the cache (no binding). */
  resultsReused: number;
  filesBound: number;
  /** Files not read because size and modification time match the declaration cache. */
  filesUnchangedByStamp: number;
  /** Milliseconds spent in sub-steps of the parse phase (`--timings`): reading files, hashing them, declaration-cache lookups (including restoring cached results), decoding text and parsing. */
  ms: { read: number; hash: number; cache: number; decode: number; parse: number };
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
  /** Reuse export parses of unchanged content between runs (PKG-007; language server). */
  parseCache?: ParseCache;
  /**
   * Check only these files (absolute paths); every other file only contributes its declarations,
   * taken from the declaration cache when unchanged (`calcheck check --files`).
   */
  only?: string[];
  /** Persistent declarations of the previous run (CLI). */
  declarationCache?: DeclarationCache;
  /** Ignore analysis.baseline (`--no-baseline`). */
  ignoreBaseline?: boolean;
  /**
   * Keep syntax trees, bindings and decoded text after the run: 'all' (default), 'overlays' (only
   * editor buffers; language server) or 'none' (CLI). Released files can be bound again with
   * `bindFiles` (find references).
   */
  retainSyntax?: 'all' | 'overlays' | 'none';
  /**
   * Files (absolute paths) to bind before all others, asked for when binding starts (language server:
   * the open documents, 0.3.11, B17/B23). With `onFileChecked` their findings are known early.
   */
  bindFirst?: () => Iterable<string>;
  /** Called after each file of `bindFirst` is bound, with its findings after rule actions (not the final, sorted list). */
  onFileChecked?: (file: FileAnalysis, diagnostics: CalDiagnostic[]) => void;
}

/** Drops the syntax tree, binding and decoded text of a file (they are rebuilt on demand). */
function releaseSyntax(fa: FileAnalysis): void {
  fa.parse = undefined;
  fa.bind = undefined;
  releaseSourceText(fa.file);
}

/**
 * Content-addressed cache of export parse results. Keyed by encoding + content hash, so a changed
 * byte, a changed encoding setting or an edited overlay always parses again. Entries not used in
 * the latest run are dropped, so the cache never grows beyond one project snapshot.
 */
export class ParseCache {
  private entries = new Map<string, ExportParseResult>();
  private used = new Set<string>();
  hits = 0;
  misses = 0;

  get size(): number {
    return this.entries.size;
  }

  parse(key: string, text: string): ExportParseResult {
    this.used.add(key);
    const cached = this.entries.get(key);
    if (cached) {
      this.hits++;
      return cached;
    }
    this.misses++;
    const result = parseExport(text);
    this.entries.set(key, result);
    return result;
  }

  /** Called at the end of a completed run. */
  prune(): void {
    for (const k of [...this.entries.keys()]) if (!this.used.has(k)) this.entries.delete(k);
    this.used.clear();
  }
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

/** Maximum number of CAL0006 diagnostics (lines) per file; the message of the last one says how many more. */
const MAX_UNENCODABLE_REPORTS = 20;

/** WS-007 (UTF-8 files on disk) and WS-010 (unsavable characters in editor buffers). */
function encodingDiagnostics(file: SourceFile, rawBytes: Buffer | undefined, configured: ConfigEncoding): CalDiagnostic[] {
  const out: CalDiagnostic[] = [];
  const cp = configured.toUpperCase();
  if (rawBytes) {
    const s = detectUtf8Suspicion(rawBytes);
    if (s) {
      const d = fileDiagnostic(file, {
        id: 'CAL0008',
        severity: 'warning',
        category: 'core',
        message: `File is stored as UTF-8 (${s.bom ? 'with a UTF-8 byte order mark (BOM)' : `${s.sequences} multi-byte sequence(s)`}), not as ${cp}. It is analysed as UTF-8, but the Classic client imports text files as ${cp}: umlauts would be garbled. Convert the file to ${cp} before importing it. The file was not changed.`,
        start: s.offset,
        end: Math.min(s.offset + 1, file.text.length),
      });
      d.confidence = 'heuristic';
      out.push(d);
    }
  }
  // Editor buffers (WS-010) and UTF-8 files on disk: characters the code page cannot store would be
  // lost when the file is saved or converted to the code page.
  if (file.overlay || file.encoding === 'utf8') {
    // one finding per line, naming every character of the line (0.3.5: one per character was noise)
    const bad = findUnencodable(file.text, configured);
    const byLine = new Map<number, typeof bad>();
    for (const u of bad) {
      const line = file.lineMap.rangeOf(u.offset, u.offset).start.line;
      const list = byLine.get(line);
      if (list) list.push(u);
      else byLine.set(line, [u]);
    }
    const lines = [...byLine.values()];
    lines.slice(0, MAX_UNENCODABLE_REPORTS).forEach((list, i) => {
      const chars = [...new Map(list.map((u) => [u.char, u])).values()].map((u) => `'${u.char}' (U+${u.codePoint.toString(16).toUpperCase().padStart(4, '0')})`);
      const more = i === MAX_UNENCODABLE_REPORTS - 1 && lines.length > MAX_UNENCODABLE_REPORTS ? ` (${lines.length - MAX_UNENCODABLE_REPORTS} more line(s) in this file)` : '';
      const what = list.length === 1 ? `${chars[0]} cannot` : `${list.length} characters of this line (${chars.join(', ')}) cannot`;
      const last = list[list.length - 1];
      out.push(
        fileDiagnostic(file, {
          id: 'CAL0006',
          severity: 'warning',
          category: 'core',
          message: `${what} be saved as ${cp} (sources.encoding) and would be lost on ${file.overlay ? 'save' : `conversion to ${cp}`}${more}.`,
          start: list[0].offset,
          end: last.offset + last.char.length,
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

/** Ruleset problems are configuration errors located in the ruleset file (ANA-006). */
function rulesetDiagnostics(loaded: LoadedConfig, uriFor: (p: string) => string): CalDiagnostic[] {
  const rs = loaded.ruleset;
  if (!rs?.problems.length) return [];
  const file = sourceFileFromText(rs.rawText ?? '', { uri: uriFor(rs.absolutePath), path: rs.absolutePath, relativePath: rs.relativePath.replace(/\\/g, '/') });
  return rs.problems.map((p) => fileDiagnostic(file, { id: 'CAL0007', severity: 'error', category: 'core', message: p.message, start: p.start, end: p.end }));
}

/** Effective actions: `None` drops a cop finding; core rules can only be raised (or coverage hidden). */
function applyRuleActions(diagnostics: CalDiagnostic[], rules: Map<string, RuleInfo>): CalDiagnostic[] {
  const out: CalDiagnostic[] = [];
  for (const d of diagnostics) {
    const rule = rules.get(d.id.toUpperCase());
    if (!rule || rule.source === 'product') {
      out.push(d);
      continue;
    }
    if (rule.effectiveAction === 'None') continue;
    out.push({ ...d, severity: actionToSeverity(rule.effectiveAction) });
  }
  return out;
}

/** Drops findings that repeat the same rule, position and message (e.g. a cop visiting a node twice). */
function dedupeDiagnostics(list: CalDiagnostic[]): CalDiagnostic[] {
  const seen = new Set<string>();
  return list.filter((d) => {
    const k = `${d.id}|${d.range.start.line}:${d.range.start.character}|${d.range.end.line}:${d.range.end.character}|${d.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const yieldToEventLoop = () => new Promise<void>((r) => setImmediate(r));

/**
 * Yields to the event loop at most every `sliceMs` of work, so a language server stays responsive
 * (hover, completion, cancellation) while a large project (5000+ objects) is analysed.
 */
function timeSlicer(sliceMs = 25): () => Promise<void> | undefined {
  let last = performance.now();
  return () => {
    const now = performance.now();
    if (now - last < sliceMs) return undefined;
    last = now;
    return yieldToEventLoop().then(() => {
      last = performance.now();
    });
  };
}

/**
 * Full project analysis on a consistent snapshot: discover → decode → parse export → collect
 * declarations → bind → coverage (§8). Pure with respect to the file system: nothing is written.
 */
const EVENT_ATTRIBUTES = new Set(['EVENTSUBSCRIBER', 'INTEGRATION', 'BUSINESS']);

/**
 * Data types whose availability depends on the platform generation (S05, LNG-014). Only well
 * documented gates are listed; everything else is accepted for every profile.
 */
function typeGate(t: TypeRef, profile: TargetProfile): string | undefined {
  const name = t.name.toUpperCase();
  const g = profile.generation;
  const not = (what: string, since: string) => `${what} requires ${since}; not available in ${profile.displayName}.`;
  if (name === 'QUERY' && g < 2013) return not('Query variables', 'NAV 2013 or later');
  if (name === 'FILTERPAGEBUILDER' && g < 2013) return not('FilterPageBuilder', 'NAV 2013 or later');
  if (name === 'NOTIFICATION' && g < 2017) return not('Notification', 'NAV 2017 or later');
  if (name === 'DOTNET' && (g < 2009 || profile.id === 'NAV2009' || profile.id === 'NAV2009SP1')) return not('DotNet variables', 'NAV 2009 R2 or later');
  if (name === 'PAGE' && g < 2009) return not('Page variables', 'NAV 2009 or later');
  if ((name === 'FORM' || name === 'DATAPORT') && g >= 2013) {
    return `${name === 'FORM' ? 'Form' : 'Dataport'} variables were removed in NAV 2013; not available in ${profile.displayName}.`;
  }
  return undefined;
}

/** All declared types of an object: globals, parameters, return types and trigger/procedure locals. */
function collectTypeRefs(node: ObjectNode): TypeRef[] {
  const out: TypeRef[] = [];
  const addType = (t: TypeRef | undefined) => {
    for (let cur = t; cur; cur = cur.elementType) out.push(cur);
  };
  const addVars = (vars: VariableDecl[] | undefined) => vars?.forEach((v) => addType(v.type));
  const visit = (value: unknown, key: string): void => {
    if (!value || typeof value !== 'object' || key === 'body') return;
    if (Array.isArray(value)) {
      value.forEach((v) => visit(v, ''));
      return;
    }
    const o = value as Record<string, unknown>;
    if (key === 'code') {
      const code = o as unknown as CodeSection;
      addVars(code.variables);
      for (const p of code.procedures) {
        addVars(p.parameters);
        addType(p.returnType);
        addVars(p.variables);
      }
      return;
    }
    if (key === 'trigger') {
      addVars((o as unknown as TriggerBody).variables);
      return;
    }
    for (const [k, v] of Object.entries(o)) visit(v, k);
  };
  visit(node.sections, '');
  return out;
}

function profileDiagnostics(file: SourceFile, node: ObjectNode, profile: TargetProfile): CalDiagnostic[] {
  const out: CalDiagnostic[] = [];
  const warn = (id: string, message: string, start: number, end: number) =>
    out.push(fileDiagnostic(file, { id, message, start, end, severity: 'warning', category: 'core' }));
  if (!profile.objectTypes.includes(node.type)) {
    warn('CAL0011', `${node.type} objects do not exist in ${profile.displayName}. Check the target profile in calconfig.json.`, node.typeSpan.start, node.typeSpan.end);
  }
  for (const t of collectTypeRefs(node)) {
    const gate = typeGate(t, profile);
    if (gate) warn('CAL0013', gate, t.start, t.end);
  }
  for (const proc of node.sections.flatMap((s) => s.code?.procedures ?? [])) {
    for (const a of proc.attributes) {
      if (a.name.toUpperCase() === 'TRYFUNCTION' && profile.generation < 2016) {
        warn('CAL0013', `[TryFunction] requires NAV 2016 or later; not available in ${profile.displayName}.`, a.start, a.end);
      }
    }
  }
  if (!profile.events) {
    for (const section of node.sections) {
      for (const proc of section.code?.procedures ?? []) {
        for (const a of proc.attributes) {
          if (EVENT_ATTRIBUTES.has(a.name.toUpperCase())) {
            warn('CAL0012', `[${a.name}] requires events (NAV 2016 or later); not available in ${profile.displayName}.`, a.start, a.end);
          }
        }
      }
    }
  }
  return out;
}

type Pending = FileAnalysis & { cachedObjects?: ObjectSymbol[]; reuse?: FileResult; rawBytes?: Buffer; reader?: () => Buffer; reused?: FileResult['cov']; cov?: FileResult['cov']; reparse?: boolean; extracted?: ObjectSymbol; covDetail?: Record<string, number>; reusedDetail?: Record<string, number>; names?: string; refresh?: boolean };

export async function analyzeProject(opts: AnalyzeOptions): Promise<ProjectAnalysis> {
  const root = path.resolve(opts.root);
  const loaded = opts.loaded ?? loadConfig(root);
  const { config } = loaded;
  const stats: AnalysisStats = { filesRead: 0, bytesRead: 0, declarationsFromCache: 0, filesParsed: 0, resultsReused: 0, filesBound: 0, filesUnchangedByStamp: 0, ms: { read: 0, hash: 0, cache: 0, decode: 0, parse: 0 } };
  const now = () => performance.now();
  const parseInto = (fa: FileAnalysis, rawBytes: Buffer | undefined) => {
    const file = fa.file;
    stats.filesParsed++;
    let t = now();
    const text = file.text; // decoded on first use
    stats.ms.decode += now() - t;
    t = now();
    // the parse cache holds syntax trees between runs: only for editor buffers unless everything is retained
    const parse = opts.parseCache && (file.overlay || retain === 'all') ? opts.parseCache.parse(`${PLATFORM_MODEL_VERSION}:${file.overlay ? 'utf16' : config.sources.encoding}:${file.hash}`, text) : parseExport(text);
    stats.ms.parse += now() - t;
    fa.parse = parse;
    fa.diagnostics = parse.diagnostics.map((pd) => fileDiagnostic(file, pd));
    fa.diagnostics.push(...encodingDiagnostics(file, rawBytes, config.sources.encoding));
    fa.extractionGap = parse.diagnostics.some((pd) => pd.severity === 'error') || parse.objects.length > 1;
  };
  const uriFor = opts.uriFor ?? ((p: string) => pathToFileURL(p).href);
  const retain = opts.retainSyntax ?? 'all';
  /** Size and modification time of files read in this run, recorded in the declaration cache. */
  const stamps = new Map<string, [number, number, number]>();
  /** Parses a file; a file skipped by its stamp is read now. False (and CAL0005) when it cannot be read. */
  const parseFromDisk = (fa: FileAnalysis, rawBytes: Buffer | undefined, reader: (() => Buffer) | undefined): boolean => {
    if (!rawBytes && reader) {
      try {
        const t = now();
        rawBytes = reader();
        stats.ms.read += now() - t;
        stats.filesUnchangedByStamp--;
        stats.filesRead++;
        stats.bytesRead += rawBytes.length;
      } catch (e) {
        fa.parse = undefined;
        fa.objects = [];
        fa.extractionGap = true;
        fa.diagnostics = [fileDiagnostic(fa.file, { id: 'CAL0005', message: `File could not be read: ${(e as Error).message}`, start: 0, end: 0, severity: 'error', category: 'core' })];
        if (!files.includes(fa)) files.push(fa);
        return false;
      }
    }
    parseInto(fa, rawBytes);
    return true;
  };

  opts.onProgress?.({ phase: 'discover', done: 0, total: 0 });
  const discovered = discoverSources(root, config);
  const onlyKeys = opts.only ? new Set(opts.only.map((f) => pathKey(f))) : undefined;
  const total = discovered.files.length;
  const files: FileAnalysis[] = [];
  const slice = timeSlicer();

  // read + parse
  for (let i = 0; i < discovered.files.length; i++) {
    checkCancelled(opts.signal);
    if (i % 50 === 0) opts.onProgress?.({ phase: 'parse', done: i, total });
    await slice();
    const d = discovered.files[i];
    const checked = !onlyKeys || onlyKeys.has(pathKey(d.absolutePath));
    const overlay = opts.overlays?.get(pathKey(d.absolutePath));
    let file: SourceFile;
    let rawBytes: Buffer | undefined;
    let reader: (() => Buffer) | undefined;
    try {
      if (overlay) {
        file = sourceFileFromText(overlay.text, { uri: overlay.uri, path: d.absolutePath, relativePath: d.relativePath, encoding: config.sources.encoding });
      } else {
        const st = statSync(d.absolutePath);
        const size = st.size;
        if (size > MAX_FILE_BYTES) throw new Error(`File is larger than ${MAX_FILE_BYTES} bytes.`);
        const meta = { uri: uriFor(d.absolutePath), path: d.absolutePath, relativePath: d.relativePath, encoding: config.sources.encoding };
        // Same size, modification and change time (ctime: set by the file system on every write, also
        // when a tool resets the modification time; 0.3.9, B4) as in the last run: the cached hash
        // stands for the content
        // and the file is not read at all (R1 of the 0.3.7 run). Read on demand if it must be parsed.
        const stamped = opts.declarationCache?.hashByStamp(d.relativePath, size, st.mtimeMs, st.ctimeMs, meta.uri);
        if (stamped) {
          stats.filesUnchangedByStamp++;
          const abs = d.absolutePath;
          let bytes: Buffer | undefined;
          reader = () => (bytes ??= readFileSync(abs));
          file = sourceFileFromBytes(reader, meta, stamped, size);
        } else {
          let t = now();
          rawBytes = readFileSync(d.absolutePath);
          stats.ms.read += now() - t;
          stats.filesRead++;
          stats.bytesRead += rawBytes.length;
          t = now();
          const hash = sha256(rawBytes);
          stats.ms.hash += now() - t;
          // text, line map and encoding detection are lazy: a cache hit never decodes the file
          file = sourceFileFromBytes(rawBytes, meta, hash);
          // a file changed within the last seconds may change again within the same time stamp
          if (Date.now() - st.mtimeMs > STAMP_SETTLE_MS) stamps.set(d.relativePath, [size, st.mtimeMs, st.ctimeMs]);
        }
      }
    } catch (e) {
      const empty = sourceFileFromText('', { uri: uriFor(d.absolutePath), path: d.absolutePath, relativePath: d.relativePath });
      files.push({
        file: empty,
        objects: [],
        diagnostics: [fileDiagnostic(empty, { id: 'CAL0005', message: `File could not be read: ${(e as Error).message}`, start: 0, end: 0, severity: 'error', category: 'core' })],
        extractionGap: true,
        checked,
      });
      continue;
    }
    if (!overlay && opts.declarationCache) {
      const t = now();
      const hit = opts.declarationCache.get(d.relativePath, file.hash, file.uri);
      stats.ms.cache += now() - t;
      // unchanged file: declarations from the cache; a checked file may also reuse its last result
      if (hit && (!checked || hit.result)) {
        stats.declarationsFromCache++;
        files.push({ file, objects: [], cachedObjects: hit.objects, diagnostics: [], extractionGap: hit.extractionGap, checked, reuse: checked ? hit.result : undefined, rawBytes, reader } as Pending);
        continue;
      }
    }
    const fa: FileAnalysis = { file, objects: [], diagnostics: [], extractionGap: false, checked };
    if (!parseFromDisk(fa, rawBytes, reader)) continue;
    files.push(fa);
    // CLI and language server (retainSyntax 'none'/'overlays'): take the declarations now and drop the syntax tree; the file is
    // parsed again right before it is bound (0.3.9, B3: a cold run of 250 MB needed > 3 GB heap)
    if (retain !== 'all' && !fa.file.overlay && fa.parse && fa.parse.objects.length === 1) {
      (fa as Pending).extracted = extractObjectSymbol(fa.file, fa.parse.objects[0], fa.extractionGap);
      fa.parse = undefined;
      releaseSourceText(fa.file);
      (fa as Pending).reparse = true;
    }
  }
  opts.onProgress?.({ phase: 'parse', done: total, total });

  // declarations (PKG-005: all declarations before any binding)
  // changed declarations by member name, against the cached version (0.3.10, B2)
  const changes = new Map<ObjectSymbol, MemberChange>();
  const noteChange = (fa: FileAnalysis, sym: ObjectSymbol) => {
    const c = opts.declarationCache?.memberChanges(fa.file.relativePath, [sym], fa.extractionGap);
    if (c && !c.header) changes.set(sym, c);
  };
  const index = new ProjectIndex();
  index.external = new ExternalObjects(config.platform.objects);
  index.extraFunctions = new Set(config.platform.functions.map((f) => f.toUpperCase()));
  for (let i = 0; i < files.length; i++) {
    const fa = files[i];
    if (i % 50 === 0) checkCancelled(opts.signal);
    await slice();
    const cached = (fa as Pending).cachedObjects;
    if (cached) {
      delete (fa as Pending).cachedObjects;
      for (const sym of cached) {
        fa.objects.push(sym);
        index.add(sym);
      }
      opts.declarationCache?.set(fa.file.relativePath, { sha256: fa.file.hash, objects: cached, extractionGap: fa.extractionGap, parseErrors: false }, fa.file.uri);
      continue;
    }
    const extracted = (fa as Pending).extracted;
    if (extracted) {
      delete (fa as Pending).extracted;
      fa.objects.push(extracted);
      index.add(extracted);
      noteChange(fa, extracted);
      opts.declarationCache?.set(fa.file.relativePath, { sha256: fa.file.hash, objects: [extracted], extractionGap: fa.extractionGap, parseErrors: false }, fa.file.uri);
      continue;
    }
    if (!fa.parse || fa.parse.objects.length !== 1) {
      if (fa.parse && !fa.file.overlay) opts.declarationCache?.set(fa.file.relativePath, { sha256: fa.file.hash, objects: [], extractionGap: fa.extractionGap, parseErrors: true }, fa.file.uri);
      continue;
    }
    const node = fa.parse.objects[0];
    const sym = extractObjectSymbol(fa.file, node, fa.extractionGap);
    fa.objects.push(sym);
    index.add(sym);
    noteChange(fa, sym);
    if (!fa.file.overlay) opts.declarationCache?.set(fa.file.relativePath, { sha256: fa.file.hash, objects: [sym], extractionGap: fa.extractionGap, parseErrors: false }, fa.file.uri);
  }
  opts.onProgress?.({ phase: 'index', done: index.size, total });
  if (opts.declarationCache) for (const fa of files) {
    const st = stamps.get(fa.file.relativePath);
    if (st && !fa.file.overlay) opts.declarationCache.setStamp(fa.file.relativePath, fa.file.hash, st);
  }

  // Result reuse (CLI cache): a checked, unchanged file keeps its last diagnostics while no setting
  // changed and none of the declarations its binding looked up changed (0.3.9, B2; before: any
  // declaration of the project).
  const fileOf = new Map<ObjectSymbol, FileAnalysis>();
  for (const fa of files) for (const o of fa.objects) fileOf.set(o, fa);
  const objHash = new Map<ObjectSymbol, string>();
  const hashOf = (o: ObjectSymbol): string => {
    let h = objHash.get(o);
    if (h === undefined) {
      const fa = fileOf.get(o);
      h = (fa && !fa.file.overlay && fa.objects.length === 1 ? opts.declarationCache?.declHash(fa.file.relativePath) : undefined) ?? declarationHash([o], fa?.extractionGap ?? false);
      objHash.set(o, h);
    }
    return h;
  };
  const depHash = (deps: string[]): string => sha256(deps.map((d) => `${d}=${index.dependencyState(d, hashOf)}`).join('\n'));
  const dupUris = new Set([...index.duplicates.values()].flatMap((d) => d.map((o) => o.uri)));
  // Rule actions (preset, ruleset, analyzers) are applied after binding and stored results hold the
  // diagnostics before them, so a change of preset or ruleset reuses results (0.3.10, B16). Only the
  // settings that change binding and the set of cops that run are part of the signature.
  const rules = ruleCatalog(config.analysis, loaded.ruleset);
  const ruleById = new Map(rules.map((r) => [r.id.toUpperCase(), r]));
  const activeCops = new Set(rules.filter((r) => r.analyzer !== 'core' && r.effectiveAction !== 'None').map((r) => r.id));
  const sig = opts.declarationCache
    ? sha256(
        JSON.stringify([
          'raw-1',
          { ...config, analysis: null },
          [...activeCops].sort(),
          loaded.profileConfirmed,
        ]),
      )
    : undefined;
  for (const fa of files as Pending[]) {
    const reuse = fa.reuse;
    delete fa.reuse;
    const rawBytes = fa.rawBytes;
    const reader = fa.reader;
    delete fa.rawBytes;
    delete fa.reader;
    if (!reuse) continue;
    let valid = reuse.sig === sig && !!reuse.deps && !dupUris.has(fa.file.uri) && reuse.depHash === depHash(reuse.deps!);
    // A declaration it depends on changed only in fields or procedures this file never looked up
    // (renamed field in a table used by 577 files, B2): the result stays valid. The hashes before
    // the change must give the stored state.
    if (!valid && reuse.sig === sig && reuse.deps && reuse.names && changes.size && !dupUris.has(fa.file.uri)) {
      const names = reuse.names;
      const before = (o: ObjectSymbol) => {
        const c = changes.get(o);
        return c && ![...c.names].some((n) => bloomMayContain(names, n)) ? c.oldHash : hashOf(o);
      };
      valid = reuse.depHash === sha256(reuse.deps.map((d) => `${d}=${index.dependencyState(d, before)}`).join('\n'));
      if (valid) fa.refresh = true;
    }
    if (valid) {
      fa.diagnostics = reuse.diagnostics;
      fa.reused = reuse.cov;
      fa.reusedDetail = reuse.detail ?? {};
      fa.deps = reuse.deps;
      fa.names = reuse.names;
      stats.resultsReused++;
    } else {
      // declarations come from the cache (same content); parse now for binding
      const ex = fa.extractionGap;
      if (!parseFromDisk(fa, rawBytes, reader)) continue;
      fa.extractionGap = ex || fa.extractionGap;
    }
  }

  // duplicate identities (WS-004)
  for (const [key, dups] of index.duplicates) {
    for (const o of dups) {
      const fa = files.find((f) => f.file.uri === o.uri)!;
      fa.extractionGap = true;
      if (!fa.checked) continue;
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

  // target profile gates (LNG-012, LNG-014): only with a confirmed profile (checked in the bind loop)
  const profile = loaded.profileConfirmed && loaded.config.target.version ? findProfile(loaded.config.target.version) : undefined;

  // bind, optional cops and per-file coverage (S06, ANA-005/ANA-007). Syntax trees, bindings and
  // decoded text of files nobody needs afterwards are released right away (0.3.9, B3: peak memory).
  const computeCov = (fa: FileAnalysis): FileResult['cov'] => {
    const c: FileResult['cov'] = [0, 0, 0, 0];
    if (fa.parse) c[0] += fa.parse.structuralOnlySections + fa.parse.payloadSections + fa.parse.unanalysedProperties - (fa.bind?.coverage.boundProperties ?? 0);
    if (fa.bind) {
      c[0] += fa.bind.coverage.unsupportedConstructs;
      c[1] += fa.bind.coverage.missingExternalMetadata;
      c[2] += fa.bind.coverage.unresolvedStaticReferences;
      c[3] += fa.bind.coverage.unresolvedNames;
    }
    return c;
  };
  const computeDetail = (fa: FileAnalysis): Record<string, number> => {
    const d: Record<string, number> = { ...(fa.bind?.coverage.breakdown ?? {}) };
    if (fa.parse) {
      // by section or property name and object type (0.3.10, B12; before one group of 13619 on the export)
      const n = fa.parse.structuralOnlySections + fa.parse.payloadSections + fa.parse.unanalysedProperties - (fa.bind?.coverage.boundProperties ?? 0);
      const bound = fa.bind?.coverage.boundDetail ?? {};
      let sum = 0;
      for (const [k, v] of Object.entries(fa.parse.structuralDetail ?? {})) {
        const left = v - (bound[k] ?? 0);
        if (left <= 0) continue;
        d[`unsupportedConstructs: ${k}`] = (d[`unsupportedConstructs: ${k}`] ?? 0) + left;
        sum += left;
      }
      if (n !== sum && n - sum > 0) d['unsupportedConstructs: other properties and sections kept structurally'] = n - sum;
    }
    return d;
  };
  let bound = 0;
  const first = opts.bindFirst ? new Set([...opts.bindFirst()].map((f) => pathKey(f))) : undefined;
  const isFirst = (fa: FileAnalysis) => !!first && !!fa.file.path && first.has(pathKey(fa.file.path));
  const order = first?.size ? [...files.filter(isFirst), ...files.filter((f) => !isFirst(f))] : files;
  for (const fa of order as Pending[]) {
    checkCancelled(opts.signal);
    const sym = fa.objects[0];
    if (fa.reparse && fa.checked && fa.objects.length === 1) {
      const t = now();
      fa.parse = parseExport(fa.file.text);
      stats.ms.parse += now() - t;
    }
    delete fa.reparse;
    if (profile && fa.objects.length === 1 && fa.checked && fa.parse) fa.diagnostics.push(...profileDiagnostics(fa.file, fa.parse.objects[0], profile));
    if (fa.objects.length === 1 && fa.checked && fa.parse && index.get(sym.type, sym.id) === sym) {
      if (bound % 50 === 0) opts.onProgress?.({ phase: 'bind', done: bound, total: index.size });
      await slice();
      // record which objects the binding looks up: the result stays valid while they are unchanged (B2)
      index.tracker = new Set();
      const names = new Set<string>();
      trackMemberNames(names);
      const binder = new Binder(fa.file, fa.parse.objects[0], sym, index);
      try {
        fa.bind = binder.bind();
      } finally {
        fa.deps = [...index.tracker].sort();
        index.tracker = undefined;
        trackMemberNames(undefined);
        fa.names = nameBloom(names);
      }
      stats.filesBound++;
      fa.diagnostics.push(...fa.bind.diagnostics);
      bound++;
      if (activeCops.size) {
        for (const f of runCops(fa.file.text, fa.parse.objects[0], activeCops)) {
          const rule = COP_RULE_BY_ID.get(f.id)!;
          const d = fileDiagnostic(fa.file, { id: f.id, message: f.message, start: f.start, end: f.end, severity: 'info', category: rule.category });
          d.confidence = rule.confidence;
          d.helpUri = copHelpUri(f.id);
          fa.diagnostics.push(d);
        }
      }
    }
    if (!fa.reused) {
      fa.cov = computeCov(fa);
      fa.covDetail = computeDetail(fa);
    }
    if (opts.onFileChecked && isFirst(fa) && fa.checked) opts.onFileChecked(fa, applyRuleActions(dedupeDiagnostics(fa.diagnostics), ruleById));
    if (retain === 'none' || (retain === 'overlays' && !fa.file.overlay)) releaseSyntax(fa);
  }
  opts.onProgress?.({ phase: 'bind', done: bound, total: index.size });
  // results to store keep the diagnostics before rule actions (B16)
  const raw = new Map<FileAnalysis, CalDiagnostic[]>();
  for (const fa of files) {
    if (!(fa as Pending).reused) fa.diagnostics = dedupeDiagnostics(fa.diagnostics);
    raw.set(fa, fa.diagnostics);
    fa.diagnostics = applyRuleActions(fa.diagnostics, ruleById);
  }

  const coverage: Coverage = {
    status: 'complete-for-supported-scope',
    filesDiscovered: total,
    filesParsed: files.filter((f) => f.objects.length === 1 && !f.extractionGap).length,
    objectsIndexed: index.size,
    extractionGaps: files.filter((f) => f.extractionGap).length,
    unsupportedConstructs: 0,
    missingExternalMetadata: 0,
    unresolvedStaticReferences: 0,
    unresolvedNames: 0,
    profileConfirmed: loaded.profileConfirmed,
    filesChecked: files.filter((f) => f.checked).length,
    suppressedByBaseline: 0,
    breakdown: {},
  };
  const fileDetail = (fa: FileAnalysis): Record<string, number> => (fa as Pending).reusedDetail ?? (fa as Pending).covDetail ?? {};
  const fileCov = (fa: FileAnalysis): FileResult['cov'] => (fa as Pending).reused ?? (fa as Pending).cov ?? [0, 0, 0, 0];
  for (const fa of files) {
    if (!fa.checked) continue;
    const c = fileCov(fa);
    coverage.unsupportedConstructs += c[0];
    coverage.missingExternalMetadata += c[1];
    coverage.unresolvedStaticReferences += c[2];
    coverage.unresolvedNames += c[3];
    for (const [k, v] of Object.entries(fileDetail(fa))) coverage.breakdown[k] = (coverage.breakdown[k] ?? 0) + v;
  }
  coverage.breakdown = Object.fromEntries(Object.entries(coverage.breakdown).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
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

  for (const fa of files) if (!fa.checked) fa.diagnostics = [];
  for (const fa of files) fa.diagnostics = dedupeDiagnostics(fa.diagnostics);
  if (opts.declarationCache && sig) {
    for (const fa of files) {
      if (!fa.checked || fa.file.overlay || dupUris.has(fa.file.uri)) continue;
      const p = fa as Pending;
      // reused results are stored again only when they were kept across a member change (new hashes)
      if (p.reused && !p.refresh) continue;
      const deps = fa.deps ?? [];
      opts.declarationCache.setResult(fa.file.relativePath, { sig, diagnostics: raw.get(fa) ?? [], cov: fileCov(fa), detail: fileDetail(fa), deps, depHash: depHash(deps), names: p.names });
    }
  }
  let diagnostics = sortDiagnostics([...configDiagnostics(root, loaded, uriFor), ...rulesetDiagnostics(loaded, uriFor), ...files.flatMap((f) => f.diagnostics)]);
  if (config.analysis.baseline && !opts.ignoreBaseline) {
    const baseline = loadBaseline(root, config.analysis.baseline);
    const applied = applyBaseline(diagnostics, baseline.entries);
    diagnostics = applied.diagnostics;
    coverage.suppressedByBaseline = applied.suppressed;
    if (applied.suppressed) {
      const kept = new Set(diagnostics);
      for (const fa of files) fa.diagnostics = fa.diagnostics.filter((d) => kept.has(d));
    }
  }
  opts.parseCache?.prune();
  return { root, loaded, files, index, diagnostics, coverage, snapshotId, targetProfile, rules, stats };
}
