import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { REPO } from '../../../test-support/fixtures';

const CLI = path.join(REPO, 'packages/cli/dist/main.js');

function calcheck(args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const table = (extraField: string, field2 = 'Field2') =>
  [
    'OBJECT Table 50000 T',
    '{',
    '  OBJECT-PROPERTIES',
    '  {',
    '    Date=01.12.26;',
    '    Time=12:00:00;',
    '  }',
    '  PROPERTIES',
    '  {',
    '  }',
    '  FIELDS',
    '  {',
    '    { 1   ;   ;Code                ;Code20        }',
    `    { 2   ;   ;${field2.padEnd(20)};Integer       }`,
    extraField,
    '  }',
    '  KEYS',
    '  {',
    '    {    ;Code                                    ;Clustered=Yes }',
    '  }',
    '  CODE',
    '  {',
    '',
    '    BEGIN',
    '    END.',
    '  }',
    '}',
    '',
  ].join('\r\n');

const codeunit = (stmt: string) =>
  [
    'OBJECT Codeunit 50000 C',
    '{',
    '  OBJECT-PROPERTIES',
    '  {',
    '    Date=01.12.26;',
    '    Time=12:00:00;',
    '  }',
    '  PROPERTIES',
    '  {',
    '  }',
    '  CODE',
    '  {',
    '',
    '    PROCEDURE P@1();',
    '    VAR',
    '      R@1000 : Record 50000;',
    '    BEGIN',
    `      ${stmt}`,
    '    END;',
    '',
    '    BEGIN',
    '    END.',
    '  }',
    '}',
    '',
  ].join('\r\n');

/** Writes a file with a modification time in the past (files changed in the last seconds get no stamp). */
function put(root: string, name: string, text: string, minutesAgo: number) {
  const f = path.join(root, 'Objects', name);
  writeFileSync(f, Buffer.from(text, 'latin1'));
  const t = new Date(Date.now() - minutesAgo * 60_000);
  utimesSync(f, t, t);
}

const work = (stderr: string) => /work: .*/.exec(stderr)?.[0] ?? '';
const errors = (root: string, extra: string[] = []) =>
  (JSON.parse(calcheck(['check', '--project', root, '--format', 'json', ...extra]).stdout).diagnostics as { id: string; message: string }[]).map((d) => `${d.id}: ${d.message}`);

describe('0.3.9 incremental runs (B2, B4 of the 0.3.8 run)', () => {
  it('B2: a changed declaration rebinds only the files that look it up', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'calwb-v039-cli-'));
    mkdirSync(path.join(root, 'Objects'));
    put(root, 'TAB50000.txt', table(''), 60);
    put(root, 'COD50000.txt', codeunit('R.Field2 := 1;'), 60);
    put(root, 'COD50001.txt', codeunit("MESSAGE('x');").replace(/50000/g, '50001').replace('Record 50001', 'Record 18'), 60);
    put(root, 'COD50002.txt', codeunit("MESSAGE('y');").replace(/50000/g, '50002').replace('Record 50002', 'Record 18'), 60);
    calcheck(['check', '--project', root]);
    put(root, 'TAB50000.txt', table('', 'Field2Renamed'), 30);
    const r = calcheck(['check', '--project', root, '--timings', '--format', 'json']);
    expect(work(r.stderr)).toMatch(/2 parsed, 2 result\(s\) reused, 2 bound$/);
    const ids = (JSON.parse(r.stdout).diagnostics as { id: string; file: string }[]).map((d) => `${d.id} ${d.file}`);
    expect(ids).toContain('CAL0101 Objects/COD50000.txt');
    expect(errors(root)).toEqual(errors(root, ['--no-cache']));
  });

  it('B4: a file rewritten with the same size and a reset modification time is read again (change time)', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'calwb-v039-cli-'));
    mkdirSync(path.join(root, 'Objects'));
    put(root, 'TAB50000.txt', table(''), 60);
    put(root, 'COD50000.txt', codeunit("MESSAGE('x');"), 60);
    calcheck(['check', '--project', root]);
    expect(work(calcheck(['check', '--project', root, '--timings']).stderr)).toMatch(/0 file\(s\) read/);
    // same length, modification time set back to exactly the old value
    const f = path.join(root, 'Objects', 'COD50000.txt');
    const before = statSync(f);
    writeFileSync(f, Buffer.from(codeunit("Undecl1('x');"), 'latin1'));
    utimesSync(f, before.atime, before.mtime);
    expect(statSync(f).mtimeMs).toBe(before.mtimeMs);
    expect(statSync(f).size).toBe(before.size);
    const r = calcheck(['check', '--project', root, '--timings']);
    expect(work(r.stderr)).toMatch(/1 file\(s\) read/);
    expect(errors(root).some((e) => e.includes("'Undecl1'"))).toBe(true);
  });
});
