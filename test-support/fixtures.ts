import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';

export const REPO = path.resolve(__dirname, '..');
export const S01 = path.join(REPO, 'fixtures/synthetic/s01-basic');
export const S03 = path.join(REPO, 'fixtures/synthetic/s03-object-types');
export const S03_CLASSIC = path.join(REPO, 'fixtures/synthetic/s03-nav2009-classic');

/** Copy a fixture set into a fresh temp directory so tests can mutate it. */
export function copyFixture(dir = S01): string {
  const target = mkdtempSync(path.join(tmpdir(), 'calwb-'));
  cpSync(dir, target, { recursive: true });
  return target;
}

export function readCp850(file: string): string {
  return iconv.decode(readFileSync(file), 'cp850');
}

export function writeCp850(file: string, text: string): void {
  writeFileSync(file, iconv.encode(text, 'cp850'));
}

/** Replace text in a CP850 file; throws if the search text is missing. */
export function editCp850(file: string, search: string, replace: string): void {
  const text = readCp850(file);
  if (!text.includes(search)) throw new Error(`'${search}' not found in ${file}`);
  writeCp850(file, text.replace(search, replace));
}

/** 0-based line/character of the first occurrence of `needle` (+ offset into it). */
export function positionOf(text: string, needle: string, inner = 0): { line: number; character: number } {
  const idx = text.indexOf(needle);
  if (idx < 0) throw new Error(`'${needle}' not found`);
  const before = text.slice(0, idx + inner);
  const lines = before.split(/\r\n|\n|\r/);
  return { line: lines.length - 1, character: lines[lines.length - 1].length };
}
