import { existsSync, readFileSync, realpathSync } from 'node:fs';
import * as path from 'node:path';
import {
  COP_RULE_BY_ID,
  COP_RULES,
  CORE_RULE_BY_ID,
  coreActionAllowed,
  copHelpUri,
  helpUriFor,
  copPreset,
  Preset,
  PRESET_CORE_ACTIONS,
  RULE_ACTIONS,
  RuleAction,
  RuleInfo,
  severityToAction,
} from '../analyzers/rules';
import { CORE_RULES } from '../analyzers/diagnostics';

/** A problem inside the ruleset file, located by character offsets. */
export interface RulesetProblem {
  message: string;
  start: number;
  end: number;
}

export interface RulesetState {
  /** Path as configured in `analysis.ruleset`. */
  relativePath: string;
  absolutePath: string;
  rawText?: string;
  name?: string;
  /** Upper-cased rule id → action. Only valid entries. */
  rules: Map<string, RuleAction>;
  problems: RulesetProblem[];
  /** The reference in calconfig.json itself is wrong (missing file, URL, outside the project). */
  referenceProblem?: string;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Loads `cal.ruleset.json` (ANA-005/ANA-006/ANA-008). Local project files only — no URLs, no
 * network (§7.2). Every unknown key, rule id or action and every core-rule downgrade is a problem.
 */
export function loadRuleset(root: string, configured: string): RulesetState {
  const absolutePath = path.resolve(root, configured);
  const state: RulesetState = { relativePath: configured, absolutePath, rules: new Map(), problems: [] };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(configured)) {
    state.referenceProblem = `Ruleset ${JSON.stringify(configured)} is a URL; only local files inside the project are supported.`;
    return state;
  }
  const rel = path.relative(root, absolutePath);
  if (path.isAbsolute(configured) || rel.startsWith('..') || path.isAbsolute(rel)) {
    state.referenceProblem = `Ruleset ${JSON.stringify(configured)} must be a relative path inside the project.`;
    return state;
  }
  if (!existsSync(absolutePath)) {
    state.referenceProblem = `Ruleset file ${JSON.stringify(configured)} was not found.`;
    return state;
  }
  try {
    const real = path.relative(realpathSync(root), realpathSync(absolutePath));
    if (real.startsWith('..') || path.isAbsolute(real)) {
      state.referenceProblem = `Ruleset ${JSON.stringify(configured)} resolves outside the project.`;
      return state;
    }
    state.rawText = readFileSync(absolutePath, 'utf8');
  } catch (e) {
    state.referenceProblem = `Ruleset ${JSON.stringify(configured)} could not be read: ${(e as Error).message}`;
    return state;
  }
  const text = state.rawText;
  const at = (needle: string, from = 0) => {
    const i = text.indexOf(needle, from);
    return i < 0 ? { start: 0, end: 0 } : { start: i, end: i + needle.length };
  };
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    const pos = /position (\d+)/.exec((e as Error).message);
    const offset = pos ? Math.min(Number(pos[1]), text.length) : 0;
    state.problems.push({ message: `Ruleset is not valid JSON: ${(e as Error).message}`, start: offset, end: offset });
    return state;
  }
  if (!isObject(raw)) {
    state.problems.push({ message: 'A ruleset must contain a JSON object.', start: 0, end: 0 });
    return state;
  }
  for (const k of Object.keys(raw)) {
    if (!['$schema', 'name', 'description', 'rules'].includes(k)) state.problems.push({ message: `Unknown ruleset setting '${k}'.`, ...at(JSON.stringify(k)) });
  }
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string') state.problems.push({ message: "'name' must be a string.", ...at('"name"') });
    else state.name = raw.name;
  }
  if (raw.rules === undefined) return state;
  if (!Array.isArray(raw.rules)) {
    state.problems.push({ message: "'rules' must be an array of { \"id\", \"action\" } entries.", ...at('"rules"') });
    return state;
  }
  let cursor = Math.max(0, text.indexOf('"rules"'));
  for (const entry of raw.rules as unknown[]) {
    if (!isObject(entry)) {
      state.problems.push({ message: 'Each rule entry must be an object with "id" and "action".', ...at('{', cursor) });
      continue;
    }
    const idText = typeof entry.id === 'string' ? JSON.stringify(entry.id) : '"id"';
    const span = at(idText, cursor);
    if (span.end > 0) cursor = span.end;
    for (const k of Object.keys(entry)) {
      if (!['id', 'action', 'justification'].includes(k)) state.problems.push({ message: `Unknown rule setting '${k}'.`, ...at(JSON.stringify(k), span.start) });
    }
    if (typeof entry.id !== 'string') {
      state.problems.push({ message: 'Rule entry without a string "id".', ...span });
      continue;
    }
    const id = entry.id.toUpperCase();
    const action = entry.action;
    const actionSpan = at(JSON.stringify(action ?? ''), span.start);
    if (typeof action !== 'string' || !(RULE_ACTIONS as readonly string[]).includes(action)) {
      state.problems.push({ message: `Unknown action ${JSON.stringify(action)} for ${entry.id}; expected ${RULE_ACTIONS.join(', ')}.`, ...(actionSpan.end ? actionSpan : span) });
      continue;
    }
    const a = action as RuleAction;
    if (CORE_RULE_BY_ID.has(id)) {
      if (!coreActionAllowed(id, a)) {
        const rule = CORE_RULE_BY_ID.get(id)!;
        state.problems.push({
          message: `${entry.id} is a core rule (${rule.defaultSeverity}); it can be raised but not lowered or disabled (ANA-008). Use a baseline (calcheck baseline) for known findings.`,
          ...span,
        });
        continue;
      }
    } else if (!COP_RULE_BY_ID.has(id)) {
      state.problems.push({ message: `Unknown rule id ${JSON.stringify(entry.id)}. Run 'calcheck rules' for the list of rules.`, ...span });
      continue;
    }
    if (state.rules.has(id)) state.problems.push({ message: `${entry.id} is listed more than once; the last entry wins.`, ...span });
    state.rules.set(id, a);
  }
  return state;
}

