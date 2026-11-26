import { existsSync, readFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { findProfile } from '../platform-model/profiles';
import type { ConfigEncoding } from '../source-model/encoding';
import type { BuildResult } from './build';
import { symbolPackageStatus } from './build';
import { CONFIG_FILE, loadConfig } from './config';
import { discoverSources } from './discover';

/**
 * Data behind the project overview (UX-010). Everything is read from disk without analysing code,
 * so the overview opens quickly and also works in untrusted workspaces.
 */
export interface ProjectOverview {
  root: string;
  configured: boolean;
  configProblems: { file: string; path: string; message: string }[];
  profile: { id: string | null; displayName?: string; confirmed: boolean };
  encoding: ConfigEncoding;
  sources: { include: string[]; exclude: string[]; files: number; truncated: boolean };
  packages: { status: string; reasons: string[]; objectCount?: number; generation?: string; createdAt?: string; directory: string };
  analysis: { preset: string; enabled: boolean; analyzers: string[]; ruleset: string | null };
  /** Last `build` (from the build report); `check` runs are not persisted. */
  lastBuild?: {
    reportPath: string;
    writtenAt: string;
    status: BuildResult['status'];
    targetProfile: string;
    errors: number;
    warnings: number;
    coverage: BuildResult['coverage'];
    /** The report was written for another profile than the configured one. */
    outdated: boolean;
  };
  /** Reasons why analysis results are limited; empty when nothing restricts them. */
  limitations: { id: 'untrusted' | 'no-config' | 'config-invalid' | 'profile-unconfirmed' | 'ruleset-invalid' | 'packages-not-current' | 'coverage-partial' | 'no-sources'; message: string }[];
}

export function projectOverview(root: string, opts: { trusted?: boolean } = {}): ProjectOverview {
  const loaded = loadConfig(root);
  const cfg = loaded.config;
  const configProblems = [
    ...loaded.problems.map((p) => ({ file: CONFIG_FILE, path: p.path, message: p.message })),
    ...(loaded.ruleset?.problems ?? []).map((p) => ({ file: loaded.ruleset!.relativePath, path: '', message: p.message })),
  ];
  const discovered = discoverSources(root, cfg);
  const profile = cfg.target.version ? findProfile(cfg.target.version) : undefined;

  let packages: ProjectOverview['packages'] = { status: 'unknown', reasons: [], directory: path.join(root, cfg.packages.directory) };
  if (!loaded.problems.length) {
    const s = symbolPackageStatus(root);
    packages = { status: s.status, reasons: s.reasons, objectCount: s.manifest?.objectCount, generation: s.manifest?.generation, createdAt: s.manifest?.createdAt, directory: s.directory };
  }

  let lastBuild: ProjectOverview['lastBuild'];
  const reportPath = path.join(root, cfg.build.directory, 'report.json');
  if (existsSync(reportPath)) {
    try {
      const r = JSON.parse(readFileSync(reportPath, 'utf8')) as BuildResult;
      lastBuild = {
        reportPath,
        writtenAt: statSync(reportPath).mtime.toISOString(),
        status: r.status,
        targetProfile: r.targetProfile,
        errors: r.summary?.errors ?? 0,
        warnings: r.summary?.warnings ?? 0,
        coverage: r.coverage,
        outdated: r.targetProfile !== (cfg.target.version ?? 'unconfirmed'),
      };
    } catch {
      lastBuild = undefined; // unreadable report: treated as absent, never as a passed build
    }
  }

  const limitations: ProjectOverview['limitations'] = [];
  if (opts.trusted === false) limitations.push({ id: 'untrusted', message: 'Untrusted workspace: analysis only; setup, packages and builds are disabled.' });
  if (!loaded.configPath) limitations.push({ id: 'no-config', message: `No ${CONFIG_FILE}: exploration mode. Set up the project to confirm the NAV version.` });
  else if (loaded.problems.length) limitations.push({ id: 'config-invalid', message: `${CONFIG_FILE} has ${loaded.problems.length} problem(s); defaults are used until they are fixed.` });
  if (loaded.configPath && !loaded.problems.length && !loaded.profileConfirmed) limitations.push({ id: 'profile-unconfirmed', message: 'Target profile not set: version checks are off and a build is not complete.' });
  if (loaded.ruleset?.problems.length) limitations.push({ id: 'ruleset-invalid', message: `${loaded.ruleset.relativePath} is invalid; rule settings are not applied.` });
  if (!discovered.files.length) limitations.push({ id: 'no-sources', message: `No source files match ${cfg.sources.include.join(', ')}.` });
  if (packages.status !== 'complete' && packages.status !== 'unknown') limitations.push({ id: 'packages-not-current', message: `Symbol packages: ${packages.status}. ${packages.reasons[0] ?? ''}`.trim() });
  if (lastBuild?.coverage?.status === 'partial') limitations.push({ id: 'coverage-partial', message: 'Last build has partial coverage: some code could not be checked completely.' });

  return {
    root,
    configured: !!loaded.configPath,
    configProblems,
    profile: { id: cfg.target.version, displayName: profile?.displayName, confirmed: loaded.profileConfirmed },
    encoding: cfg.sources.encoding,
    sources: { include: cfg.sources.include, exclude: cfg.sources.exclude, files: discovered.files.length, truncated: discovered.truncated },
    packages,
    analysis: { preset: cfg.analysis.preset, enabled: cfg.analysis.enabled, analyzers: cfg.analysis.analyzers, ruleset: cfg.analysis.ruleset },
    lastBuild,
    limitations,
  };
}
