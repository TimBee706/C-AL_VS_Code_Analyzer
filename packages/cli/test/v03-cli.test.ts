import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { copyFixture, REPO, S03 } from '../../../test-support/fixtures';

const CLI = path.join(REPO, 'packages/cli/dist/main.js');

function calcheck(args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

function setConfig(root: string, patch: (c: Record<string, any>) => void): void {
  const file = path.join(root, 'calconfig.json');
  const c = JSON.parse(readFileSync(file, 'utf8'));
  patch(c);
  writeFileSync(file, JSON.stringify(c, null, 2));
}

/** 0.3: configurations that used to let a gate pass silently (K1–K5). */
describe('calcheck 0.3: no silent green gate', () => {
  it('K1: sources.include that matches no file is a configuration error (exit 2)', () => {
    const root = copyFixture(S03);
    setConfig(root, (c) => (c.sources.include = ['nothing/**/*.txt']));
    const r = calcheck(['check', '--project', root, '--format', 'json']);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.stdout).error).toMatch(/matches no file/);
  });

  it('K2: a missing analysis.baseline file is a configuration error (exit 2), --no-baseline bypasses it', () => {
    const root = copyFixture(S03);
    setConfig(root, (c) => (c.analysis.baseline = 'missing.baseline.json'));
    const r = calcheck(['check', '--project', root]);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/analysis.baseline file not found: missing.baseline.json/);
    expect(calcheck(['check', '--project', root, '--no-baseline', '--no-cache']).code).not.toBe(2);
    // `calcheck baseline` creates it
    expect(calcheck(['baseline', '--project', root]).code).toBe(0);
    expect(existsSync(path.join(root, 'missing.baseline.json'))).toBe(true);
  });

  it('K3: rebuild deletes only tool-owned output and keeps foreign files', () => {
    const root = copyFixture(S03);
    expect(calcheck(['build', '--project', root, '--no-cache']).code).toBeLessThan(2);
    writeFileSync(path.join(root, '.calbuild', 'notes.txt'), 'mine');
    writeFileSync(path.join(root, '.calpackages', 'keep.me'), 'mine');
    const r = calcheck(['rebuild', '--project', root]);
    expect(r.code).toBeLessThan(2);
    expect(readFileSync(path.join(root, '.calbuild', 'notes.txt'), 'utf8')).toBe('mine');
    expect(readFileSync(path.join(root, '.calpackages', 'keep.me'), 'utf8')).toBe('mine');
    expect(r.stderr).toMatch(/kept 1 file\(s\) in \.calbuild.*notes\.txt/);
    expect(existsSync(path.join(root, '.calpackages', 'manifest.json'))).toBe(true);
  });

  it('K4: a gate failed by --warnings-as-errors or --strict-coverage says why', () => {
    const root = copyFixture(S03);
    setConfig(root, (c) => (c.target.version = 'NAV2009')); // Page objects → CAL0011 warnings
    const r = calcheck(['check', '--project', root, '--warnings-as-errors', '--strict-coverage', '--severity', 'error', '--no-cache']);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/0 error\(s\)/);
    expect(r.stdout).toMatch(/Gate failed: \d+ warning\(s\) with warnings-as-errors; coverage is partial with strict-coverage\./);
    const j = JSON.parse(calcheck(['check', '--project', root, '--strict-coverage', '--format', 'json', '--no-cache']).stdout);
    expect(j.gateReasons).toEqual(['coverage is partial with strict-coverage']);
  });

  it('K5: --require-config refuses exploration mode (exit 2)', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'calwb-noconf-'));
    mkdirSync(path.join(root, 'Objects'));
    writeFileSync(path.join(root, 'Objects', 'X.TXT'), '');
    const r = calcheck(['check', '--project', root, '--require-config']);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/No calconfig.json/);
  });

  it('a missing schemaVersion is explained', () => {
    const root = copyFixture(S03);
    setConfig(root, (c) => delete c.schemaVersion);
    const r = calcheck(['check', '--project', root]);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/schemaVersion is missing: add "schemaVersion": 1/);
  });
});

describe('calcheck 0.3.1: --timings', () => {
  it('prints the wall time per phase to stderr and leaves stdout and the exit code alone', () => {
    const root = copyFixture(S03);
    const plain = calcheck(['check', '--project', root, '--format', 'json']);
    const r = calcheck(['check', '--project', root, '--format', 'json', '--timings']);
    expect(r.code).toBe(plain.code);
    expect(JSON.parse(r.stdout).summary).toEqual(JSON.parse(plain.stdout).summary);
    expect(r.stderr).toMatch(/^timings: start \d+ ms, cache-load \d+ ms, .*parse \d+ ms, .*bind \d+ ms, .*total \d+ ms$/m);
  });
});
