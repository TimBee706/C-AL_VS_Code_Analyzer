#!/usr/bin/env node
import { accessSync, constants as fsConstants, existsSync, readFileSync, statSync, watch as fsWatch, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { getHeapStatistics } from 'node:v8';
import picomatch from 'picomatch';
import {
  type AnalysisStats,
  type Preset,
  PRESETS,
  AnalysisCancelledError,
  analyzeProject,
  BuildResult,
  CONFIG_FILE,
  CORE_RULES,
  createBaseline,
  createSymbolPackages,
  DeclarationCache,
  DEFAULT_BASELINE_FILE,
  isSupportedEncoding,
  SUPPORTED_ENCODINGS,
  writeBaseline,
  discoverSources,
  detectUtf8Suspicion,
  findProfile,
  formatTextDiagnostic,
  proposeConfig,
  PROFILES,
  EXIT,
  LineMap,
  loadConfig,
  pathKey,
  locateConfigProblem,
  PackageLockedError,
  PackagePolicyError,
  removeToolOwnedDirectory,
  ruleCatalog,
  symbolPackageStatus,
  toBuildResult,
  TOOL_VERSION,
  writeBuildReport,
} from '@cal-workbench/core';

interface Options {
  command?: string;
  project: string;
  format: 'text' | 'json';
  warningsAsErrors?: boolean;
  strictCoverage?: boolean;
  status: boolean;
  showInfo: boolean;
  rest: string[];
  /** Text output: list what the coverage counters consist of (0.3.9). */
  coverageDetail?: boolean;
  /** `init --preset <preset>` (0.3.9: gate-strict for agent gates) */
  preset?: Preset;
  /** `init --target <profile>` */
  target?: string;
  dryRun: boolean;
  /** Abort after this many seconds (exit 4). */
  timeoutSec?: number;
  /** `check --files a b`: check only these files (paths relative to the current directory or absolute). */
  files?: string[];
  /** Only print diagnostics of at least this severity. */
  severity?: 'error' | 'warning' | 'info';
  /** Only print diagnostics of files matching these globs (relative to the project). */
  filter?: string[];
  /** Only print diagnostics with these rule ids. */
  rules?: string[];
  noBaseline: boolean;
  /** `baseline --output <file>`, `init --encoding`. */
  output?: string;
  encoding?: string;
  noCache: boolean;
  /** Exit 2 when the project has no calconfig.json (no exploration mode in a gate). */
  requireConfig: boolean;
  timings: boolean;
}

const IMPLEMENTED = ['init', 'doctor', 'check', 'symbols', 'build', 'rebuild', 'watch', 'rules', 'baseline'];

const HELP = `calcheck ${TOOL_VERSION} — static analysis for C/AL text exports (Navision 4.0 to NAV 2018)

Usage: calcheck <command> [options]

Commands:
  init               Create calconfig.json (--target <profile>, --encoding, --preset, --dry-run). Never overwrites.
  doctor             Check environment, configuration, sources, encoding and package state.
  check              Analyse the project and report diagnostics. Writes nothing except the cache.
  build              check + symbol packages (.calpackages/) + build report (.calbuild/report.json).
  rebuild            Delete only tool-owned output (.calpackages/, .calbuild/), then build.
  symbols            Create/update symbol packages. --status shows package state without writing.
  watch              Re-run 'check' on every change; --format json writes NDJSON (calcheck-watch/1).
  rules [<id>]       List all rules with their effective action (or show one rule).
  baseline           Record all current findings in a baseline file (default ${DEFAULT_BASELINE_FILE}),
                     so later checks only report new findings. Activate it in calconfig.json:
                     "analysis": { "baseline": "${DEFAULT_BASELINE_FILE}" }.

Options:
  --project <dir>          Project root containing calconfig.json (default: current directory).
  --format text|json       Output format. JSON goes to stdout only; progress/logs go to stderr.
                           JSON lists info diagnostics (CAL9001, CC0001, ...) only with --show-info;
                           summary and exit code always count them.
  --files <file>...        check: only check these files; the rest of the project is still used
                           to resolve references (declarations come from the cache when unchanged).
  --severity <level>       Only print diagnostics of at least this severity: error, warning, info.
  --filter <glob>...       Only print diagnostics of files matching the globs (e.g. "Table/TAB50*.txt").
  --rule <id>...           Only print diagnostics with these rule ids (e.g. CAL0101 CC0002).
  --no-baseline            Ignore analysis.baseline and report every finding.
  --no-cache               Do not read or write the declaration cache (.calbuild/cache/).
  --require-config         Exit 2 if the project has no calconfig.json (instead of exploration mode).
  --timings                Print the wall time per phase (cache load, parse, index, bind, cache save) to stderr.
  --coverage-detail        Text output: list what the coverage counters consist of (JSON: coverage.breakdown).
  --warnings-as-errors     Fail the gate on warnings (rule severities stay unchanged).
  --strict-coverage        Fail the gate when coverage is partial.
  --show-info              Also print info-level diagnostics (same as --severity info), text and JSON.
  --status                 With 'symbols': report package status without writing.
  --target <profile>       With 'init': NAV version of the exports (${PROFILES.map((p) => p.id).join(', ')}).
  --encoding <code page>   With 'init': code page of the exports (${SUPPORTED_ENCODINGS.join(', ')}; default cp850).
  --preset <preset>        With 'init': analysis.preset (${PRESETS.join(', ')}; default legacy-safe).
                           gate-strict: undeclared names (CAL0115, CAL0116) are errors, for agent and CI gates.
  --output <file>          With 'baseline': file to write (default: analysis.baseline or ${DEFAULT_BASELINE_FILE}).
  --dry-run                With 'init': print the proposed calconfig.json without writing it.
  --timeout <seconds>      Abort check/symbols/build/rebuild after this time (exit 4);
                           not accepted by watch (exit 2).
  --version, -v            Print the tool version.
  --help, -h               Show this help.

Text output: one line per finding, "<file>(<line>,<column>): <severity> <rule>: <message>",
             then a summary. Filters (--severity, --filter, --rule) only change what is printed
             (text and JSON); the exit code and the summary always reflect the whole checked scope.
             CAL9001 is shown once per file and name, with the number of occurrences.
Positions:   text output counts lines and columns from 1; JSON uses LSP ranges counted from 0.
Exit codes:  0 passed · 1 errors found (gate failed) · 2 configuration/I/O/tool error ·
             3 blocked policy action · 4 cancelled/timeout · 5 out of memory (heap limit).

calcheck is a static analyser, not the C/SIDE compiler. A passed check does not guarantee that
the objects compile or import; report wrong findings at
https://github.com/TimBee706/C-AL_VS_Code_Analyzer/issues`;

function parseArgs(rawArgv: string[]): Options | { error: string } | 'help' | 'version' {
  // `--severity=error` is the same as `--severity error` (0.3.5)
  const argv = rawArgv.flatMap((a) => (/^--[a-z-]+=/.test(a) ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a]));
  const o: Options = { project: process.cwd(), format: 'text', status: false, showInfo: false, rest: [], dryRun: false, noBaseline: false, noCache: false, requireConfig: false, timings: false };
  /** Values of a multi-value option: up to the next argument that starts with '--'. */
  const many = (i: number): [string[], number] => {
    const vals: string[] = [];
    let j = i + 1;
    while (j < argv.length && !argv[j].startsWith('--')) vals.push(argv[j++]);
    return [vals, j - 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--files':
      case '--filter':
      case '--rule': {
        const [vals, next] = many(i);
        if (!vals.length) return { error: `${a} requires at least one value.` };
        const list = vals.flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
        if (a === '--files') o.files = [...(o.files ?? []), ...list];
        else if (a === '--filter') o.filter = [...(o.filter ?? []), ...list];
        else o.rules = [...(o.rules ?? []), ...list.map((r) => r.toUpperCase())];
        i = next;
        break;
      }
      case '--severity': {
        const v = argv[++i];
        if (v !== 'error' && v !== 'warning' && v !== 'info') return { error: "--severity must be 'error', 'warning' or 'info'." };
        o.severity = v;
        break;
      }
      case '--no-baseline':
        o.noBaseline = true;
        break;
      case '--no-cache':
        o.noCache = true;
        break;
      case '--require-config':
        o.requireConfig = true;
        break;
      case '--timings':
        o.timings = true;
        break;
      case '--output': {
        const v = argv[++i];
        if (!v) return { error: '--output requires a file name.' };
        o.output = v;
        break;
      }
      case '--encoding': {
        const v = argv[++i];
        if (!v || !isSupportedEncoding(v)) return { error: `--encoding must be one of ${SUPPORTED_ENCODINGS.join(', ')}.` };
        o.encoding = v.toLowerCase();
        break;
      }
      case '-h':
      case '--help':
        return 'help';
      case '-v':
      case '--version':
        return 'version';
      case '--project': {
        const v = argv[++i];
        if (!v) return { error: '--project requires a directory.' };
        o.project = path.resolve(v);
        break;
      }
      case '--format': {
        const v = argv[++i];
        if (v !== 'text' && v !== 'json') return { error: "--format must be 'text' or 'json'." };
        o.format = v;
        break;
      }
      case '--warnings-as-errors':
        o.warningsAsErrors = true;
        break;
      case '--strict-coverage':
        o.strictCoverage = true;
        break;
      case '--status':
        o.status = true;
        break;
      case '--coverage-detail':
        o.coverageDetail = true;
        break;
      case '--show-info':
        o.showInfo = true;
        break;
      case '--preset': {
        const v = argv[++i];
        if (!v || !(PRESETS as readonly string[]).includes(v)) return { error: `--preset must be one of ${PRESETS.join(', ')}.` };
        o.preset = v as Preset;
        break;
      }
      case '--target': {
        const v = argv[++i];
        if (!v) return { error: '--target requires a profile id, e.g. NAV2018.' };
        o.target = v;
        break;
      }
      case '--dry-run':
        o.dryRun = true;
        break;
      case '--timeout': {
        const v = Number(argv[++i]);
        if (!Number.isFinite(v) || v <= 0) return { error: '--timeout requires a positive number of seconds.' };
        o.timeoutSec = v;
        break;
      }
      default:
        if (a.startsWith('-')) return { error: `Unknown option '${a}'.` };
        if (!o.command) o.command = a;
        else o.rest.push(a);
    }
  }
  return o;
}

