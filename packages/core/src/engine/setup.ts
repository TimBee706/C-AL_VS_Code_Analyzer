import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { CalConfig, defaultConfig } from './config';
import type { ProfileId } from '../platform-model/profiles';

/** First line of a C/AL text export (the bytes are CP850; the header is ASCII). */
export const OBJECT_HEADER = /^OBJECT (Table|Codeunit|Page|Form|Report|XMLport|MenuSuite|Dataport|Query) \d+ /i;

/** First line of a file, read with a small buffer; '' if unreadable. */
export function firstLineOf(file: string): string {
  try {
    const fd = openSync(file, 'r');
    const buf = Buffer.alloc(120);
    const n = readSync(fd, buf, 0, buf.length, 0);
    closeSync(fd);
    return buf.subarray(0, n).toString('latin1').split(/\r?\n/)[0];
  } catch {
    return '';
  }
}

const looksLikeExportDir = (dir: string) =>
  readdirSync(dir)
    .filter((f) => /\.txt$/i.test(f))
    .slice(0, 20)
    .some((f) => OBJECT_HEADER.test(firstLineOf(path.join(dir, f))));

/**
 * Top-level folders that contain C/AL exports (sampling up to 20 .txt files each). `.` stands for
 * export files directly in the project root. Hidden folders and node_modules are skipped.
 */
export function detectObjectFolders(root: string): string[] {
  const found: string[] = [];
  let entries: string[] = [];
  try {
    entries = readdirSync(root);
  } catch {
    return found;
  }
  try {
    if (looksLikeExportDir(root)) found.push('.');
  } catch {
    // unreadable root: ignore
  }
  for (const name of entries.sort()) {
    if (name.startsWith('.') || name === 'node_modules') continue;
    const dir = path.join(root, name);
    try {
      if (statSync(dir).isDirectory() && looksLikeExportDir(dir)) found.push(name);
    } catch {
      // unreadable folder: ignore
    }
  }
  return found;
}

/** The calconfig.json that setup (editor `Projekt einrichten`, `calcheck init`) proposes (J1, CLI-001). */
export function proposeConfig(root: string, version: ProfileId): { config: CalConfig; folders: string[] } {
  const folders = detectObjectFolders(root);
  const config = defaultConfig();
  config.target.version = version;
  if (folders.length > 0) config.sources.include = folders.map((f) => (f === '.' ? '*.txt' : `${f}/**/*.txt`));
  return { config, folders };
}
