import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import type { ObjectSymbol } from '../symbols/model';
import type { CalDiagnostic } from '../analyzers/diagnostics';
import { MARKER_FILE, PACKAGE_SCHEMA_VERSION } from '../symbols/packages';
import { PLATFORM_MODEL_VERSION } from '../platform-model/builtins';
import { TOOL_VERSION } from '../version';

interface Entry {
  sha256: string;
  objects: ObjectSymbol[];
  extractionGap: boolean;
  /** The export parser reported errors for this file. */
  parseErrors: boolean;
  /** Result of the last check of this file, valid while `sig` (all declarations + settings) is unchanged. */
  result?: FileResult;
}

export interface FileResult {
  sig: string;
  diagnostics: CalDiagnostic[];
  /** Coverage contributions: unsupported constructs, missing external metadata, unresolved static references, unresolved names. */
  cov: [number, number, number, number];
  /** Lookups of the binding (object keys, name keys) and the hash of their declarations (0.3.9). */
  deps?: string[];
  depHash?: string;
  /** Coverage breakdown of the file (0.3.9). */
  detail?: Record<string, number>;
  /** Bloom filter of the member names (fields, procedures) the binding looked up in other objects (0.3.10, B2). */
  names?: string;
}

/** How a file's declaration changed against the cached version, by member name (0.3.10, B2). */
export interface MemberChange {
  /** Declaration hash of the cached (previous) version. */
  oldHash: string;
  /** Something besides fields and procedures changed (name, ID, properties, keys, elements, ...). */
  header: boolean;
  /** Upper-case names of fields and procedures that were added, removed or changed. */
  names: Set<string>;
}

const BLOOM_BYTES = 256;
function bloomBits(name: string): [number, number] {
  // two FNV-1a variants
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ name.length;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13);
  }
  const n = BLOOM_BYTES * 8;
  return [(a >>> 0) % n, (b >>> 0) % n];
}

/** Compact set of upper-case member names (false positives possible, no false negatives). */
export function nameBloom(names: Iterable<string>): string {
  const bytes = new Uint8Array(BLOOM_BYTES);
  for (const name of names) for (const bit of bloomBits(name)) bytes[bit >> 3] |= 1 << (bit & 7);
  return Buffer.from(bytes).toString('base64');
}

export function bloomMayContain(bloom: string, name: string): boolean {
  if (name === '*') return true;
  const bytes = Buffer.from(bloom, 'base64');
  if (bytes.length !== BLOOM_BYTES) return true;
  if (bloomBits('*').every((bit) => bytes[bit >> 3] & (1 << (bit & 7)))) return true;
  return bloomBits(name).every((bit) => bytes[bit >> 3] & (1 << (bit & 7)));
}

interface CacheFile {
  schema: 'calcheck-declarations/4';
  key: string;
  entries: Record<string, StoredEntry>;
}

/** On disk the file URI is stored once per entry and locations as [line, char, endLine, endChar]. */
interface StoredEntry {
  sha256: string;
  uri: string;
  objects: unknown[];
  extractionGap: boolean;
  parseErrors: boolean;
  /** Hash of the declarations without source positions (input of the project signature). */
  decl: string;
  /** Size, modification and change time (ms) of the file when it was last read: equal values skip reading and hashing. */
  stamp?: [number, number, number];
  result?: { sig: string; diagnostics: unknown[]; cov: [number, number, number, number]; deps?: string[]; depHash?: string; detail?: Record<string, number>; names?: string };
}

function stripLocations(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripLocations);
  if (!v || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (k !== 'location' && k !== 'uri') out[k] = stripLocations(x);
  return out;
}

/** Hash of declarations that ignores source positions: editing a procedure body keeps it stable. */
export function declarationHash(objects: ObjectSymbol[], extractionGap: boolean): string {
  return createHash('sha256').update(JSON.stringify([extractionGap, stripLocations(objects)])).digest('hex').slice(0, 32);
}

function compact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(compact);
  if (!v || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (k === 'uri') continue;
    if (k === 'location' && x && typeof x === 'object') {
      const r = (x as { range: { start: { line: number; character: number }; end: { line: number; character: number } } }).range;
      out[k] = [r.start.line, r.start.character, r.end.line, r.end.character];
    } else out[k] = compact(x);
  }
  return out;
}