const log = (msg: string) => process.stderr.write(`${msg}\n`);

const RANK = { hidden: 0, info: 1, warning: 2, error: 3 } as const;

/** Output filters (--severity, --filter, --rule); they never change the gate. */
function outputFilter(o: Options): (d: BuildResult['diagnostics'][number]) => boolean {
  const min = RANK[o.severity ?? (o.showInfo ? 'info' : 'warning')];
  const glob = o.filter?.length ? picomatch(o.filter.map((g) => g.replace(/\\/g, '/')), { nocase: true, dot: true }) : undefined;
  const rules = o.rules?.length ? new Set(o.rules) : undefined;
  return (d) => d.severity !== 'hidden' && RANK[d.severity] >= min && (!glob || glob(d.file)) && (!rules || rules.has(d.id.toUpperCase()));
}

/**
 * JSON result with the output filters applied to `diagnostics`; `summary` still covers everything.
 * Like the text output, infos are only included with --show-info or --severity info (0.3.5).
 */
function filteredJson(result: BuildResult, o: Options): BuildResult & { shown?: number } {
  const keep = outputFilter(o);
  const diagnostics = aggregateCoverage(result.diagnostics.filter(keep)).map(canonicalDiagnostic);
  return { ...result, diagnostics, shown: diagnostics.length };
}

