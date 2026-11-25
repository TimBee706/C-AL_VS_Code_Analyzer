#!/usr/bin/env node
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import {
  AnalysisCancelledError,
  analyzeProject,
  BuildResult,
  CORE_RULES,
  createSymbolPackages,
  EXIT,
  LineMap,
  loadConfig,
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
}

const IMPLEMENTED = ['check', 'symbols', 'build', 'rebuild', 'rules'];
const PLANNED = ['init', 'doctor', 'watch'];

const HELP = `calcheck ${TOOL_VERSION} — database-free static analysis for C/AL text exports

Usage: calcheck <command> [options]

Commands:
  check            Analyse the project from disk; does not write symbol packages.
  symbols          Create/update symbol packages (.calpackages/). --status shows package state.
  build            Create symbol packages and write the build report (.calbuild/report.json).
  rebuild          Delete only tool-owned package/build output, then build.
  rules [<id>]     List all rules with their effective action for this project (or one rule).
  (planned)        init, doctor, watch — not available in this preview (see docs/specs).

Options:
  --project <dir>        Project root containing calconfig.json (default: current directory).
  --format text|json     Output format. JSON goes to stdout only; logs go to stderr.
  --warnings-as-errors   Fail the gate on warnings (does not change rule severities).
  --strict-coverage      Fail the gate when coverage is partial.
  --show-info            Also print info-level diagnostics in text output.
  --status               With 'symbols': report package status without writing.
  --version, -v          Print the tool version.
  --help, -h             Show this help.

Exit codes: 0 success · 1 source/analysis gate failed · 2 configuration/I/O/tool error ·
            3 blocked policy action · 4 cancelled.

This tool performs local static analysis only. It does not compile NAV objects and does not
replace verification by the Microsoft C/SIDE compiler.`;

function parseArgs(argv: string[]): Options | { error: string } | 'help' | 'version' {
  const o: Options = { project: process.cwd(), format: 'text', status: false, showInfo: false, rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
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
      case '--show-info':
        o.showInfo = true;
        break;
      default:
        if (a.startsWith('-')) return { error: `Unknown option '${a}'.` };
        if (!o.command) o.command = a;
        else o.rest.push(a);
    }
  }
  return o;
}

const log = (msg: string) => process.stderr.write(`${msg}\n`);

function printText(result: BuildResult, showInfo: boolean): void {
  const out: string[] = [];
  for (const d of result.diagnostics) {
    if (d.severity === 'hidden') continue;
    if (d.severity === 'info' && !showInfo) continue;
    out.push(`${d.file}(${d.range.start.line + 1},${d.range.start.character + 1}): ${d.severity} ${d.id}: ${d.message}`);
  }
  for (const p of result.configProblems) out.push(`calconfig.json: error ${p.path || '(root)'}: ${p.message}`);
  const c = result.coverage;
  out.push('');
  out.push(
    `${result.status === 'passed' ? 'PASSED' : 'FAILED'} (local static analysis) — ${result.summary.errors} error(s), ${result.summary.warnings} warning(s), ${result.summary.infos} info(s)`,
  );
  out.push(
    `Profile: ${result.targetProfile}${c.profileConfirmed ? '' : ' (not confirmed: exploration mode)'} · Files: ${c.filesDiscovered} discovered, ${c.filesParsed} parsed · Objects: ${c.objectsIndexed}`,
  );
  out.push(
    `Coverage: ${c.status} · extraction gaps ${c.extractionGaps} · unsupported constructs ${c.unsupportedConstructs} · missing external metadata ${c.missingExternalMetadata} · unresolved names ${c.unresolvedNames} · unresolved static references ${c.unresolvedStaticReferences}`,
  );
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
  if (PLANNED.includes(o.command)) return toolError(o, `'${o.command}' is planned but not available in this preview.`, EXIT.toolError);
  if (!IMPLEMENTED.includes(o.command)) return toolError(o, `Unknown command '${o.command}'. See --help.`, EXIT.toolError);
  if (!existsSync(o.project)) return toolError(o, `Project directory not found: ${o.project}`, EXIT.toolError);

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
  if (!loaded.configPath) log('calcheck: no calconfig.json found — exploration mode with default settings; profile not confirmed.');

  if (o.command === 'rules') return printRules(o, loaded);

  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  const gate = { warningsAsErrors: o.warningsAsErrors, strictCoverage: o.strictCoverage };
  const onProgress = (p: { phase: string; done: number; total: number }) => {
    if (o.format === 'text' && process.stderr.isTTY) process.stderr.write(`\r${p.phase} ${p.done}/${p.total}   `);
  };

  try {
    if (o.command === 'symbols' && o.status) {
      const s = symbolPackageStatus(o.project);
      if (o.format === 'json') process.stdout.write(JSON.stringify({ schemaVersion: 1, command: 'symbols', status: s.status, reasons: s.reasons, directory: s.directory, generation: s.manifest?.generation, objectCount: s.manifest?.objectCount, createdAt: s.manifest?.createdAt }, null, 2) + '\n');
      else process.stdout.write(`Symbol packages: ${s.status}${s.manifest ? ` · ${s.manifest.objectCount} objects · generation ${s.manifest.generation} · created ${s.manifest.createdAt}` : ''}\n${s.reasons.map((r) => `  - ${r}`).join('\n')}\n`);
      return EXIT.ok;
    }

    if (o.command === 'check') {
      const analysis = await analyzeProject({ root: o.project, loaded, signal: controller.signal, onProgress });
      const { result, exitCode } = toBuildResult('check', analysis, gate, { packagesStatus: 'not-written' });
      if (process.stderr.isTTY && o.format === 'text') process.stderr.write('\r');
      if (o.format === 'json') process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      else printText(result, o.showInfo);
      return exitCode;
    }

    if (o.command === 'rebuild') {
      removeToolOwnedDirectory(o.project, loaded.config.packages.directory);
      removeToolOwnedDirectory(o.project, loaded.config.build.directory);
    }
    const { analysis, written } = await createSymbolPackages(o.project, { loaded, signal: controller.signal, onProgress });
    if (process.stderr.isTTY && o.format === 'text') process.stderr.write('\r');
    const command = o.command === 'symbols' ? 'symbols' : 'build';
    const { result, exitCode } = toBuildResult(command, analysis, gate, {
      packagesStatus: written.manifest.status === 'complete' ? 'complete' : 'partial',
      packagesDirectory: path.relative(o.project, written.directory) || '.',
    });
    if (command === 'build') result.artifacts.reportPath = path.relative(o.project, writeBuildReport(o.project, loaded, result));
    if (o.format === 'json') process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    else printText(result, o.showInfo);
    return exitCode;
  } catch (e) {
    if (e instanceof AnalysisCancelledError || controller.signal.aborted) {
      if (o.format === 'json') process.stdout.write(JSON.stringify({ schemaVersion: 1, command: o.command, status: 'cancelled', toolVersion: TOOL_VERSION }, null, 2) + '\n');
      else log('calcheck: cancelled.');
      return EXIT.cancelled;
    }
    if (e instanceof PackagePolicyError) return toolError(o, e.message, EXIT.policy);
    if (e instanceof PackageLockedError) return toolError(o, e.message, EXIT.toolError);
    return toolError(o, `Internal error: ${(e as Error).stack ?? String(e)}`, EXIT.toolError);
  }
}

// Exported for tests; the list of core rules is used by docs generation later.
export { run, CORE_RULES };

if (require.main === module) {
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
