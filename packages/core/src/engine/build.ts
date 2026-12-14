import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import type { CalDiagnostic } from '../analyzers/diagnostics';
import { TOOL_VERSION } from '../version';
import { analyzeProject, AnalyzeOptions, Coverage, ProjectAnalysis } from './analyze';
import { loadConfig, LoadedConfig } from './config';
import { discoverSources } from './discover';
import { sha256 } from '../source-model/source-file';
import {
  evaluatePackageStatus,
  MARKER_FILE,
  packageDirectory,
  PackagePolicyError,
  PackageStatusReport,
  readManifest,
  writePackages,
  WritePackagesResult,
} from '../symbols/packages';

/** Build contract (§7.4). */
export interface BuildResult {
  schemaVersion: 1;
  command: 'check' | 'symbols' | 'build';
  status: 'passed' | 'failed' | 'cancelled' | 'tool-error';
  verification: 'local-static-analysis';
  snapshotId: string;
  toolVersion: string;
  targetProfile: string;
  summary: { errors: number; warnings: number; infos: number };
  diagnostics: CalDiagnostic[];
  coverage: Coverage;
  artifacts: { packagesStatus: 'complete' | 'partial' | 'stale' | 'not-written'; packagesDirectory?: string; reportPath?: string };
  configProblems: { path: string; message: string }[];
  /** Why the gate failed (errors, warnings with --warnings-as-errors, partial coverage with --strict-coverage). */
  gateReasons?: string[];
}

/** One-based text line for a diagnostic, shared by the CLI and the VS Code task (problem matcher `$calcheck`). */
export function formatTextDiagnostic(d: CalDiagnostic): string {
  return `${d.file}(${d.range.start.line + 1},${d.range.start.character + 1}): ${d.severity} ${d.id}: ${d.message}`;
}

/** Exit codes (CLI-005). */
export const EXIT = { ok: 0, gate: 1, toolError: 2, policy: 3, cancelled: 4, outOfMemory: 5 } as const;

export interface GateOptions {
  warningsAsErrors?: boolean;
  strictCoverage?: boolean;
}

export function evaluateGate(analysis: ProjectAnalysis, gate: GateOptions): { passed: boolean; summary: BuildResult['summary']; reasons: string[] } {
  const errors = analysis.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = analysis.diagnostics.filter((d) => d.severity === 'warning').length;
  const infos = analysis.diagnostics.filter((d) => d.severity === 'info').length;
  const warningsAsErrors = gate.warningsAsErrors ?? analysis.loaded.config.build.warningsAsErrors;
  const strictCoverage = gate.strictCoverage ?? analysis.loaded.config.build.strictCoverage;
  const reasons: string[] = [];
  if (errors > 0) reasons.push(`${errors} error(s)`);
  // ANA-011: gate only, severities unchanged
  if (warningsAsErrors && warnings > 0) reasons.push(`${warnings} warning(s) with warnings-as-errors`);
  // CLI-006
  if (strictCoverage && analysis.coverage.status === 'partial') reasons.push('coverage is partial with strict-coverage');
  return { passed: reasons.length === 0, summary: { errors, warnings, infos }, reasons };
}

export function toBuildResult(
  command: BuildResult['command'],
  analysis: ProjectAnalysis,
  gate: GateOptions,
  artifacts: BuildResult['artifacts'],
): { result: BuildResult; exitCode: number } {
  const { passed, summary, reasons } = evaluateGate(analysis, gate);
  const result: BuildResult = {
    schemaVersion: 1,
    command,
    status: passed ? 'passed' : 'failed',
    verification: 'local-static-analysis',
    snapshotId: analysis.snapshotId,
    toolVersion: TOOL_VERSION,
    targetProfile: analysis.targetProfile,
    summary,
    diagnostics: analysis.diagnostics,
    coverage: analysis.coverage,
    artifacts,
    configProblems: analysis.loaded.problems,
  };
  if (!passed) result.gateReasons = reasons;
  return { result, exitCode: passed ? EXIT.ok : EXIT.gate };
}