const DIAGNOSTIC_KEYS = ['id', 'category', 'severity', 'message', 'uri', 'file', 'range', 'confidence', 'helpUri', 'relatedInformation'];

/**
 * Same key order for every diagnostic, whether it was analysed now or read from the cache: the JSON
 * of two runs over the same files is byte-identical apart from timestamps (0.3.6).
 */
function canonicalDiagnostic<T extends object>(d: T): T {
  const src = d as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const keys = [...DIAGNOSTIC_KEYS.filter((k) => k in src), ...Object.keys(src).filter((k) => !DIAGNOSTIC_KEYS.includes(k)).sort()];
  for (const k of keys) if (src[k] !== undefined) out[k] = k === 'range' ? canonicalRange(src[k]) : src[k];
  return out as T;
}

function canonicalRange(r: unknown): unknown {
  const x = r as { start: { line: number; character: number }; end: { line: number; character: number } };
  return { start: { line: x.start.line, character: x.start.character }, end: { line: x.end.line, character: x.end.character } };
}

/**
 * CAL9001 (name not resolved by the model) once per file and name: the first occurrence carries the
 * number of occurrences (0.3.5; 14561 infos on a real NAV 2016 export). The gate is not affected.
 */
function aggregateCoverage<T extends BuildResult['diagnostics'][number]>(list: T[]): T[] {
  const firstOf = new Map<string, { d: T; n: number }>();
  const out: T[] = [];
  for (const d of list) {
    const name = d.id === 'CAL9001' ? /^'([^']*)'/.exec(d.message)?.[1] : undefined;
    if (name === undefined) {
      out.push(d);
      continue;
    }
    const k = `${d.file}|${name.toUpperCase()}`;
    const seen = firstOf.get(k);
    if (seen) {
      seen.n++;
      continue;
    }
    const entry = { d: { ...d }, n: 1 };
    firstOf.set(k, entry);
    out.push(entry.d);
  }
  for (const { d, n } of firstOf.values()) if (n > 1) d.message += ` (${n} occurrences in this file; the first is shown)`;
  return out;
}

function printText(result: BuildResult, o: Options): void {
  const out: string[] = [];
  const keep = outputFilter(o);
  let shown = 0;
  for (const d of aggregateCoverage(result.diagnostics.filter(keep))) {
    shown++;
    out.push(formatTextDiagnostic(d));
  }
  for (const p of result.configProblems) out.push(`calconfig.json: error ${p.path || '(root)'}: ${p.message}`);
  const c = result.coverage;
  out.push('');
  out.push(
    `${result.status === 'passed' ? 'PASSED' : 'FAILED'} (local static analysis) — ${result.summary.errors} error(s), ${result.summary.warnings} warning(s), ${result.summary.infos} info(s)` +
      (shown !== result.diagnostics.filter((d) => d.severity !== 'hidden').length ? ` · ${shown} shown` : '') +
      (c.suppressedByBaseline ? ` · ${c.suppressedByBaseline} known finding(s) suppressed by baseline` : ''),
  );
  if (result.gateReasons?.length) out.push(`Gate failed: ${result.gateReasons.join('; ')}.`);
  // B5 of the 0.3.9 run: point a passing gate with undeclared names to the strict preset
  const undeclared = result.diagnostics.filter((d) => (d.id === 'CAL0115' || d.id === 'CAL0116') && d.severity === 'warning').length;
  if (undeclared) out.push(`Note: ${undeclared} undeclared name(s) (CAL0115/CAL0116) are warnings; with "preset": "gate-strict" in calconfig.json (analysis) they fail the gate.`);
  out.push(
    `Profile: ${result.targetProfile}${c.profileConfirmed ? '' : ' (not confirmed: exploration mode)'} · Files: ${c.filesDiscovered} discovered, ${c.filesParsed} parsed${c.filesChecked !== c.filesDiscovered ? `, ${c.filesChecked} checked (--files)` : ''} · Objects: ${c.objectsIndexed}`,
  );
  out.push(
    `Coverage: ${c.status} · extraction gaps ${c.extractionGaps} · unsupported constructs ${c.unsupportedConstructs} · missing external metadata ${c.missingExternalMetadata} · unresolved names ${c.unresolvedNames} · unresolved static references ${c.unresolvedStaticReferences}`,
  );
  if (o.coverageDetail) for (const [k, v] of Object.entries(c.breakdown ?? {})) out.push(`  ${String(v).padStart(7)}  ${k}`);
  out.push(`Packages: ${result.artifacts.packagesStatus}${result.artifacts.packagesDirectory ? ` (${result.artifacts.packagesDirectory})` : ''}`);
  if (result.artifacts.reportPath) out.push(`Report: ${result.artifacts.reportPath}`);
  process.stdout.write(out.join('\n') + '\n');
}

