import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import type { ObjectSymbol } from '../symbols/model';
import { MARKER_FILE, PACKAGE_SCHEMA_VERSION } from '../symbols/packages';
import { PLATFORM_MODEL_VERSION } from '../platform-model/builtins';
import { TOOL_VERSION } from '../version';

interface Entry {
  sha256: string;
  objects: ObjectSymbol[];
  extractionGap: boolean;
  /** The export parser reported errors for this file. */
  parseErrors: boolean;
}

interface CacheFile {
  schema: 'calcheck-declarations/1';
  key: string;
  entries: Record<string, Entry>;
}

/**
 * Declarations (object symbols) of every source file from the previous run, keyed by relative
 * path and content hash. `calcheck check --files` uses it to resolve references into the rest of
 * the project without parsing unchanged files again. Lives in the tool-owned build directory
 * (`.calbuild/cache/declarations.json`) and is safe to delete at any time.
 */
export class DeclarationCache {
  private entries = new Map<string, Entry>();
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
      if (raw.schema === 'calcheck-declarations/1' && raw.key === cache.key) cache.entries = new Map(Object.entries(raw.entries));
    } catch {
      // no cache yet
    }
    return cache;
  }

  get(relativePath: string, sha256: string, uri: string): Entry | undefined {
    const e = this.entries.get(relativePath);
    if (!e || e.sha256 !== sha256 || (e.objects[0] && e.objects[0].uri !== uri)) {
      this.misses++;
      return undefined;
    }
    this.used.add(relativePath);
    this.hits++;
    return e;
  }

  set(relativePath: string, entry: Entry): void {
    this.used.add(relativePath);
    const old = this.entries.get(relativePath);
    if (old && old.sha256 === entry.sha256 && old.objects[0]?.uri === entry.objects[0]?.uri) return;
    this.entries.set(relativePath, entry);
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
      const data: CacheFile = { schema: 'calcheck-declarations/1', key: this.key, entries: Object.fromEntries(this.entries) };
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
