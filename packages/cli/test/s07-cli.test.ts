import { describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { copyFixture, editCp850, readCp850, REPO, S03, writeCp850 } from '../../../test-support/fixtures';

const CLI = path.join(REPO, 'packages/cli/dist/main.js');
function calcheck(args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
/** Fresh export folder without calconfig.json, as after a C/SIDE export. */
function freshWorkspace(): string {
  const root = copyFixture(S03);
  rmSync(path.join(root, 'calconfig.json'));
  return root;
}

describe('S07 headless workflow (CLI-001, CLI-003, CLI-007)', () => {
  it('sets up and builds a fresh workspace without VS Code; stdout is exactly one JSON document', () => {
    const root = freshWorkspace();
    const dry = calcheck(['init', '--project', root, '--target', 'NAV2018', '--dry-run', '--format', 'json']);
    expect(dry.code).toBe(0);
    expect(JSON.parse(dry.stdout)).toMatchObject({ command: 'init', status: 'dry-run', sourceFolders: ['Objects'], config: { target: { version: 'NAV2018' }, sources: { include: ['Objects/**/*.txt'] } } });
    expect(existsSync(path.join(root, 'calconfig.json'))).toBe(false);

    expect(calcheck(['init', '--project', root, '--target', 'nav2018']).code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(root, 'calconfig.json'), 'utf8')).target.version).toBe('NAV2018');
    const again = calcheck(['init', '--project', root, '--target', 'NAV2018']);
    expect(again.code).toBe(3); // blocked policy action: never overwrite
    expect(again.stderr).toContain('never overwrites');

    const build = calcheck(['build', '--project', root, '--format', 'json']);
    expect(build.code).toBe(0);
    const result = JSON.parse(build.stdout); // whole stdout parses: no log lines mixed in
    expect(result).toMatchObject({ command: 'build', status: 'passed', targetProfile: 'NAV2018', artifacts: { packagesStatus: 'complete' } }); // partial only for extraction gaps (PKG-008)
    expect(result.coverage.objectsIndexed).toBe(9);
    expect(existsSync(path.join(root, '.calbuild', 'report.json'))).toBe(true);
  });

  it('init needs an explicit, known target profile', () => {
    const root = freshWorkspace();
    expect(calcheck(['init', '--project', root]).code).toBe(2);
    expect(calcheck(['init', '--project', root, '--target', 'NAV1999']).stderr).toContain('NAV2009');
  });

  it('doctor reports environment and project health', () => {
    const root = freshWorkspace();
    const none = JSON.parse(calcheck(['doctor', '--project', root, '--format', 'json']).stdout);
    expect(none.status).toBe('passed');
    expect(none.checks).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'config', status: 'warning' }), expect.objectContaining({ id: 'node', status: 'ok' })]));
    calcheck(['init', '--project', root, '--target', 'NAV2018']);
    const ok = calcheck(['doctor', '--project', root, '--format', 'json']);
    expect(ok.code).toBe(0);
    const checks = JSON.parse(ok.stdout).checks as { id: string; status: string; message: string }[];
    expect(checks.find((c) => c.id === 'sources')).toMatchObject({ status: 'ok', message: expect.stringContaining('9 source file') });
    expect(checks.find((c) => c.id === 'packages')).toMatchObject({ status: 'warning', message: expect.stringContaining('missing') });
    writeFileSync(path.join(root, 'calconfig.json'), '{ "schemaVersion": 1, "target": { "version": "NAV1999" } }');
    const bad = calcheck(['doctor', '--project', root]);
    expect(bad.code).toBe(2);
    expect(bad.stdout).toContain('ERROR config');
  });

  it('rules list is an alias of rules', () => {
    const r = calcheck(['rules', 'list', '--project', S03, '--format', 'json']);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).rules.length).toBeGreaterThan(20);
  });
});

