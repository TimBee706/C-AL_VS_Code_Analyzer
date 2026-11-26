import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import type { CalDiagnostic } from '../analyzers/diagnostics';
import { TOOL_VERSION } from '../version';

/**
 * Baseline of known findings (0.2): diagnostics recorded once with `calcheck baseline` are not
 * reported again, so new findings stand out in a legacy code base. Entries are matched by rule,
 * file and message, not by line, so edits elsewhere in a file do not invalidate them. A finding
 * that occurs more often than recorded is reported again.
 */
export const DEFAULT_BASELINE_FILE = 'cal.baseline.json';

export interface BaselineEntry {
  id: string;
  file: string;
  message: string;
  count: number;
}

export interface BaselineFile {
  schema: 'calcheck-baseline/1';
  toolVersion: string;
  createdAt: string;
  entries: BaselineEntry[];
}

export interface LoadedBaseline {
  path: string;
  entries: BaselineEntry[];
  problem?: string;
}

const keyOf = (id: string, file: string, message: string) => `${id.toUpperCase()}\u0000${file.toLowerCase()}\u0000${message}`;

export function loadBaseline(root: string, relative: string): LoadedBaseline {
  const file = path.resolve(root, relative);
  if (!existsSync(file)) return { path: file, entries: [], problem: `Baseline file ${JSON.stringify(relative)} was not found. Create it with 'calcheck baseline'.` };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')) as Partial<BaselineFile>;
    if (raw.schema !== 'calcheck-baseline/1' || !Array.isArray(raw.entries)) return { path: file, entries: [], problem: `${relative} is not a calcheck baseline (schema calcheck-baseline/1).` };
    const entries = raw.entries.filter((e): e is BaselineEntry => !!e && typeof e.id === 'string' && typeof e.file === 'string' && typeof e.message === 'string');
    return { path: file, entries: entries.map((e) => ({ ...e, count: Number.isInteger(e.count) && e.count > 0 ? e.count : 1 })) };
  } catch (e) {
    return { path: file, entries: [], problem: `Baseline ${relative} could not be read: ${(e as Error).message}` };
  }
}

/** Removes baselined findings. Returns the remaining diagnostics and the number suppressed. */
export function applyBaseline(diagnostics: CalDiagnostic[], entries: BaselineEntry[]): { diagnostics: CalDiagnostic[]; suppressed: number } {
  if (!entries.length) return { diagnostics, suppressed: 0 };
  const budget = new Map<string, number>();
  for (const e of entries) budget.set(keyOf(e.id, e.file, e.message), (budget.get(keyOf(e.id, e.file, e.message)) ?? 0) + e.count);
  const out: CalDiagnostic[] = [];
  let suppressed = 0;
  for (const d of diagnostics) {
    if (d.id === 'CAL0007') {
      out.push(d); // configuration errors are never baselined
      continue;
    }
    const k = keyOf(d.id, d.file, d.message);
    const left = budget.get(k) ?? 0;
    if (left > 0) {
      budget.set(k, left - 1);
      suppressed++;
    } else out.push(d);
  }
  return { diagnostics: out, suppressed };
}

/** Builds baseline content from the current diagnostics (hidden and configuration findings excluded). */
export function createBaseline(diagnostics: CalDiagnostic[]): BaselineFile {
  const counts = new Map<string, BaselineEntry>();
  for (const d of diagnostics) {
    if (d.severity === 'hidden' || d.id === 'CAL0007') continue;
    const k = keyOf(d.id, d.file, d.message);
    const e = counts.get(k);
    if (e) e.count++;
    else counts.set(k, { id: d.id, file: d.file, message: d.message, count: 1 });
  }
  const entries = [...counts.values()].sort((a, b) => a.file.localeCompare(b.file) || a.id.localeCompare(b.id) || a.message.localeCompare(b.message));
  return { schema: 'calcheck-baseline/1', toolVersion: TOOL_VERSION, createdAt: new Date().toISOString(), entries };
}

export function writeBaseline(file: string, content: BaselineFile): void {
  writeFileSync(file, JSON.stringify(content, null, 2) + '\n', 'utf8');
}
