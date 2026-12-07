import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import { sha256 } from '../source-model/source-file';
import { TOOL_VERSION } from '../version';
import { PLATFORM_MODEL_VERSION } from '../platform-model/builtins';
import type { ObjectSymbol } from './model';

export const PACKAGE_SCHEMA_VERSION = 2; // 2: object elements (S03)
export const MARKER_FILE = '.cal-workbench';

export type PackageStatus = 'complete' | 'partial' | 'failed' | 'stale';

export interface PackageManifest {
  schemaVersion: number;
  toolVersion: string;
  platformModelVersion: string;
  targetProfile: string;
  configHash: string;
  /** Generation directory name below generations/. Derived from the semantic hash. */
  generation: string;
  /** Hash over sorted semantic content; timestamps excluded (PKG-011). */
  semanticHash: string;
  /** Informational only, not part of semanticHash. */
  createdAt: string;
  status: Exclude<PackageStatus, 'stale'>;
  objectCount: number;
  sources: { path: string; sha256: string; bytes: number; objects: string[]; extractionGap: boolean }[];
  coverage: Record<string, unknown>;
}

export interface SymbolPackage {
  schemaVersion: number;
  semanticHash: string;
  targetProfile: string;
  objects: ObjectSymbol[];
}

export class PackageLockedError extends Error {
  constructor(lockPath: string, holder: string) {
    super(`Symbol packages are being written by another process (${holder}). Lock: ${lockPath}`);
    this.name = 'PackageLockedError';
  }
}

export class PackagePolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackagePolicyError';
  }
}

/** Resolve and validate the package directory: inside the project, not a symlink (§9.2). */
export function packageDirectory(root: string, relative: string): string {
  const dir = path.resolve(root, relative);
  const rel = path.relative(path.resolve(root), dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new PackagePolicyError(`Package directory '${relative}' must be inside the project root.`);
  }
  if (existsSync(dir)) {
    const st = lstatSync(dir);
    if (st.isSymbolicLink()) throw new PackagePolicyError(`Package directory '${relative}' is a symbolic link; refusing to write.`);
    if (!st.isDirectory()) throw new PackagePolicyError(`Package path '${relative}' exists and is not a directory.`);
    const entries = readdirSync(dir);
    if (entries.length > 0 && !entries.includes(MARKER_FILE)) {
      throw new PackagePolicyError(`Directory '${relative}' exists, is not empty and was not created by C/AL Workbench; refusing to write into it.`);
    }
  }
  return dir;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

const STALE_LOCK_MS = 10 * 60 * 1000;

/** Exclusive writer lock shared by CLI and editor (PKG-006). */
export function acquireLock(dir: string): () => void {
  mkdirSync(dir, { recursive: true });
  const lockPath = path.join(dir, '.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lockPath, 'wx');
      writeSync(fd, JSON.stringify({ pid: process.pid, since: new Date().toISOString() }));
      closeSync(fd);
      return () => rmSync(lockPath, { force: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let holder = 'unknown';
      try {
        const info = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid: number; since: string };
        holder = `pid ${info.pid} since ${info.since}`;
        const age = Date.now() - Date.parse(info.since);
        if (!pidAlive(info.pid) || age > STALE_LOCK_MS) {
          rmSync(lockPath, { force: true });
          continue;
        }
      } catch {
        // unreadable lock: treat as held
      }
      throw new PackageLockedError(lockPath, holder);
    }
  }
  throw new PackageLockedError(lockPath, 'unknown');
}

/** Deterministic JSON: object keys sorted, so equal content gives equal bytes (PKG-011). */
export function stableStringify(value: unknown, indent = 0): string {
  const seen = new WeakSet<object>();
  const normalize = (v: unknown): unknown => {
    if (v === undefined) return undefined;
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v as object)) throw new Error('Cyclic structure in package content.');
    seen.add(v as object);
    let out: unknown;
    if (Array.isArray(v)) out = v.map((x) => (x === undefined ? null : normalize(x)));
    else {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(v as object).sort()) {
        const nv = normalize((v as Record<string, unknown>)[k]);
        if (nv !== undefined) o[k] = nv;
      }
      out = o;
    }
    seen.delete(v as object);
    return out;
  };
  return JSON.stringify(normalize(value), null, indent);
}

export interface WritePackagesInput {
  root: string;
  directory: string;
  targetProfile: string;
  configHash: string;
  objects: ObjectSymbol[];
  sources: PackageManifest['sources'];
  coverage: Record<string, unknown>;
  status: Exclude<PackageStatus, 'stale'>;
  signal?: AbortSignal;
}

export interface WritePackagesResult {
  directory: string;
  manifestPath: string;
  manifest: PackageManifest;
  /** False when an identical generation already existed. */
  wroteGeneration: boolean;
}

/**
 * Publish a new package generation atomically: stage → rename generation → swap manifest.
 * A crash or cancellation before the manifest swap leaves the previous generation in effect.
 */