export interface AnalysisSettings {
  preset: Preset;
  enabled: boolean;
  analyzers: string[];
}

/**
 * Effective action of every rule (ANA-007): product default < preset < project ruleset. Cops of a
 * disabled analyzer (or with `analysis.enabled: false`) do not run, whatever the ruleset says;
 * core rules always run (ANA-001/ANA-008).
 */
export function ruleCatalog(settings: AnalysisSettings, ruleset?: RulesetState): RuleInfo[] {
  const out: RuleInfo[] = [];
  for (const r of CORE_RULES) {
    const def = severityToAction(r.defaultSeverity);
    const set = ruleset?.rules.get(r.id);
    const byPreset = PRESET_CORE_ACTIONS[settings.preset]?.[r.id];
    out.push({
      id: r.id,
      analyzer: 'core',
      category: r.category,
      title: r.title,
      defaultAction: def,
      effectiveAction: set ?? byPreset ?? def,
      source: set ? 'ruleset' : byPreset ? 'preset' : 'product',
      configurable: r.configurable === 'any' ? 'any' : r.category === 'coverage' ? 'raise-or-hide' : 'raise-only',
      helpUri: helpUriFor(r.id),
    });
  }
  for (const r of COP_RULES) {
    const active = settings.enabled && settings.analyzers.includes(r.analyzer);
    const set = ruleset?.rules.get(r.id);
    out.push({
      id: r.id,
      analyzer: r.analyzer,
      category: r.category,
      title: r.title,
      description: r.description,
      defaultAction: r.actions['legacy-safe'],
      effectiveAction: !active ? 'None' : (set ?? r.actions[copPreset(settings.preset)]),
      source: !active ? 'analyzer-disabled' : set ? 'ruleset' : 'preset',
      confidence: r.confidence,
      configurable: 'any',
      helpUri: copHelpUri(r.id),
    });
  }
  return out;
}