/** `calcheck rules [<id>]`: catalogue with effective actions and their source (ANA-004, ANA-009). */
function printRules(o: Options, loaded: ReturnType<typeof loadConfig>): number {
  let rules = ruleCatalog(loaded.config.analysis, loaded.ruleset);
  const wanted = o.rest[0];
  if (wanted) {
    rules = rules.filter((r) => r.id.toUpperCase() === wanted.toUpperCase());
    if (!rules.length) return toolError(o, `Unknown rule id '${wanted}'.`, EXIT.toolError);
  }
  if (o.format === 'json') {
    process.stdout.write(JSON.stringify({ schemaVersion: 1, command: 'rules', toolVersion: TOOL_VERSION, preset: loaded.config.analysis.preset, ruleset: loaded.ruleset?.relativePath ?? null, rules }, null, 2) + '\n');
    return EXIT.ok;
  }
  const out = [`Preset: ${loaded.config.analysis.preset} · Ruleset: ${loaded.ruleset?.relativePath ?? '(none)'} · Cops ${loaded.config.analysis.enabled ? 'enabled' : 'disabled'}`, ''];
  for (const r of rules) {
    out.push(`${r.id.padEnd(8)} ${r.effectiveAction.padEnd(8)} ${`(${r.source})`.padEnd(20)} ${r.analyzer.padEnd(20)} ${r.title}`);
    if (wanted) {
      if (r.description) out.push('', r.description);
      out.push('', `Default: ${r.defaultAction} · Configurable: ${r.configurable}${r.confidence ? ` · Confidence: ${r.confidence}` : ''}`, `Help: ${r.helpUri}`);
    }
  }
  process.stdout.write(out.join('\n') + '\n');
  return EXIT.ok;
}

function toolError(o: Options, message: string, code: number): number {
  if (o.format === 'json') {
    process.stdout.write(JSON.stringify({ schemaVersion: 1, command: o.command, status: 'tool-error', toolVersion: TOOL_VERSION, error: message }, null, 2) + '\n');
  } else log(`calcheck: ${message}`);
  return code;
}

/** `calcheck init`: proposes and writes calconfig.json without VS Code (CLI-001, J1). Never overwrites. */
function init(o: Options): number {
  const configPath = path.join(o.project, CONFIG_FILE);
  if (existsSync(configPath)) return toolError(o, `${configPath} already exists; init never overwrites it. Edit the file instead.`, EXIT.policy);
  const profile = o.target ? findProfile(o.target) : undefined;
  if (!profile) {
    return toolError(o, `init requires --target <profile> naming the NAV version of the exports: ${PROFILES.map((p) => p.id).join(', ')}.`, EXIT.toolError);
  }
  const { config, folders } = proposeConfig(o.project, profile.id);
  if (o.encoding) config.sources.encoding = o.encoding as typeof config.sources.encoding;
  if (o.preset) config.analysis.preset = o.preset;
  const text = JSON.stringify(config, null, 2) + '\n';
  if (!o.dryRun) writeFileSync(configPath, text, { flag: 'wx' });
  if (o.format === 'json') {
    process.stdout.write(JSON.stringify({ schemaVersion: 1, command: 'init', status: o.dryRun ? 'dry-run' : 'created', toolVersion: TOOL_VERSION, path: configPath, sourceFolders: folders, config }, null, 2) + '\n');
  } else {
    process.stdout.write(`${o.dryRun ? 'Would create' : 'Created'} ${configPath} for ${profile.displayName} (${folders.length} source folder(s) detected):\n\n${text}`);
    if (!folders.length) log('calcheck: no export folder detected; sources.include stays **/*.txt. Narrow it to the object folders.');
    if (!o.dryRun) log(`Next: calcheck check. In VS Code, set files.encoding to ${config.sources.encoding} for this folder ('C/AL: Create calconfig.json' does that).`);
  }
  return EXIT.ok;
}

interface DoctorCheck {
  id: string;
  status: 'ok' | 'warning' | 'error';
  message: string;
}

