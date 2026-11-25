import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { findProfile, ProfileId } from '../platform-model/profiles';
import { sha256 } from '../source-model/source-file';

export const CONFIG_FILE = 'calconfig.json';

export interface CalConfig {
  schemaVersion: 1;
  target: { version: ProfileId | null; build: string | null };
  sources: { include: string[]; exclude: string[]; encoding: 'cp850' };
  packages: { directory: string };
  build: { directory: string; warningsAsErrors: boolean; strictCoverage: boolean };
  analysis: { preset: 'legacy-safe' | 'recommended' | 'strict'; enabled: boolean; analyzers: string[]; ruleset: string | null };
}

import { KNOWN_ANALYZERS } from '../analyzers/rules';
import { loadRuleset, RulesetState } from './ruleset';
export { KNOWN_ANALYZERS };

export function defaultConfig(): CalConfig {
  return {
    schemaVersion: 1,
    target: { version: null, build: null },
    sources: {
      include: ['**/*.txt'],
      exclude: ['.calpackages/**', '.calbuild/**', '.git/**', 'node_modules/**', '.vscode/**'],
      encoding: 'cp850',
    },
    packages: { directory: '.calpackages' },
    build: { directory: '.calbuild', warningsAsErrors: false, strictCoverage: false },
    analysis: { preset: 'legacy-safe', enabled: true, analyzers: [...KNOWN_ANALYZERS], ruleset: null },
  };
}

export interface ConfigProblem {
  path: string;
  message: string;
}

export interface LoadedConfig {
  config: CalConfig;
  /** Absolute path of calconfig.json if one exists. */
  configPath?: string;
  problems: ConfigProblem[];
  /** True when target.version names a known profile (§3.3). */
  profileConfirmed: boolean;
  /** Hash of the effective configuration (PKG-003/PKG-007). */
  hash: string;
  /** Raw text of calconfig.json, used to place configuration diagnostics. */
  rawText?: string;
  /** Offset of a JSON syntax error, if the file could not be parsed. */
  syntaxErrorOffset?: number;
  /** Project ruleset named by `analysis.ruleset` (S06), if configured. */
  ruleset?: RulesetState;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function checkKeys(obj: Record<string, unknown>, allowed: string[], at: string, problems: ConfigProblem[]): void {
  for (const k of Object.keys(obj)) {
    if (k === '$schema') continue;
    if (!allowed.includes(k)) problems.push({ path: `${at}${k}`, message: `Unknown setting '${at}${k}'.` });
  }
}

function isSafeRelativeDir(p: string): boolean {
  if (!p || path.isAbsolute(p) || /^[A-Za-z]:/.test(p)) return false;
  const norm = path.posix.normalize(p.replace(/\\/g, '/'));
  return !norm.startsWith('..') && norm !== '.' && !norm.startsWith('/');
}

/** Validates a parsed calconfig.json. Typos are reported, never silently ignored (ANA-006). */
export function validateConfig(raw: unknown): { config: CalConfig; problems: ConfigProblem[] } {
  const problems: ConfigProblem[] = [];
  const config = defaultConfig();
  if (!isObject(raw)) {
    problems.push({ path: '', message: 'calconfig.json must contain a JSON object.' });
    return { config, problems };
  }
  checkKeys(raw, ['schemaVersion', 'target', 'sources', 'packages', 'build', 'analysis'], '', problems);
  if (raw.schemaVersion !== 1) problems.push({ path: 'schemaVersion', message: `Unsupported schemaVersion ${JSON.stringify(raw.schemaVersion)}; expected 1.` });

  if (raw.target !== undefined) {
    if (!isObject(raw.target)) problems.push({ path: 'target', message: "'target' must be an object." });
    else {
      checkKeys(raw.target, ['version', 'build'], 'target.', problems);
      const v = raw.target.version;
      if (v !== null && v !== undefined) {
        const profile = typeof v === 'string' ? findProfile(v) : undefined;
        if (!profile) problems.push({ path: 'target.version', message: `Unknown target version ${JSON.stringify(v)}. Known: NAV2009, NAV2009SP1, NAV2009R2, NAV2013, NAV2013R2, NAV2015, NAV2016, NAV2017, NAV2018.` });
        else config.target.version = profile.id;
      }
      const b = raw.target.build;
      if (b !== null && b !== undefined) {
        if (typeof b !== 'string') problems.push({ path: 'target.build', message: "'target.build' must be a string or null." });
        else config.target.build = b;
      }
    }
  }

  if (raw.sources !== undefined) {
    if (!isObject(raw.sources)) problems.push({ path: 'sources', message: "'sources' must be an object." });
    else {
      checkKeys(raw.sources, ['include', 'exclude', 'encoding'], 'sources.', problems);
      for (const key of ['include', 'exclude'] as const) {
        const v = raw.sources[key];
        if (v === undefined) continue;
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) problems.push({ path: `sources.${key}`, message: `'sources.${key}' must be an array of glob strings.` });
        else config.sources[key] = v as string[];
      }
      const enc = raw.sources.encoding;
      if (enc !== undefined && (typeof enc !== 'string' || enc.toLowerCase() !== 'cp850')) {
        problems.push({ path: 'sources.encoding', message: `Unsupported encoding ${JSON.stringify(enc)}; this release supports 'cp850' only.` });
      }
    }
  }