function expand(v: unknown, uri: string, top: boolean): unknown {
  // hot path of a warm run (every cached file): plain loops, no Object.entries/map allocations
  if (Array.isArray(v)) {
    const out = new Array<unknown>(v.length);
    for (let i = 0; i < v.length; i++) out[i] = expand(v[i], uri, top);
    return out;
  }
  if (v === null || typeof v !== 'object') return v;
  const src = v as Record<string, unknown>;
  const out: Record<string, unknown> = top ? { uri } : {};
  for (const k in src) {
    const x = src[k];
    if (x === null || typeof x !== 'object') out[k] = x;
    else if (k === 'location' && Array.isArray(x)) {
      const [a, b, c, d] = x as number[];
      out[k] = { uri, range: { start: { line: a, character: b }, end: { line: c, character: d } } };
    } else out[k] = expand(x, uri, false);
  }
  return out;
}

function store(e: Entry, uri: string): StoredEntry {
  return { sha256: e.sha256, uri, objects: compact(e.objects) as unknown[], extractionGap: e.extractionGap, parseErrors: e.parseErrors, decl: declarationHash(e.objects, e.extractionGap) };
}

/** Locations get the file's current URI: a cache copied with its project to another path stays valid (0.3.10, B19). */
function restore(e: StoredEntry, uri: string): Entry {
  const r = e.result;
  return {
    sha256: e.sha256,
    objects: expand(e.objects, uri, true) as ObjectSymbol[],
    extractionGap: e.extractionGap,
    parseErrors: e.parseErrors,
    result: r ? { sig: r.sig, diagnostics: expand(r.diagnostics, uri, true) as CalDiagnostic[], cov: r.cov, deps: r.deps, depHash: r.depHash, detail: r.detail, names: r.names } : undefined,
  };
}

/**
 * Declarations (object symbols) of every source file from the previous run, keyed by relative
 * path and content hash. `calcheck check --files` uses it to resolve references into the rest of
 * the project without parsing unchanged files again. Lives in the tool-owned build directory
 * (`.calbuild/cache/declarations.json`) and is safe to delete at any time.
 */
export class DeclarationCache {
  private entries = new Map<string, StoredEntry>();
  private used = new Set<string>();
  private dirty = false;
  hits = 0;
  misses = 0;

  private constructor(
    readonly file: string,
    private readonly key: string,
  ) {}

  static cacheKey(encoding: string): string {
    return `${TOOL_VERSION}|${PLATFORM_MODEL_VERSION}|${PACKAGE_SCHEMA_VERSION}|${encoding}`;
  }