/** `calcheck doctor`: environment and project health without analysing code (CLI-001). */
function doctor(o: Options): number {
  const checks: DoctorCheck[] = [];
  const add = (id: string, status: DoctorCheck['status'], message: string) => checks.push({ id, status, message });
  const [major, minor] = process.versions.node.split('.').map(Number);
  add('node', major > 22 || (major === 22 && minor >= 12) ? 'ok' : 'error', `Node.js ${process.versions.node} (required: 22.12 or later).`);
  if (!existsSync(o.project)) {
    add('project', 'error', `Project directory not found: ${o.project}`);
  } else {
    const loaded = loadConfig(o.project);
    if (!loaded.configPath) add('config', 'warning', `No ${CONFIG_FILE}: exploration mode, profile not confirmed. Run 'calcheck init --target <profile>'.`);
    else if (loaded.problems.length) for (const p of loaded.problems) add('config', 'error', `${CONFIG_FILE}${p.path ? ` (${p.path})` : ''}: ${p.message}`);
    else add('config', 'ok', `${CONFIG_FILE} is valid.`);
    if (loaded.configPath) {
      add('profile', loaded.profileConfirmed ? 'ok' : 'warning', loaded.profileConfirmed ? `Target profile ${loaded.config.target.version}.` : 'Target profile not set: profile gates and a complete build need target.version.');
    }
    if (loaded.ruleset) {
      if (loaded.ruleset.problems.length) for (const p of loaded.ruleset.problems) add('ruleset', 'error', `${loaded.ruleset.relativePath}: ${p.message}`);
      else if (!loaded.ruleset.referenceProblem) add('ruleset', 'ok', `${loaded.ruleset.relativePath}: ${loaded.ruleset.rules.size} rule setting(s).`);
    }
    const discovered = discoverSources(o.project, loaded.config);
    if (!discovered.files.length) add('sources', 'error', `No source files match sources.include (${loaded.config.sources.include.join(', ')}).`);
    else add('sources', discovered.truncated ? 'warning' : 'ok', `${discovered.files.length} source file(s)${discovered.truncated ? ' (limit reached; narrow sources.include)' : ''}.`);
    if (discovered.nestedProjects.length) add('sources', 'warning', `Nested projects are excluded: ${discovered.nestedProjects.join(', ')}.`);
    // heap needed for a run without cache (0.3.10, B3: 250 MB of sources ran with 700 MB, not with 450 MB)
    let bytes = 0;
    for (const f of discovered.files) {
      try {
        bytes += statSync(f.absolutePath).size;
      } catch {
        // unreadable files are reported by check
      }
    }
    const need = Math.max(256, Math.ceil((bytes / 1048576) * 2.5 + 100));
    const limit = configuredHeapMb();
    add(
      'memory',
      limit >= need ? 'ok' : 'warning',
      `JavaScript heap limit ${limit} MB; rough estimate for a run without cache on ${Math.round(bytes / 1048576)} MB of sources: ${need} MB (250 MB of sources ran with 700 MB)${limit >= need ? '' : ` (raise it with NODE_OPTIONS=--max-old-space-size=${Math.ceil(need / 256) * 256})`}.`,
    );
    const sample = discovered.files.slice(0, 200);
    const suspicious = sample.filter((f) => {
      try {
        return !!detectUtf8Suspicion(readFileSync(f.absolutePath));
      } catch {
        return false;
      }
    });
    if (sample.length) {
      add(
        'encoding',
        suspicious.length ? 'warning' : 'ok',
        suspicious.length
          ? `${suspicious.length} of ${sample.length} sampled file(s) look like UTF-8, not CP850 (e.g. ${suspicious[0].relativePath}).`
          : `${sample.length} sampled file(s) look like CP850.`,
      );
    }
    if (!loaded.problems.length) {
      const pkg = symbolPackageStatus(o.project);
      const st = pkg.status as string;
      add('packages', st === 'complete' ? 'ok' : 'warning', `Symbol packages: ${st}${pkg.reasons.length ? ` (${pkg.reasons.join(' ')})` : ''}.`);
      if (existsSync(path.join(pkg.directory, '.lock'))) add('packages', 'warning', `A writer lock exists (${path.join(pkg.directory, '.lock')}); another calcheck or VS Code may be writing.`);
      try {
        accessSync(existsSync(pkg.directory) ? pkg.directory : o.project, fsConstants.W_OK);
        add('write-access', 'ok', 'Package directory is writable.');
      } catch {
        add('write-access', 'error', `No write access for ${existsSync(pkg.directory) ? pkg.directory : o.project}.`);
      }
    }
  }
  const failed = checks.some((c) => c.status === 'error');
  if (o.format === 'json') {
    process.stdout.write(JSON.stringify({ schemaVersion: 1, command: 'doctor', status: failed ? 'failed' : 'passed', toolVersion: TOOL_VERSION, checks }, null, 2) + '\n');
  } else {
    const mark = { ok: 'ok   ', warning: 'warn ', error: 'ERROR' } as const;
    process.stdout.write(checks.map((c) => `${mark[c.status]} ${c.id.padEnd(12)} ${c.message}`).join('\n') + `\n\n${failed ? 'Problems found.' : 'No blocking problems.'}\n`);
  }
  return failed ? EXIT.toolError : EXIT.ok;
}

/**
 * `calcheck watch`: re-runs `check` after file changes (debounced). Text mode prints a summary per
 * run; `--format json` writes one NDJSON event per line (schema `calcheck-watch/1`, CLI-007).
 * Ends with exit 0 on Ctrl+C (SIGINT/SIGTERM).
 */