  for (const [section, keys] of [
    ['packages', ['directory']],
    ['build', ['directory', 'warningsAsErrors', 'strictCoverage']],
  ] as const) {
    const v = raw[section];
    if (v === undefined) continue;
    if (!isObject(v)) {
      problems.push({ path: section, message: `'${section}' must be an object.` });
      continue;
    }
    checkKeys(v, [...keys], `${section}.`, problems);
    if (v.directory !== undefined) {
      if (typeof v.directory !== 'string' || !isSafeRelativeDir(v.directory)) problems.push({ path: `${section}.directory`, message: `'${section}.directory' must be a relative path inside the project.` });
      else (config[section] as { directory: string }).directory = v.directory;
    }
    if (section === 'build') {
      for (const flag of ['warningsAsErrors', 'strictCoverage'] as const) {
        if (v[flag] === undefined) continue;
        if (typeof v[flag] !== 'boolean') problems.push({ path: `build.${flag}`, message: `'build.${flag}' must be true or false.` });
        else config.build[flag] = v[flag] as boolean;
      }
    }
  }

  if (raw.analysis !== undefined) {
    const a = raw.analysis;
    if (!isObject(a)) problems.push({ path: 'analysis', message: "'analysis' must be an object." });
    else {
      checkKeys(a, ['preset', 'enabled', 'analyzers', 'ruleset'], 'analysis.', problems);
      if (a.preset !== undefined) {
        if (a.preset !== 'legacy-safe' && a.preset !== 'recommended' && a.preset !== 'strict') problems.push({ path: 'analysis.preset', message: `Unknown preset ${JSON.stringify(a.preset)}; expected legacy-safe, recommended or strict.` });
        else config.analysis.preset = a.preset;
      }
      if (a.enabled !== undefined) {
        if (typeof a.enabled !== 'boolean') problems.push({ path: 'analysis.enabled', message: "'analysis.enabled' must be true or false." });
        else config.analysis.enabled = a.enabled;
      }
      if (a.analyzers !== undefined) {
        if (!Array.isArray(a.analyzers)) problems.push({ path: 'analysis.analyzers', message: "'analysis.analyzers' must be an array." });
        else {
          const bad = a.analyzers.filter((x) => !(KNOWN_ANALYZERS as readonly unknown[]).includes(x));
          if (bad.length) problems.push({ path: 'analysis.analyzers', message: `Unknown analyzer(s): ${bad.map((b) => JSON.stringify(b)).join(', ')}.` });
          config.analysis.analyzers = a.analyzers.filter((x): x is string => (KNOWN_ANALYZERS as readonly unknown[]).includes(x));
        }
      }
      if (a.ruleset !== undefined) {
        if (a.ruleset !== null && typeof a.ruleset !== 'string') problems.push({ path: 'analysis.ruleset', message: "'analysis.ruleset' must be a relative path or null." });
        else config.analysis.ruleset = a.ruleset as string | null;
      }
    }
  }
  return { config, problems };
}

/** Load calconfig.json from the project root; absent file = exploration mode with defaults. */
export function loadConfig(root: string): LoadedConfig {
  const configPath = path.join(root, CONFIG_FILE);
  if (!existsSync(configPath)) {
    const config = defaultConfig();
    return { config, problems: [], profileConfirmed: false, hash: sha256(JSON.stringify(config)) };
  }
  let raw: unknown;
  let rawText: string;
  try {
    rawText = readFileSync(configPath, 'utf8');
  } catch (e) {
    const config = defaultConfig();
    return { config, configPath, problems: [{ path: '', message: `calconfig.json could not be read: ${(e as Error).message}` }], profileConfirmed: false, hash: sha256(JSON.stringify(config)) };
  }
  try {
    raw = JSON.parse(rawText.replace(/^\uFEFF/, ''));
  } catch (e) {
    const config = defaultConfig();
    return {
      config,
      configPath,
      problems: [{ path: '', message: `calconfig.json is not valid JSON: ${(e as Error).message}` }],
      profileConfirmed: false,
      hash: sha256(JSON.stringify(config)),
      rawText,
      syntaxErrorOffset: jsonErrorOffset(rawText, (e as Error).message),
    };
  }
  const { config, problems } = validateConfig(raw);
  const ruleset = config.analysis.ruleset ? loadRuleset(root, config.analysis.ruleset) : undefined;
  if (ruleset?.referenceProblem) problems.push({ path: 'analysis.ruleset', message: ruleset.referenceProblem });
  const hash = sha256(JSON.stringify(ruleset ? { config, rules: [...ruleset.rules] } : config));
  return { config, configPath, problems, profileConfirmed: config.target.version !== null, hash, rawText, ruleset };
}

/** Offset from a V8 JSON.parse message ("at position N" or "line L column C"). */
function jsonErrorOffset(text: string, message: string): number | undefined {
  const pos = /position (\d+)/.exec(message);
  if (pos) return Math.min(Number(pos[1]), text.length);
  const lc = /line (\d+) column (\d+)/.exec(message);
  if (lc) {
    const lines = text.split(/\r\n|\n|\r/);
    let offset = 0;
    const line = Math.min(Number(lc[1]) - 1, lines.length - 1);
    for (let i = 0; i < line; i++) offset += lines[i].length + (text[offset + lines[i].length] === '\r' && text[offset + lines[i].length + 1] === '\n' ? 2 : 1);
    return Math.min(offset + Number(lc[2]) - 1, text.length);
  }
  return undefined;
}

/**
 * Best-effort source span of a configuration problem: the last key of its path, searched after
 * the preceding keys. Falls back to the start of the file.
 */
export function locateConfigProblem(text: string, problemPath: string): { start: number; end: number } {
  let from = 0;
  let found: { start: number; end: number } | undefined;
  for (const key of problemPath.split('.').filter(Boolean)) {
    const idx = text.indexOf(`"${key}"`, from);
    if (idx < 0) break;
    found = { start: idx, end: idx + key.length + 2 };
    from = found.end;
  }
  return found ?? { start: 0, end: 0 };
}
