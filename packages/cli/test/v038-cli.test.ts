import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { REPO } from '../../../test-support/fixtures';

const CLI = path.join(REPO, 'packages/cli/dist/main.js');

function calcheck(args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const table = (extraField: string) =>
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

describe('0.3.8 warm cache (R1 of the 0.3.7 run)', () => {
  it('skips reading files whose size and modification time are unchanged, and reads them again when they change', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'calwb-v038-cli-'));
    mkdirSync(path.join(root, 'Objects'));
    put(root, 'TAB50000.txt', table(''), 60);
    put(root, 'COD50000.txt', codeunit('R.Code := R.Missing;'), 60);

    expect(work(calcheck(['check', '--project', root, '--timings']).stderr)).toMatch(/work: 2 file\(s\) read \([\d.]+ MB\), 0 not read/);
    const warm = calcheck(['check', '--project', root, '--timings']).stderr;
    expect(work(warm)).toBe('work: 0 file(s) read (0.0 MB), 2 not read (size and time unchanged), 2 from the declaration cache, 0 parsed, 2 result(s) reused, 0 bound');
    expect(warm).toMatch(/parse phase: read \d+ ms, hash \d+ ms, cache lookup \d+ ms, decode \d+ ms, parse \d+ ms/);
    expect(errors(root).some((e) => e.includes("'Missing'"))).toBe(true);

    // a changed body (new time stamp) is read and checked again
    put(root, 'COD50000.txt', codeunit('R.Code := R.Absent;'), 30);
    expect(work(calcheck(['check', '--project', root, '--timings']).stderr)).toMatch(/work: 1 file\(s\) read \([\d.]+ MB\), 1 not read/);
    const after = errors(root);
    expect(after.some((e) => e.includes("'Absent'"))).toBe(true);
    expect(after.some((e) => e.includes("'Missing'"))).toBe(false);

    // a changed declaration elsewhere: the unchanged codeunit is read on demand and bound again
    put(root, 'TAB50000.txt', table('    { 2   ;   ;Absent              ;Integer       }'), 20);
    const r = calcheck(['check', '--project', root, '--timings']);
    expect(work(r.stderr)).toMatch(/work: 2 file\(s\) read \([\d.]+ MB\), 0 not read \(size and time unchanged\), 1 from the declaration cache, 2 parsed, 0 result\(s\) reused, 2 bound/);
    expect(errors(root)).toEqual(errors(root, ['--no-cache']));
    expect(errors(root).some((e) => e.includes("'Absent'"))).toBe(false);
  });
});