async function watchProject(o: Options): Promise<number> {
  if (!existsSync(o.project)) return toolError(o, `Project directory not found: ${o.project}`, EXIT.toolError);
  const emit = (event: Record<string, unknown>) => process.stdout.write(JSON.stringify({ schema: 'calcheck-watch/1', time: new Date().toISOString(), ...event }) + '\n');
  let run = 0;
  let running = false;
  let again = false;
  let current: AbortController | undefined;
  const once = async () => {
    if (running) {
      again = true;
      current?.abort();
      return;
    }
    running = true;
    run++;
    const n = run;
    current = new AbortController();
    try {
      const loaded = loadConfig(o.project);
      const problems = [...loaded.problems.map((p) => `${CONFIG_FILE}${p.path ? ` (${p.path})` : ''}: ${p.message}`), ...(loaded.ruleset?.problems ?? []).map((p) => `${loaded.ruleset!.relativePath}: ${p.message}`)];
      if (problems.length) {
        if (o.format === 'json') emit({ event: 'error', run: n, exitCode: EXIT.toolError, kind: 'configuration', problems });
        else log(`[run ${n}] configuration errors:\n  ${problems.join('\n  ')}`);
      } else {
        const analysis = await analyzeProject({ root: o.project, loaded, signal: current.signal, retainSyntax: 'none' });
        const { result, exitCode } = toBuildResult('check', analysis, { warningsAsErrors: o.warningsAsErrors, strictCoverage: o.strictCoverage }, { packagesStatus: 'not-written' });
        if (o.format === 'json') emit({ event: 'result', run: n, exitCode, result });
        else {
          process.stdout.write(`\n[run ${n} · ${new Date().toLocaleTimeString()}]\n`);
          printText(result, o);
        }
      }
    } catch (e) {
      if (!(e instanceof AnalysisCancelledError)) {
        if (o.format === 'json') emit({ event: 'error', run: n, exitCode: EXIT.toolError, kind: 'internal', message: (e as Error).message });
        else log(`[run ${n}] internal error: ${(e as Error).stack ?? e}`);
      }
    } finally {
      running = false;
      if (again) {
        again = false;
        void once();
      }
    }
  };

  const loaded = loadConfig(o.project);
  const ignored = [loaded.config.packages.directory, loaded.config.build.directory, '.git', 'node_modules'].map((d) => d.replace(/\\/g, '/').replace(/\/$/, '') + '/');
  let timer: NodeJS.Timeout | undefined;
  const watcher = fsWatch(o.project, { recursive: true }, (_event, name) => {
    const rel = (name ? String(name) : '').replace(/\\/g, '/');
    if (rel && ignored.some((d) => rel === d.slice(0, -1) || rel.startsWith(d))) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void once(), 300);
  });
  if (o.format === 'json') emit({ event: 'started', root: o.project, toolVersion: TOOL_VERSION });
  else log(`calcheck: watching ${o.project} — press Ctrl+C to stop.`);
  await once();
  return new Promise<number>((resolve) => {
    const stop = () => {
      watcher.close();
      if (timer) clearTimeout(timer);
      current?.abort();
      if (o.format === 'json') emit({ event: 'stopped', runs: run });
      else log('calcheck: watch stopped.');
      resolve(EXIT.ok);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

async function run(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if (parsed === 'help') {
    process.stdout.write(HELP + '\n');
    return EXIT.ok;
  }
  if (parsed === 'version') {
    process.stdout.write(`${TOOL_VERSION}\n`);
    return EXIT.ok;
  }
  if ('error' in parsed) {
    log(`calcheck: ${parsed.error}\n\n${HELP}`);
    return EXIT.toolError;
  }
  const o = parsed;
  if (!o.command) {
    process.stdout.write(HELP + '\n');
    return EXIT.toolError;
  }
  if (!IMPLEMENTED.includes(o.command)) return toolError(o, `Unknown command '${o.command}'. See --help.`, EXIT.toolError);
  if (!existsSync(o.project)) return toolError(o, `Project directory not found: ${o.project}`, EXIT.toolError);

  if (o.command === 'init') return init(o);
  if (o.command === 'doctor') return doctor(o);
  // watch runs until stopped; a timeout would silently do nothing (0.3.3)
  if (o.command === 'watch' && o.timeoutSec !== undefined) return toolError(o, '--timeout is not supported for watch (it runs until stopped with Ctrl+C). Use it with check, symbols, build or rebuild.', EXIT.toolError);
  if (o.command === 'watch') return watchProject(o);
  if (o.command === 'rules' && o.rest[0]?.toLowerCase() === 'list') o.rest.shift();

  const loaded = loadConfig(o.project);
  if (loaded.ruleset?.problems.length) {
    // Ruleset problems are configuration errors too (ANA-006, CLI-005).
    const rs = loaded.ruleset;
    const map = new LineMap(rs.rawText ?? '');
    const problems = rs.problems.map((p) => ({ id: 'CAL0007', file: rs.relativePath, message: p.message, range: map.rangeOf(p.start, p.end) }));
    if (o.format === 'json') {
      process.stdout.write(JSON.stringify({ schemaVersion: 1, command: o.command, status: 'tool-error', toolVersion: TOOL_VERSION, error: 'Invalid ruleset', configProblems: problems }, null, 2) + '\n');
    } else {
      for (const p of problems) log(`${p.file}(${p.range.start.line + 1},${p.range.start.character + 1}): error CAL0007: ${p.message}`);
    }
    if (!loaded.problems.length) return EXIT.toolError;
  }
  if (loaded.problems.length > 0) {
    // Configuration problems are tool/config errors, never source errors (CLI-005).
    const text = loaded.rawText ?? '';
    const map = new LineMap(text);
    const problems = loaded.problems.map((p) => {
      const span = loaded.syntaxErrorOffset !== undefined && p.path === '' ? { start: loaded.syntaxErrorOffset, end: loaded.syntaxErrorOffset } : locateConfigProblem(text, p.path);
      return { id: 'CAL0007', path: p.path, message: p.message, range: map.rangeOf(span.start, span.end) };
    });
    if (o.format === 'json') {
      process.stdout.write(JSON.stringify({ schemaVersion: 1, command: o.command, status: 'tool-error', toolVersion: TOOL_VERSION, error: 'Invalid calconfig.json', configProblems: problems }, null, 2) + '\n');
    } else {
      for (const p of problems) log(`calconfig.json(${p.range.start.line + 1},${p.range.start.character + 1}): error CAL0007: ${p.message}`);
    }
    return EXIT.toolError;
  }
  if (!loaded.configPath) {
    if (o.requireConfig) return toolError(o, `No ${CONFIG_FILE} in ${o.project} (--require-config). Run 'calcheck init --target <profile>'.`, EXIT.toolError);
    // `rules` only lists the catalogue: the analysis mode does not matter there
    if (o.command !== 'rules') log('calcheck: no calconfig.json found — exploration mode with default settings; profile not confirmed.');
  }
  if (['check', 'build', 'rebuild', 'symbols', 'baseline'].includes(o.command) && !(o.command === 'symbols' && o.status)) {
    // A gate must not pass silently because the configuration points at nothing (K1, K2).
    const baseline = loaded.config.analysis.baseline;
    if (baseline && !o.noBaseline && o.command !== 'baseline' && !existsSync(path.resolve(o.project, baseline))) {
      return toolError(o, `analysis.baseline file not found: ${baseline}. Create it with 'calcheck baseline' or remove the setting from ${CONFIG_FILE}.`, EXIT.toolError);
    }
    const discovered = discoverSources(o.project, loaded.config);
    if (discovered.files.length === 0) {
      return toolError(o, `No source files found: sources.include (${loaded.config.sources.include.join(', ')}) matches no file in ${o.project}.`, EXIT.toolError);
    }
  }

  if (o.command === 'rules') return printRules(o, loaded);

  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  let timedOut = false;
  const timer = o.timeoutSec
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, o.timeoutSec * 1000)
    : undefined;
  timer?.unref();
  const gate = { warningsAsErrors: o.warningsAsErrors, strictCoverage: o.strictCoverage };
  // --timings: wall time per phase on stderr, to see where a run spends its time.
  const marks: [string, number][] = [['start', performance.now()]];
  let runStats: AnalysisStats | undefined;
  const mark = (phase: string) => {
    if (o.timings && marks[marks.length - 1][0] !== phase) marks.push([phase, performance.now()]);
  };
  if (o.timings) {
    process.once('exit', () => {
      marks.push(['end', performance.now()]);
      const parts = marks.slice(0, -1).map(([n, t], i) => `${n} ${Math.round(marks[i + 1][1] - t)} ms`);
      process.stderr.write(`timings: ${parts.join(', ')}; total ${Math.round(marks[marks.length - 1][1] - marks[0][1])} ms\n`);
      if (runStats) {
        const s = runStats;
        process.stderr.write(
          `work: ${s.filesRead} file(s) read (${(s.bytesRead / 1048576).toFixed(1)} MB), ${s.filesUnchangedByStamp} not read (size and time unchanged), ${s.declarationsFromCache} from the declaration cache, ${s.filesParsed} parsed, ${s.resultsReused} result(s) reused, ${s.filesBound} bound\n`,
        );
        const ms = (n: number) => `${Math.round(n)} ms`;
        process.stderr.write(`parse phase: read ${ms(s.ms.read)}, hash ${ms(s.ms.hash)}, cache lookup ${ms(s.ms.cache)}, decode ${ms(s.ms.decode)}, parse ${ms(s.ms.parse)}\n`);
      }
    });
  }
  const onProgress = (p: { phase: string; done: number; total: number }) => {
    mark(p.phase);
    if (o.format === 'text' && process.stderr.isTTY) process.stderr.write(`\r${p.phase} ${p.done}/${p.total}   `);
  };

  try {
    if (o.command === 'symbols' && o.status) {
      const s = symbolPackageStatus(o.project);
      if (o.format === 'json') process.stdout.write(JSON.stringify({ schemaVersion: 1, command: 'symbols', status: s.status, reasons: s.reasons, directory: s.directory, generation: s.manifest?.generation, objectCount: s.manifest?.objectCount, createdAt: s.manifest?.createdAt }, null, 2) + '\n');
      else process.stdout.write(`Symbol packages: ${s.status}${s.manifest ? ` · ${s.manifest.objectCount} objects · generation ${s.manifest.generation} · created ${s.manifest.createdAt}` : ''}\n${s.reasons.map((r) => `  - ${r}`).join('\n')}\n`);
      return EXIT.ok;
    }

    mark('cache-load');
    let cache = o.noCache ? undefined : DeclarationCache.load(o.project, loaded.config.build.directory, loaded.config.sources.encoding);
    let only: string[] | undefined;
    if (o.files) {
      if (o.command !== 'check') return toolError(o, '--files is only supported by check.', EXIT.toolError);
      const discovered = discoverSources(o.project, loaded.config).files;
      const known = new Map(discovered.map((f) => [pathKey(f.absolutePath), f.absolutePath]));
      only = [];
      const unknown: string[] = [];
      for (const f of o.files) {
        const candidates = path.isAbsolute(f) ? [f] : [path.resolve(process.cwd(), f), path.resolve(o.project, f)];
        const hit = candidates.map((c) => known.get(pathKey(c))).find(Boolean);
        if (hit) only.push(hit);
        else unknown.push(f);
      }
      if (unknown.length) return toolError(o, `Not a source file of this project (check sources.include in calconfig.json): ${unknown.join(', ')}`, EXIT.toolError);
    }

    if (o.command === 'baseline') {
      const analysis = await analyzeProject({ root: o.project, loaded, signal: controller.signal, onProgress, declarationCache: cache, ignoreBaseline: true, retainSyntax: 'none' });
      mark('cache-save');
      cache?.save();
      mark('output');
      if (process.stderr.isTTY && o.format === 'text') process.stderr.write('\r');
      const rel = o.output ?? loaded.config.analysis.baseline ?? DEFAULT_BASELINE_FILE;
      const file = path.resolve(o.project, rel);
      const content = createBaseline(analysis.diagnostics);
      writeBaseline(file, content);
      const findings = content.entries.reduce((n, e) => n + e.count, 0);
      const active = loaded.config.analysis.baseline && path.resolve(o.project, loaded.config.analysis.baseline) === file;
      if (o.format === 'json') {
        process.stdout.write(JSON.stringify({ schemaVersion: 1, command: 'baseline', status: 'created', toolVersion: TOOL_VERSION, path: file, findings, entries: content.entries.length, active: !!active }, null, 2) + '\n');
      } else {
        process.stdout.write(`Baseline written: ${file} (${findings} finding(s) in ${content.entries.length} entr${content.entries.length === 1 ? 'y' : 'ies'}).\n`);
        if (!active) log(`calcheck: activate it in calconfig.json: "analysis": { "baseline": "${path.relative(o.project, file).replace(/\\/g, '/')}" }`);
      }
      return EXIT.ok;
    }

    if (o.command === 'check') {
      const analysis = await analyzeProject({ root: o.project, loaded, signal: controller.signal, onProgress, only, declarationCache: cache, ignoreBaseline: o.noBaseline, retainSyntax: 'none' });
      runStats = analysis.stats;
      mark('cache-save');
      cache?.save();
      mark('output');
      const { result, exitCode } = toBuildResult('check', analysis, gate, { packagesStatus: 'not-written' });
      if (process.stderr.isTTY && o.format === 'text') process.stderr.write('\r');
      if (o.format === 'json') process.stdout.write(JSON.stringify(filteredJson(result, o), null, 2) + '\n');
      else printText(result, o);
      return exitCode;
    }

    if (o.command === 'rebuild') {
      for (const dir of [loaded.config.packages.directory, loaded.config.build.directory]) {
        const kept = removeToolOwnedDirectory(o.project, dir);
        if (kept.length) log(`calcheck: kept ${kept.length} file(s) in ${dir} that were not created by C/AL Workbench: ${kept.join(', ')}`);
      }
      // start from an empty cache in the fresh build directory, so that it is written again (0.3.4)
      if (cache) cache = DeclarationCache.load(o.project, loaded.config.build.directory, loaded.config.sources.encoding);
    }
    const { analysis, written } = await createSymbolPackages(o.project, { loaded, signal: controller.signal, onProgress, declarationCache: cache, ignoreBaseline: o.noBaseline, retainSyntax: 'none' });
    mark('cache-save');
    cache?.save();
    mark('output');
    if (process.stderr.isTTY && o.format === 'text') process.stderr.write('\r');
    const command = o.command === 'symbols' ? 'symbols' : 'build';
    const { result, exitCode } = toBuildResult(command, analysis, gate, {
      packagesStatus: written.manifest.status === 'complete' ? 'complete' : 'partial',
      packagesDirectory: path.relative(o.project, written.directory) || '.',
    });
    if (command === 'build') result.artifacts.reportPath = path.relative(o.project, writeBuildReport(o.project, loaded, result));
    if (o.format === 'json') process.stdout.write(JSON.stringify(filteredJson(result, o), null, 2) + '\n');
    else printText(result, o);
    return exitCode;
  } catch (e) {
    if (e instanceof AnalysisCancelledError || controller.signal.aborted) {
      const reason = timedOut ? 'timeout' : 'interrupted';
      if (o.format === 'json') process.stdout.write(JSON.stringify({ schemaVersion: 1, command: o.command, status: 'cancelled', reason, toolVersion: TOOL_VERSION }, null, 2) + '\n');
      else log(timedOut ? `calcheck: timeout after ${o.timeoutSec} s — cancelled; previous packages remain in effect.` : 'calcheck: cancelled.');
      return EXIT.cancelled;
    }
    if (e instanceof PackagePolicyError) return toolError(o, e.message, EXIT.policy);
    if (e instanceof PackageLockedError) return toolError(o, e.message, EXIT.toolError);
    return toolError(o, `Internal error: ${(e as Error).stack ?? String(e)}`, EXIT.toolError);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Exported for tests; the list of core rules is used by docs generation later.
export { run, CORE_RULES };

/** Commands that read the whole project and can run out of heap on very large exports. */
const HEAVY_COMMANDS = new Set(['check', 'build', 'watch', 'baseline', 'rebuild']);
const heapLimitMb = () => Math.round(getHeapStatistics().heap_size_limit / 1048576);
/** The old-space limit as set (--max-old-space-size in the arguments or NODE_OPTIONS), else V8's limit. */
function configuredHeapMb(): number {
  // NODE_OPTIONS first: flags on the command line win
  const flags = [...(process.env.NODE_OPTIONS ?? '').split(/\s+/), ...process.execArgv];
  let set: number | undefined;
  for (const f of flags) {
    const m = /^--max[-_]old[-_]space[-_]size=(\d+)$/.exec(f);
    if (m) set = Number(m[1]);
  }
  return set ?? heapLimitMb();
}

/**
 * Runs the command in a child process and turns a V8 heap abort (exit 134, no output) into a
 * readable message and exit code 5 (0.3.10, B3). Since 0.3.11 the V8 trace is not passed on, the
 * message names the limit as set, and JSON output gets a status object. CALCHECK_SUPERVISED=0 runs
 * in-process.
 */
function supervise(args: string[]): void {
  const child = spawn(process.execPath, [...process.execArgv, __filename, ...args], { stdio: ['inherit', 'inherit', 'pipe'], env: { ...process.env, CALCHECK_SUPERVISED: '0' } });
  const forward = (sig: NodeJS.Signals) => () => child.kill(sig);
  process.on('SIGINT', forward('SIGINT'));
  process.on('SIGTERM', forward('SIGTERM'));
  // stderr passes through line by line; from the first line of a V8 fatal-error report on it is held back
  let pending = '';
  let held: string[] | undefined;
  const v8Start = /^(<--- Last few GCs --->|FATAL ERROR:|#\s*Fatal (javascript|process) OOM)/;
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (chunk: string) => {
    pending += chunk;
    let i: number;
    while ((i = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, i + 1);
      pending = pending.slice(i + 1);
      if (!held && v8Start.test(line.trim())) held = [];
      if (held) held.push(line);
      else process.stderr.write(line);
    }
  });
  child.on('exit', (code, signal) => {
    const aborted = signal === 'SIGABRT' || code === 134 || code === 3221226505;
    if (pending && !held) process.stderr.write(pending);
    if (aborted && held) {
      const limit = configuredHeapMb();
      process.stderr.write(
        `calcheck: out of memory: the JavaScript heap limit (${limit} MB) was reached. Raise it, e.g. ` +
          `NODE_OPTIONS=--max-old-space-size=${Math.max(2048, limit * 2)}, or check fewer files ('calcheck doctor' gives a rough estimate of the need).\n`,
      );
      if (args.includes('--format') && args[args.indexOf('--format') + 1] === 'json') {
        process.stdout.write(JSON.stringify({ schemaVersion: 1, command: args[0], status: 'out-of-memory', heapLimitMb: limit, toolVersion: TOOL_VERSION }, null, 2) + '\n');
      }
      process.exitCode = EXIT.outOfMemory;
      return;
    }
    if (held) process.stderr.write(held.join('') + pending);
    process.exitCode = code ?? (signal ? 128 + 2 : EXIT.toolError);
  });
  child.on('error', (e) => {
    process.stderr.write(`calcheck: could not start the analysis process: ${e.message}\n`);
    process.exitCode = EXIT.toolError;
  });
}

if (require.main === module && process.env.CALCHECK_SUPERVISED !== '0' && HEAVY_COMMANDS.has(process.argv[2] ?? '')) {
  supervise(process.argv.slice(2));
} else if (require.main === module) {
  run(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      process.stderr.write(`calcheck: fatal: ${(e as Error).stack ?? String(e)}\n`);
      process.exitCode = EXIT.toolError;
    },
  );
}
