import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { REPO } from '../../../test-support/fixtures';

const CLI = path.join(REPO, 'packages/cli/dist/main.js');

function calcheck(args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** A query procedure with one name the model cannot resolve, used three times (CAL9001 info). */
function project(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v035-cli-'));
  mkdirSync(path.join(root, 'Objects'));
  writeFileSync(
    path.join(root, 'Objects', 'QUE50000.txt'),
    [
      'OBJECT Query 50000 Q',
      '{',
      '  OBJECT-PROPERTIES',
      '  {',
      '    Date=01.12.26;',
      '    Time=12:00:00;',
      '  }',
      '  PROPERTIES',
      '  {',
      '  }',
      '  ELEMENTS',
      '  {',
      '  }',
      '  CODE',
      '  {',
      '    VAR',
      '      X@1000 : Integer;',
      '',
      '    PROCEDURE P@1();',
      '    BEGIN',
      '      X := Mystery + Mystery + Mystery;',
      '    END;',
      '',
      '    BEGIN',
      '    END.',
      '  }',
      '}',
      '',
    ].join('\r\n'),
  );
  writeFileSync(
    path.join(root, 'calconfig.json'),
    JSON.stringify({ schemaVersion: 1, target: { version: 'NAV2018', build: null }, sources: { include: ['Objects/**/*.txt'], encoding: 'cp850' }, analysis: { enabled: false } }),
  );
  return root;
}

describe('calcheck 0.3.5: output of large projects', () => {
  it('JSON leaves out infos unless --show-info; the summary counts everything', () => {
    const root = project();
    const plain = JSON.parse(calcheck(['check', '--project', root, '--format', 'json', '--no-cache']).stdout);
    expect(plain.diagnostics).toEqual([]);
    expect(plain.summary.infos).toBe(3);
    const info = JSON.parse(calcheck(['check', '--project', root, '--format', 'json', '--no-cache', '--show-info']).stdout);
    expect(info.diagnostics.map((d: { id: string }) => d.id)).toEqual(['CAL9001']);
  });

  it('CAL9001 is shown once per file and name with the number of occurrences; --severity=info works', () => {
    const r = calcheck(['check', '--project', project(), '--no-cache', '--severity=info']);
    expect(r.code).toBe(0);
    const lines = r.stdout.split('\n').filter((l) => l.includes('CAL9001'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/'Mystery' .*\(3 occurrences in this file; the first is shown\)/);
  });

  it('0.3.6: the JSON of a fresh run and of a cached run is identical, key order included', () => {
    const root = project();
    const run = (extra: string[]) => JSON.stringify(JSON.parse(calcheck(['check', '--project', root, '--format', 'json', '--show-info', ...extra]).stdout).diagnostics);
    const fresh = calcheck(['check', '--project', root, '--format', 'json', '--show-info']).stdout; // writes the cache
    const cached = calcheck(['check', '--project', root, '--format', 'json', '--show-info']).stdout;
    const diags = (out: string) => out.slice(out.indexOf('"diagnostics"'), out.indexOf('"coverage"'));
    expect(diags(cached)).toBe(diags(fresh));
    expect(run(['--no-cache'])).toBe(run([]));
  });

  it('0.3.6: --timings reports the work of the run (files read, cache hits, parsed, bound)', () => {
    const root = project();
    calcheck(['check', '--project', root]);
    const r = calcheck(['check', '--project', root, '--timings']);
    expect(r.stderr).toMatch(/work: 1 file\(s\) read \([\d.]+ MB\), 0 not read \(size and time unchanged\), 1 from the declaration cache, 0 parsed, 1 result\(s\) reused, 0 bound/);
  });
});
