import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { copyFixture, REPO, S03, writeCp850 } from '../../../test-support/fixtures';

const CLI = path.join(REPO, 'packages/cli/dist/main.js');

function calcheck(args: string[], cwd?: string) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const BROKEN = `OBJECT Codeunit 60100 Broken
{
  OBJECT-PROPERTIES
  {
    Date=25.11.26;
    Time=12:00:00;
  }
  PROPERTIES
  {
    OnRun=BEGIN
            Cust.NoSuchMember;
          END;

  }
  CODE
  {
    VAR
      Cust@1000 : Record 50000;
      Other@1001 : Record 18;

    BEGIN
    END.
  }
}
`.replace(/\n/g, '\r\n');

function project(): string {
  const root = copyFixture(S03);
  writeCp850(path.join(root, 'Objects', 'COD60100.TXT'), BROKEN);
  return root;
}

describe('calcheck 0.2: gate for agents', () => {
  it('prints problem-matcher lines, exits 1 on errors and 0 when only warnings remain', () => {
    const root = project();
    const r = calcheck(['check', '--project', root]);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/^Objects\/COD60100\.TXT\(11,18\): error CAL0101: /m);
    expect(r.stdout).toMatch(/^Objects\/COD60100\.TXT\(\d+,\d+\): warning CAL0102: /m);
    const ok = copyFixture(S03);
    expect(calcheck(['check', '--project', ok]).code).toBe(0);
  });

  it('rebuild writes the declaration cache again (0.3.4)', () => {
    const root = project();
    calcheck(['check', '--project', root]);
    const file = path.join(root, '.calbuild', 'cache', 'declarations.json');
    expect(existsSync(file)).toBe(true);
    calcheck(['rebuild', '--project', root]);
    expect(existsSync(file)).toBe(true);
  });

  it('--files checks only the named files and still resolves the rest of the project', () => {
    const root = project();
    expect(calcheck(['check', '--project', root]).code).toBe(1); // fills the cache
    expect(existsSync(path.join(root, '.calbuild', 'cache', 'declarations.json'))).toBe(true);
    const one = JSON.parse(calcheck(['check', '--project', root, '--files', 'Objects/COD60100.TXT', '--format', 'json']).stdout);
    expect(one.coverage.filesChecked).toBe(1);
    expect(new Set(one.diagnostics.map((d: { file: string }) => d.file))).toEqual(new Set(['Objects/COD60100.TXT']));
    const other = calcheck(['check', '--project', root, '--files', path.join(root, 'Objects', 'TAB50000.TXT')]);
    expect(other.code).toBe(0);
    const bad = calcheck(['check', '--project', root, '--files', 'nope.txt']);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('Not a source file of this project');
  });

  it('--severity, --filter and --rule only change the output, never the exit code', () => {
    const root = project();
    const onlyErrors = calcheck(['check', '--project', root, '--severity', 'error']);
    expect(onlyErrors.code).toBe(1);
    expect(onlyErrors.stdout).not.toContain('warning CAL0102');
    const filtered = calcheck(['check', '--project', root, '--filter', 'Objects/TAB*.TXT']);
    expect(filtered.code).toBe(1);
    expect(filtered.stdout).not.toContain('COD60100');
    const byRule = JSON.parse(calcheck(['check', '--project', root, '--rule', 'CAL0102', '--format', 'json']).stdout);
    expect(byRule.diagnostics.every((d: { id: string }) => d.id === 'CAL0102')).toBe(true);
    expect(byRule.summary.errors).toBeGreaterThan(0);
  });

  it('baseline records known findings; afterwards only new findings fail the gate', () => {
    const root = project();
    const b = calcheck(['baseline', '--project', root]);
    expect(b.code).toBe(0);
    expect(b.stderr).toContain('"baseline": "cal.baseline.json"');
    const cfg = JSON.parse(readFileSync(path.join(root, 'calconfig.json'), 'utf8'));
    cfg.analysis = { ...(cfg.analysis ?? {}), baseline: 'cal.baseline.json' };
    writeFileSync(path.join(root, 'calconfig.json'), JSON.stringify(cfg, null, 2));
    const clean = calcheck(['check', '--project', root]);
    expect(clean.code).toBe(0);
    expect(clean.stdout).toMatch(/known finding\(s\) suppressed by baseline/);
    expect(calcheck(['check', '--project', root, '--no-baseline']).code).toBe(1);
    writeCp850(path.join(root, 'Objects', 'COD60101.TXT'), BROKEN.replace('Codeunit 60100 Broken', 'Codeunit 60101 Broken2'));
    expect(calcheck(['check', '--project', root]).code).toBe(1);
  });

  it('init accepts the Classic profiles and the encoding', () => {
    const root = copyFixture(S03);
    const { rmSync } = require('node:fs') as typeof import('node:fs');
    rmSync(path.join(root, 'calconfig.json'));
    const r = calcheck(['init', '--project', root, '--target', 'NAV40SP3', '--encoding', 'cp1252', '--format', 'json']);
    expect(r.code).toBe(0);
    const cfg = JSON.parse(readFileSync(path.join(root, 'calconfig.json'), 'utf8'));
    expect(cfg.target.version).toBe('NAV40SP3');
    expect(cfg.sources.encoding).toBe('cp1252');
    expect(calcheck(['check', '--project', root]).code).toBe(0);
  });
});
