import { describe, expect, it } from 'vitest';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { createSymbolPackages, loadConfig, projectOverview, toBuildResult, writeBuildReport } from '@cal-workbench/core';
import { copyFixture, S03 } from '../../../test-support/fixtures';

const ids = (root: string, trusted = true) => projectOverview(root, { trusted }).limitations.map((l) => l.id);

async function build(root: string) {
  const loaded = loadConfig(root);
  const { analysis, written } = await createSymbolPackages(root, { loaded });
  const { result } = toBuildResult('build', analysis, {}, { packagesStatus: written.manifest.status === 'complete' ? 'complete' : 'partial' });
  writeBuildReport(root, loaded, result);
}

describe('S09 project overview data (UX-010)', () => {
  it('a fresh export folder is clearly in exploration mode', () => {
    const root = copyFixture(S03);
    rmSync(path.join(root, 'calconfig.json'));
    const ov = projectOverview(root, { trusted: true });
    expect(ov.configured).toBe(false);
    expect(ov.profile.confirmed).toBe(false);
    expect(ids(root)).toContain('no-config');
  });

  it('shows profile, encoding, roots, package status, analyzers, last build and coverage', async () => {
    const root = copyFixture(S03);
    const before = projectOverview(root, { trusted: true });
    expect(before).toMatchObject({ configured: true, encoding: 'cp850', profile: { id: 'NAV2018', confirmed: true, displayName: expect.stringContaining('2018') }, sources: { include: ['Objects/**/*.txt'], files: 9 }, packages: { status: 'missing' } });
    expect(before.lastBuild).toBeUndefined();
    expect(ids(root)).toEqual(['packages-not-current']);

    await build(root);
    const after = projectOverview(root, { trusted: true });
    expect(after.packages).toMatchObject({ status: 'complete', objectCount: 9 });
    expect(after.lastBuild).toMatchObject({ status: 'passed', targetProfile: 'NAV2018', errors: 0, outdated: false, coverage: { objectsIndexed: 9 } });
    expect(after.analysis.preset).toBeTruthy();
    // S03 contains constructs outside the supported scope (XMLport/MenuSuite/Query details): shown, not hidden
    expect(after.lastBuild!.coverage.unsupportedConstructs).toBeGreaterThan(0);
    expect(after.limitations.map((l) => l.id)).toEqual(['coverage-partial']);
  });

  it('names the actual cause: invalid configuration, changed profile, untrusted workspace', async () => {
    const root = copyFixture(S03);
    await build(root);
    expect(ids(root, false)).toEqual(['untrusted', 'coverage-partial']);

    const cfg = path.join(root, 'calconfig.json');
    writeFileSync(cfg, readFileSync(cfg, 'utf8').replace('NAV2018', 'NAV2017'));
    const changed = projectOverview(root, { trusted: true });
    expect(changed.lastBuild?.outdated).toBe(true);
    expect(changed.limitations.find((l) => l.id === 'packages-not-current')?.message).toContain('Profile changed from NAV2018 to NAV2017');

    writeFileSync(cfg, '{ "schemaVersion": 1, "target": { "version": "NAV2018" }, "sorces": {} }');
    const bad = projectOverview(root, { trusted: true });
    expect(bad.limitations.map((l) => l.id)).toContain('config-invalid');
    expect(bad.configProblems).toEqual([expect.objectContaining({ file: 'calconfig.json', path: 'sorces' })]);
  });
});