describe('S07 exit codes: warning vs error vs infrastructure (CLI-005, CLI-011)', () => {
  it('distinguishes warnings (0), errors (1), configuration (2) and gate options', () => {
    const root = copyFixture(S03);
    const cu = path.join(root, 'Objects', 'COD50000.TXT');
    // warning only: overlong text literal (CAL0109)
    editCp850(cu, "EXIT('');", "EXIT('');\n      Customer.Name := '" + 'x'.repeat(60) + "';");
    const warn = calcheck(['check', '--project', root, '--format', 'json']);
    expect(warn.code).toBe(0);
    expect(JSON.parse(warn.stdout).summary).toMatchObject({ errors: 0, warnings: 1 });
    expect(calcheck(['check', '--project', root, '--warnings-as-errors']).code).toBe(1);
    // error
    editCp850(cu, 'EXIT(Customer.Name);', 'EXIT(Customer.Nmae);');
    const err = calcheck(['check', '--project', root, '--format', 'json']);
    expect(err.code).toBe(1);
    expect(JSON.parse(err.stdout).status).toBe('failed');
    // infrastructure: invalid configuration is never reported as a source error
    writeFileSync(path.join(root, 'calconfig.json'), '{ "schemaVersion": 1, "sources": { "encoding": "utf8" } }');
    const cfg = calcheck(['check', '--project', root, '--format', 'json']);
    expect(cfg.code).toBe(2);
    expect(JSON.parse(cfg.stdout)).toMatchObject({ status: 'tool-error' });
    expect(calcheck(['check', '--project', path.join(root, 'nope')]).code).toBe(2);
  });

  it('--timeout cancels with exit 4 and never reports success', () => {
    const root = copyFixture(S03);
    const table = readCp850(path.join(root, 'Objects', 'TAB50000.TXT'));
    for (let i = 0; i < 1500; i++) writeCp850(path.join(root, 'Objects', `TAB${60000 + i}.TXT`), table.replace('OBJECT Table 50000 CW Customer', `OBJECT Table ${60000 + i} T${i}`));
    const r = calcheck(['check', '--project', root, '--format', 'json', '--timeout', '0.05']);
    expect(r.code).toBe(4);
    expect(JSON.parse(r.stdout)).toMatchObject({ status: 'cancelled', reason: 'timeout' });
  });
});

describe('S07 package hardening (CLI-004, PKG-008)', () => {
  it('after deleting a source file the packages are stale and the check reads the sources, not the packages', () => {
    const root = copyFixture(S03);
    expect(calcheck(['symbols', '--project', root]).code).toBe(0);
    rmSync(path.join(root, 'Objects', 'TAB50000.TXT'));
    const st = JSON.parse(calcheck(['symbols', '--status', '--project', root, '--format', 'json']).stdout);
    expect(st.status).toBe('stale');
    expect(st.reasons.join(' ')).toContain('1 source file(s) deleted');
    const check = JSON.parse(calcheck(['check', '--project', root, '--format', 'json']).stdout);
    expect(check.diagnostics.some((d: { id: string }) => d.id === 'CAL0102')).toBe(true);
  });

  it('a changed target profile makes packages stale', () => {
    const root = copyFixture(S03);
    calcheck(['symbols', '--project', root]);
    const cfg = path.join(root, 'calconfig.json');
    writeFileSync(cfg, readFileSync(cfg, 'utf8').replace('NAV2018', 'NAV2017'));
    const st = JSON.parse(calcheck(['symbols', '--status', '--project', root, '--format', 'json']).stdout);
    expect(st.status).toBe('stale');
    expect(st.reasons.join(' ')).toContain('Profile changed from NAV2018 to NAV2017');
  });
});

describe('S07 watch (CLI-007)', () => {
  it('rejects --timeout with a clear message instead of ignoring it (0.3.3)', () => {
    const r = calcheck(['watch', '--project', copyFixture(S03), '--timeout', '5']);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('--timeout is not supported for watch');
  });

  it('re-checks on change and writes NDJSON events', async () => {
    const root = copyFixture(S03);
    const proc = spawn(process.execPath, [CLI, 'watch', '--project', root, '--format', 'json'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const events: { schema: string; event: string; run?: number; exitCode?: number; result?: { status: string } }[] = [];
    let buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        events.push(JSON.parse(buf.slice(0, i))); // every line is one complete JSON event
        buf = buf.slice(i + 1);
      }
    });
    const exited = new Promise<number | null>((r) => proc.on('exit', (code) => r(code)));
    const waitFor = async (what: string, pred: () => boolean) => {
      const start = Date.now();
      while (!pred()) {
        if (Date.now() - start > 15000) throw new Error(`timeout: ${what} (${JSON.stringify(events.map((e) => e.event))})`);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    try {
      await waitFor('first result', () => events.some((e) => e.event === 'result'));
      expect(events[0]).toMatchObject({ schema: 'calcheck-watch/1', event: 'started' });
      expect(events.find((e) => e.event === 'result')).toMatchObject({ run: 1, exitCode: 0, result: { status: 'passed' } });
      editCp850(path.join(root, 'Objects', 'COD50000.TXT'), 'EXIT(Customer.Name);', 'EXIT(Customer.Nmae);');
      await waitFor('failing result', () => events.some((e) => e.event === 'result' && e.exitCode === 1));
    } finally {
      proc.kill('SIGINT');
    }
    const code = await exited;
    if (process.platform !== 'win32') {
      expect(code).toBe(0);
      expect(events[events.length - 1].event).toBe('stopped');
    }
  }, 30000);
});