export function packageInputFrom(analysis: ProjectAnalysis) {
  const objects = analysis.index.all();
  return {
    root: analysis.root,
    directory: analysis.loaded.config.packages.directory,
    targetProfile: analysis.targetProfile,
    configHash: analysis.loaded.hash,
    objects,
    sources: analysis.files.map((f) => ({
      path: f.file.relativePath,
      sha256: f.file.hash,
      bytes: f.file.byteLength,
      objects: f.objects.map((o) => o.key),
      extractionGap: f.extractionGap,
    })),
    coverage: analysis.coverage as unknown as Record<string, unknown>,
    status: (analysis.coverage.extractionGaps > 0 ? 'partial' : 'complete') as 'partial' | 'complete',
  };
}

/** Analyse from disk and publish symbol packages (PKG-001..PKG-006). Never uses editor overlays. */
export async function createSymbolPackages(
  root: string,
  opts: Omit<AnalyzeOptions, 'root' | 'overlays'> = {},
): Promise<{ analysis: ProjectAnalysis; written: WritePackagesResult }> {
  const analysis = await analyzeProject({ ...opts, root });
  if (opts.signal?.aborted) throw new Error('cancelled');
  const written = writePackages({ ...packageInputFrom(analysis), signal: opts.signal });
  return { analysis, written };
}

/** Write the build report to the build directory (atomic rename). */
export function writeBuildReport(root: string, loaded: LoadedConfig, result: BuildResult): string {
  const dir = path.resolve(root, loaded.config.build.directory);
  const rel = path.relative(path.resolve(root), dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Build directory must be inside the project.');
  if (existsSync(dir)) {
    if (lstatSync(dir).isSymbolicLink()) throw new Error('Build directory is a symbolic link; refusing to write.');
    const entries = readdirSync(dir);
    if (entries.length > 0 && !entries.includes(MARKER_FILE)) throw new Error(`Directory '${loaded.config.build.directory}' was not created by C/AL Workbench; refusing to write into it.`);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, MARKER_FILE), JSON.stringify({ tool: 'cal-workbench', purpose: 'generated build reports; safe to delete' }, null, 2) + '\n');
  const target = path.join(dir, 'report.json');
  const tmp = `${target}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(result, null, 2) + '\n');
  renameSync(tmp, target);
  return target;
}

/** Status of persisted packages relative to the current disk state (PKG-001 status, PKG-008). */
export function symbolPackageStatus(root: string): PackageStatusReport & { directory: string } {
  const loaded = loadConfig(root);
  const directory = packageDirectory(root, loaded.config.packages.directory);
  const manifest = readManifest(directory);
  const { files } = discoverSources(root, loaded.config);
  const sources = files.map((f) => ({ path: f.relativePath, sha256: sha256(readFileSync(f.absolutePath)) }));
  const report = evaluatePackageStatus(manifest, {
    targetProfile: loaded.config.target.version ?? 'unconfirmed',
    configHash: loaded.hash,
    sources,
  });
  return { ...report, directory };
}

/**
 * Delete a generated output directory, but only when it is inside the project, not a symlink
 * and carries the tool marker (CLI-003 rebuild, §9.2).
 */
/** Deletes the tool-owned output in `relative`; returns the names of foreign entries that were kept. */
export function removeToolOwnedDirectory(root: string, relative: string): string[] {
  const dir = path.resolve(root, relative);
  const rel = path.relative(path.resolve(root), dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new PackagePolicyError(`Refusing to delete '${relative}': outside the project.`);
  if (!existsSync(dir)) return [];
  if (lstatSync(dir).isSymbolicLink()) throw new PackagePolicyError(`Refusing to delete '${relative}': it is a symbolic link.`);
  const entries = readdirSync(dir);
  if (entries.length > 0 && !entries.includes(MARKER_FILE)) throw new PackagePolicyError(`Refusing to delete '${relative}': not created by C/AL Workbench.`);
  // Only what the tool itself writes is deleted; anything else in the folder is kept (K3).
  const foreign = entries.filter((e) => !TOOL_ENTRY.test(e));
  // the marker stays while foreign files remain, so the folder is still recognised as tool-owned
  for (const e of entries) if (TOOL_ENTRY.test(e) && (e !== MARKER_FILE || foreign.length === 0)) rmSync(path.join(dir, e), { recursive: true, force: true });
  if (foreign.length === 0) rmSync(dir, { recursive: true, force: true });
  return foreign;
}

/** Entries written by C/AL Workbench in `.calpackages/` and `.calbuild/`. */
const TOOL_ENTRY = /^(?:\.cal-workbench|\.lock|\.staging-.*|\.manifest-.*\.tmp|manifest\.json|generations|report\.json(?:\.\d+\.tmp)?|cache)$/;