  /** Loads the cache of a project; a missing, unreadable or outdated cache starts empty. */
  static load(root: string, buildDirectory: string, encoding: string): DeclarationCache {
    const file = path.resolve(root, buildDirectory, 'cache', 'declarations.json');
    const cache = new DeclarationCache(file, DeclarationCache.cacheKey(encoding));
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as CacheFile;
      if (raw.schema === 'calcheck-declarations/4' && raw.key === cache.key) cache.entries = new Map(Object.entries(raw.entries));
    } catch {
      // no cache yet
    }
    return cache;
  }

  /** Number of files with stored declarations (0 = cold start). */
  get size(): number {
    return this.entries.size;
  }

  get(relativePath: string, sha256: string, uri: string): Entry | undefined {
    const e = this.entries.get(relativePath);
    if (!e || e.sha256 !== sha256) {
      this.misses++;
      return undefined;
    }
    this.used.add(relativePath);
    this.hits++;
    if (e.uri !== uri) {
      e.uri = uri;
      this.dirty = true;
    }
    return restore(e, uri);
  }

  /** Content hash of a file whose size and modification time equal the cached stamp; undefined otherwise. */
  hashByStamp(relativePath: string, size: number, mtimeMs: number, ctimeMs: number, uri: string): string | undefined {
    void uri; // the key is the path relative to the project (B19)
    const e = this.entries.get(relativePath);
    if (!e?.stamp || e.stamp[0] !== size || e.stamp[1] !== mtimeMs || e.stamp[2] !== ctimeMs) return undefined;
    return e.sha256;
  }

  /** Records size and modification time of a file whose entry has the given content hash. */
  setStamp(relativePath: string, sha256: string, stamp: [number, number, number]): void {
    const e = this.entries.get(relativePath);
    if (!e || e.sha256 !== sha256 || (e.stamp && e.stamp.every((v, i) => v === stamp[i]))) return;
    e.stamp = stamp;
    this.dirty = true;
  }

  set(relativePath: string, entry: Entry, uri = entry.objects[0]?.uri ?? ''): void {
    this.used.add(relativePath);
    const old = this.entries.get(relativePath);
    if (old && old.sha256 === entry.sha256) {
      if (old.uri !== uri) {
        old.uri = uri;
        this.dirty = true;
      }
      return;
    }
    this.entries.set(relativePath, store(entry, uri));
    this.dirty = true;
  }

  /**
   * Compares new declarations of a file with the cached ones before they are replaced: which
   * fields and procedures changed, and whether anything else did (B2: a renamed field only
   * invalidates files that looked that name up).
   */
  memberChanges(relativePath: string, objects: ObjectSymbol[], extractionGap: boolean): MemberChange | undefined {
    const e = this.entries.get(relativePath);
    if (!e || e.objects.length !== 1 || objects.length !== 1) return undefined;
    const before = stripLocations(e.objects[0]) as Record<string, unknown>;
    const after = stripLocations(compact(objects[0])) as Record<string, unknown>;
    const rest = (o: Record<string, unknown>) => JSON.stringify({ ...o, fields: undefined, procedures: undefined });
    const header = e.extractionGap !== extractionGap || rest(before) !== rest(after);
    const byName = (o: Record<string, unknown>) => {
      const m = new Map<string, string>();
      for (const k of ['fields', 'procedures']) {
        for (const x of (o[k] as { name?: string }[] | undefined) ?? []) {
          const n = String(x.name ?? '').toUpperCase();
          m.set(n, (m.get(n) ?? '') + JSON.stringify(x));
        }
      }
      return m;
    };
    const a = byName(before);
    const b = byName(after);
    const names = new Set<string>();
    for (const [n, v] of a) if (b.get(n) !== v) names.add(n);
    for (const n of b.keys()) if (!a.has(n)) names.add(n);
    return { oldHash: e.decl, header, names };
  }

  /** Declaration hash of a cached entry (after get/set in this run). */
  declHash(relativePath: string): string | undefined {
    return this.entries.get(relativePath)?.decl;
  }

  /** Stores the check result of a file (diagnostics after rule actions, coverage contributions). */
  setResult(relativePath: string, result: FileResult): void {
    const e = this.entries.get(relativePath);
    if (!e) return;
    e.result = { sig: result.sig, diagnostics: compact(result.diagnostics) as unknown[], cov: result.cov, deps: result.deps, depHash: result.depHash, detail: result.detail, names: result.names };
    this.dirty = true;
  }

  /** Writes the cache (atomic rename) when it changed; drops entries of deleted files. Never throws. */
  save(): boolean {
    for (const k of [...this.entries.keys()]) {
      if (!this.used.has(k)) {
        this.entries.delete(k);
        this.dirty = true;
      }
    }
    if (!this.dirty) return false;
    try {
      const buildDir = path.dirname(path.dirname(this.file));
      if (existsSync(buildDir)) {
        if (lstatSync(buildDir).isSymbolicLink()) return false;
        const names = readdirSync(buildDir);
        if (names.length > 0 && !names.includes(MARKER_FILE)) return false;
      }
      mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileSync(path.join(buildDir, MARKER_FILE), JSON.stringify({ tool: 'cal-workbench', purpose: 'generated build reports and caches; safe to delete' }, null, 2) + '\n');
      const data: CacheFile = { schema: 'calcheck-declarations/4', key: this.key, entries: Object.fromEntries(this.entries) };
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(data));
      renameSync(tmp, this.file);
      this.dirty = false;
      return true;
    } catch {
      return false;
    }
  }
}
