import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { copyFixture, editCp850, REPO, S01, S03 } from '../../../test-support/fixtures';

const CLI = path.join(REPO, 'packages/cli/dist/main.js');

function calcheck(args: string[], cwd = REPO) {
  // --no-cache: these tests run against the repository fixtures, which must stay untouched
  const r = spawnSync(process.execPath, [CLI, ...args, '--no-cache'], { cwd, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe('calcheck CLI (CLI-001..CLI-011)', () => {
  it('is built (run `npm run build` first)', () => {
    expect(existsSync(CLI)).toBe(true);
  });

  it('check on a clean project: exit 0, single JSON document on stdout', () => {
    const r = calcheck(['check', '--project', S01, '--format', 'json']);
    expect(r.code).toBe(0);
    const result = JSON.parse(r.stdout);
    expect(result).toMatchObject({ schemaVersion: 1, command: 'check', status: 'passed', verification: 'local-static-analysis', targetProfile: 'NAV2018' });
    expect(result.snapshotId).toMatch(/^[0-9a-f]{32}$/);
    expect(result.artifacts.packagesStatus).toBe('not-written');
    expect(existsSync(path.join(S01, '.calpackages'))).toBe(false); // check never writes packages
  });

  it('invalid field: exit 1 with diagnostic id, file and zero-based range in JSON; one-based in text', () => {
    const root = copyFixture();
    editCp850(path.join(root, 'Codeunits/COD50000.TXT'), 'EXIT(Customer.Name)', 'EXIT(Customer.Nmae)');
    const json = calcheck(['check', '--project', root, '--format', 'json']);
    expect(json.code).toBe(1);
    const d = JSON.parse(json.stdout).diagnostics.find((x: { severity: string }) => x.severity === 'error');
    expect(d).toMatchObject({ id: 'CAL0101', file: 'Codeunits/COD50000.TXT', range: { start: { line: 36, character: 20 }, end: { line: 36, character: 24 } } });
    const text = calcheck(['check', '--project', root]);
    expect(text.code).toBe(1);
    expect(text.stdout).toContain('Codeunits/COD50000.TXT(37,21): error CAL0101:');
  });

  it('--strict-coverage turns partial coverage into a failed gate (CLI-006)', () => {
    // S05 binds everything in the small S01 slice; the object-type fixture still has analysis boundaries
    expect(calcheck(['check', '--project', S01, '--format', 'json', '--strict-coverage']).code).toBe(0);
    const r = calcheck(['check', '--project', S03, '--format', 'json', '--strict-coverage']);
    expect(r.code).toBe(1);
    expect(JSON.parse(r.stdout).coverage.status).toBe('partial');
  });

  it('build writes packages and report; rebuild only removes tool-owned output', () => {
    const root = copyFixture();
    const b = calcheck(['build', '--project', root, '--format', 'json']);
    expect(b.code).toBe(0);
    const res = JSON.parse(b.stdout);
    expect(res.artifacts).toMatchObject({ packagesStatus: 'complete', reportPath: path.join('.calbuild', 'report.json') });
    expect(existsSync(path.join(root, '.calpackages/manifest.json'))).toBe(true);
    expect(existsSync(path.join(root, '.calbuild/report.json'))).toBe(true);
    const status = JSON.parse(calcheck(['symbols', '--status', '--project', root, '--format', 'json']).stdout);
    expect(status.status).toBe('complete');
    expect(calcheck(['rebuild', '--project', root]).code).toBe(0);
  });

  it('configuration errors are tool errors (exit 2), not source errors', () => {
    const root = copyFixture();
    writeFileSync(path.join(root, 'calconfig.json'), JSON.stringify({ schemaVersion: 1, target: { version: 'NAV2099' } }));
    const r = calcheck(['check', '--project', root, '--format', 'json']);
    expect(r.code).toBe(2);
    const out = JSON.parse(r.stdout);
    expect(out).toMatchObject({ status: 'tool-error' });
    expect(out.configProblems[0]).toMatchObject({ id: 'CAL0007', path: 'target.version' });
    const text = calcheck(['check', '--project', root]);
    expect(text.stderr).toMatch(/calconfig\.json\(1,\d+\): error CAL0007: Unknown target version "NAV2099"/);
  });

  it('refusing to touch a foreign output directory is a policy error (exit 3)', () => {
    const root = copyFixture();
    const { mkdirSync } = require('node:fs') as typeof import('node:fs');
    mkdirSync(path.join(root, '.calpackages'));
    writeFileSync(path.join(root, '.calpackages', 'mine.txt'), 'x');
    expect(calcheck(['symbols', '--project', root]).code).toBe(3);
  });

  it('unknown commands fail as tool errors; --version prints the version', () => {
    const r = calcheck(['frobnicate', '--project', S01]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Unknown command 'frobnicate'");
    expect(calcheck(['--version']).stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
