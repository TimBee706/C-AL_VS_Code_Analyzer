import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, mkdtempSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { copyFixture, REPO, S03, S03_CLASSIC } from '../../../test-support/fixtures';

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

const setPreset = (root: string, preset: string) =>
  writeFileSync(path.join(root, 'calconfig.json'), JSON.stringify({ schemaVersion: 1, analysis: { preset } }));
const severities = (root: string, extra: string[] = []) =>
  (JSON.parse(calcheck(['check', '--project', root, '--format', 'json', '--show-info', ...extra]).stdout).diagnostics as { id: string; severity: string; file: string }[]).map((d) => `${d.id} ${d.severity} ${d.file}`);

describe('0.3.10 incremental runs (0.3.9 run)', () => {
  it('B16: a preset change reuses all results and only changes severities', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'calwb-v0310-cli-'));
    mkdirSync(path.join(root, 'Objects'));
    put(root, 'TAB50000.txt', table(''), 60);
    put(root, 'COD50000.txt', codeunit('Undeclared1 := 1;'), 60);
    put(root, 'COD50001.txt', codeunit("MESSAGE('x');").replace(/50000/g, '50001'), 60);
    setPreset(root, 'legacy-safe');
    calcheck(['check', '--project', root]);
    expect(severities(root)).toContain('CAL0116 warning Objects/COD50000.txt');
    setPreset(root, 'gate-strict');
    const r = calcheck(['check', '--project', root, '--timings']);
    expect(work(r.stderr)).toMatch(/0 parsed, 3 result\(s\) reused, 0 bound$/);
    expect(r.code).toBe(1);
    expect(severities(root)).toContain('CAL0116 error Objects/COD50000.txt');
    expect(severities(root)).toEqual(severities(root, ['--no-cache']));
    setPreset(root, 'recommended');
    expect(work(calcheck(['check', '--project', root, '--timings']).stderr)).toMatch(/ 0 bound$/);
    expect(severities(root)).toEqual(severities(root, ['--no-cache']));
    setPreset(root, 'legacy-safe');
    expect(severities(root)).toContain('CAL0116 warning Objects/COD50000.txt');
    expect(severities(root)).toEqual(severities(root, ['--no-cache']));
  });
  it('B19: a project copied with its cache to another path reuses the cache', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'calwb-v0310-cli-'));
    mkdirSync(path.join(root, 'Objects'));
    put(root, 'TAB50000.txt', table(''), 60);
    put(root, 'COD50000.txt', codeunit('Undeclared1 := 1;'), 60);
    calcheck(['check', '--project', root]);
    const copy = path.join(mkdtempSync(path.join(tmpdir(), 'calwb-v0310-copy-')), 'moved');
    cpSync(root, copy, { recursive: true, preserveTimestamps: true });
    const r = calcheck(['check', '--project', copy, '--timings', '--format', 'json']);
    expect(work(r.stderr)).toMatch(/2 from the declaration cache, 0 parsed, 2 result\(s\) reused, 0 bound$/);
    const d = JSON.parse(r.stdout).diagnostics as { uri: string; file: string }[];
    expect(d.length).toBeGreaterThan(0);
    for (const x of d) expect(x.uri.startsWith(pathToFileURL(copy).href)).toBe(true);
    expect(errors(copy)).toEqual(errors(copy, ['--no-cache']));
  });
  it('B2: a renamed field rebinds only the files that looked that name up', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'calwb-v0310-cli-'));
    mkdirSync(path.join(root, 'Objects'));
    put(root, 'TAB50000.txt', table(''), 60);
    put(root, 'COD50000.txt', codeunit('R.Field2 := 1;'), 60);
    put(root, 'COD50001.txt', codeunit("R.Code := 'x';").replace(/Codeunit 50000/g, 'Codeunit 50001'), 60);
    put(root, 'COD50002.txt', codeunit('WITH R DO Code := Undecl1;').replace(/Codeunit 50000/g, 'Codeunit 50002'), 60);
    put(root, 'COD50003.txt', codeunit('R.Field2Renamed := 1;').replace(/Codeunit 50000/g, 'Codeunit 50003'), 60);
    calcheck(['check', '--project', root]);
    put(root, 'TAB50000.txt', table('', 'Field2Renamed'), 30);
    const r = calcheck(['check', '--project', root, '--timings', '--format', 'json']);
    // the table, COD50000 (Field2) and COD50003 (Field2Renamed, before unknown) are bound; COD50001 and COD50002 are not
    expect(work(r.stderr)).toMatch(/3 parsed, 2 result\(s\) reused, 3 bound$/);
    expect(errors(root)).toEqual(errors(root, ['--no-cache']));
    // the reused results were stored with the new hashes: the next run binds nothing
    expect(work(calcheck(['check', '--project', root, '--timings']).stderr)).toMatch(/ 0 bound$/);
    put(root, 'TAB50000.txt', table(''), 20);
    expect(work(calcheck(['check', '--project', root, '--timings']).stderr)).toMatch(/3 bound$/);
    expect(errors(root)).toEqual(errors(root, ['--no-cache']));
  });
  it.each([
    ['s03-object-types', S03],
    ['s03-nav2009-classic', S03_CLASSIC],
  ])('B2: renaming any table field gives the same diagnostics as --no-cache (%s)', (_n, fixture) => {
    const root = copyFixture(fixture);
    const dir = path.join(root, 'Objects');
    const old = new Date(Date.now() - 3600_000);
    for (const f of readdirSync(dir)) utimesSync(path.join(dir, f), old, old);
    calcheck(['check', '--project', root]);
    const tables = readdirSync(dir).filter((f) => /^TAB/i.test(f));
    let n = 0;
    for (const t of tables) {
      const file = path.join(dir, t);
      const original = readFileSync(file);
      const text = original.toString('latin1');
      const names = [...text.matchAll(/^\s*\{\s*\d+\s*;[^;]*;([^;]+?)\s*;/gm)].map((m) => m[1]);
      for (const name of names) {
        const at = new Date(Date.now() - 1800_000 + n++ * 1000);
        writeFileSync(file, Buffer.from(text.replace(new RegExp(`;${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s*;)`), `;${name}Q$1`), 'latin1'));
        utimesSync(file, at, at);
        expect(errors(root), `${t}: ${name} renamed`).toEqual(errors(root, ['--no-cache']));
        writeFileSync(file, original);
        utimesSync(file, old, old);
        expect(errors(root), `${t}: ${name} restored`).toEqual(errors(root, ['--no-cache']));
      }
    }
    expect(n).toBeGreaterThan(3);
  }, 120_000);
});