export function writePackages(input: WritePackagesInput): WritePackagesResult {
  const dir = packageDirectory(input.root, input.directory);
  const release = acquireLock(dir);
  const staging = path.join(dir, `.staging-${process.pid}-${randomBytes(4).toString('hex')}`);
  try {
    writeFileSync(path.join(dir, MARKER_FILE), JSON.stringify({ tool: 'cal-workbench', purpose: 'generated symbol packages; safe to delete' }, null, 2) + '\n');
    const objects = [...input.objects].sort((a, b) => a.type.localeCompare(b.type) || a.id - b.id);
    const sources = [...input.sources].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const semanticHash = sha256(
      stableStringify({ schema: PACKAGE_SCHEMA_VERSION, model: PLATFORM_MODEL_VERSION, tool: TOOL_VERSION, profile: input.targetProfile, config: input.configHash, objects, sources }),
    );
    const generation = semanticHash.slice(0, 16);
    const generationsDir = path.join(dir, 'generations');
    const genDir = path.join(generationsDir, generation);
    let wroteGeneration = false;
    if (!existsSync(genDir)) {
      mkdirSync(staging, { recursive: true });
      const pkg: SymbolPackage = { schemaVersion: PACKAGE_SCHEMA_VERSION, semanticHash, targetProfile: input.targetProfile, objects };
      // compact: indentation made up about half of 355 MB on a 9100-object export (0.3.5)
      writeFileSync(path.join(staging, 'symbols.json'), stableStringify(pkg) + '\n');
      if (input.signal?.aborted) throw new Error('cancelled');
      mkdirSync(generationsDir, { recursive: true });
      renameSync(staging, genDir);
      wroteGeneration = true;
    }
    if (input.signal?.aborted) throw new Error('cancelled');
    const manifest: PackageManifest = {
      schemaVersion: PACKAGE_SCHEMA_VERSION,
      toolVersion: TOOL_VERSION,
      platformModelVersion: PLATFORM_MODEL_VERSION,
      targetProfile: input.targetProfile,
      configHash: input.configHash,
      generation,
      semanticHash,
      createdAt: new Date().toISOString(),
      status: input.status,
      objectCount: objects.length,
      sources,
      coverage: input.coverage,
    };
    const manifestPath = path.join(dir, 'manifest.json');
    const previous = readManifest(dir);
    const tmp = path.join(dir, `.manifest-${process.pid}-${randomBytes(4).toString('hex')}.tmp`);
    writeFileSync(tmp, stableStringify(manifest, 2) + '\n');
    renameSync(tmp, manifestPath);
    // keep the current and the previous generation for concurrent readers; drop older ones
    const keep = new Set([generation, previous?.generation].filter(Boolean) as string[]);
    for (const g of existsSync(generationsDir) ? readdirSync(generationsDir) : []) {
      if (!keep.has(g) && /^[0-9a-f]{16}$/.test(g)) rmSync(path.join(generationsDir, g), { recursive: true, force: true });
    }
    return { directory: dir, manifestPath, manifest, wroteGeneration };
  } finally {
    rmSync(staging, { recursive: true, force: true });
    release();
  }
}

export function readManifest(dir: string): PackageManifest | undefined {
  try {
    return JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as PackageManifest;
  } catch {
    return undefined;
  }
}

export function readSymbolPackage(dir: string, manifest: PackageManifest): SymbolPackage | undefined {
  try {
    return JSON.parse(readFileSync(path.join(dir, 'generations', manifest.generation, 'symbols.json'), 'utf8')) as SymbolPackage;
  } catch {
    return undefined;
  }
}

export interface PackageStatusReport {
  status: PackageStatus | 'missing';
  manifest?: PackageManifest;
  reasons: string[];
}

/** Compare a manifest with the current source inventory (PKG-008: stale ≠ partial). */
export function evaluatePackageStatus(
  manifest: PackageManifest | undefined,
  current: { targetProfile: string; configHash: string; sources: { path: string; sha256: string }[] },
): PackageStatusReport {
  if (!manifest) return { status: 'missing', reasons: ['No symbol packages have been created yet.'] };
  const reasons: string[] = [];
  if (manifest.schemaVersion !== PACKAGE_SCHEMA_VERSION) reasons.push(`Package schema ${manifest.schemaVersion} differs from ${PACKAGE_SCHEMA_VERSION}.`);
  if (manifest.toolVersion !== TOOL_VERSION) reasons.push(`Created by tool version ${manifest.toolVersion}, current is ${TOOL_VERSION}.`);
  if (manifest.platformModelVersion !== PLATFORM_MODEL_VERSION) reasons.push('Platform model changed.');
  if (manifest.targetProfile !== current.targetProfile) reasons.push(`Profile changed from ${manifest.targetProfile} to ${current.targetProfile}.`);
  if (manifest.configHash !== current.configHash) reasons.push('Project configuration changed.');
  const old = new Map(manifest.sources.map((s) => [s.path, s.sha256]));
  let changed = 0;
  let added = 0;
  for (const s of current.sources) {
    const h = old.get(s.path);
    if (h === undefined) added++;
    else if (h !== s.sha256) changed++;
    old.delete(s.path);
  }
  if (changed) reasons.push(`${changed} source file(s) changed.`);
  if (added) reasons.push(`${added} source file(s) added.`);
  if (old.size) reasons.push(`${old.size} source file(s) deleted.`);
  if (reasons.length) return { status: 'stale', manifest, reasons };
  return { status: manifest.status, manifest, reasons: [] };
}
