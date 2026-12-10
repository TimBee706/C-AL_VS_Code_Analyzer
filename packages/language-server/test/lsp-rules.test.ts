import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync, ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { createMessageConnection, MessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { URI } from 'vscode-uri';
import { copyFixture, REPO, S03, writeCp850 } from '../../../test-support/fixtures';

const SERVER = path.join(REPO, 'packages/language-server/dist/server.js');
const CLI = path.join(REPO, 'packages/cli/dist/main.js');
const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

interface Published {
  uri: string;
  diagnostics: { code: string; severity: number; range: { start: { line: number; character: number }; end: { line: number; character: number } } }[];
}

const CODEUNIT = `OBJECT Codeunit 60000 T60000
{
  OBJECT-PROPERTIES
  {
    Date=25.11.26;
    Time=12:00:00;
  }
  PROPERTIES
  {
    OnRun=VAR
            UnusedLocal@1000 : Integer;
            j@1001 : Integer;
          BEGIN
            IF j > 0 THEN;
          END;

  }
  CODE
  {
    VAR
      NeverUsed@1000 : Boolean;

    BEGIN
    END.
  }
}
`;

/** S06: the same ruleset gives the same diagnostics live (LSP) and headless (CLI). */
describe('rules: live and CLI identical, ruleset changes re-analyse', () => {
  let proc: ChildProcess;
  let conn: MessageConnection;
  let root: string;
  const latest = new Map<string, Published>();
  const file = () => norm(path.join(root, 'Objects', 'COD60000.TXT'));
  const lspSet = () => (latest.get(file())?.diagnostics ?? []).map((d) => `${d.code}:${['', 'error', 'warning', 'info', 'hint'][d.severity]}:${d.range.start.line}:${d.range.start.character}`).sort();
  const cliSet = () => {
    const r = spawnSync(process.execPath, [CLI, 'check', '--project', root, '--format', 'json', '--show-info'], { encoding: 'utf8' });
    const json = JSON.parse(r.stdout) as { diagnostics: { id: string; severity: string; file: string; range: { start: { line: number; character: number } } }[] };
    return json.diagnostics
      .filter((d) => d.file === 'Objects/COD60000.TXT' && d.severity !== 'hidden')
      .map((d) => `${d.id}:${d.severity}:${d.range.start.line}:${d.range.start.character}`)
      .sort();
  };
  const waitFor = async (what: string, pred: () => boolean) => {
    const start = Date.now();
    while (!pred()) {
      if (Date.now() - start > 10000) throw new Error(`timeout: ${what}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const setRuleset = (rules: [string, string][]) =>
    writeFileSync(path.join(root, 'cal.ruleset.json'), JSON.stringify({ name: 'T', rules: rules.map(([id, action]) => ({ id, action })) }, null, 2));

  beforeAll(async () => {
    root = copyFixture(S03);
    writeCp850(path.join(root, 'Objects', 'COD60000.TXT'), CODEUNIT.replace(/\r?\n/g, '\r\n'));
    setRuleset([
      ['CC0001', 'Error'],
      ['CC0002', 'Warning'],
      ['QC0001', 'Hidden'],
    ]);
    writeFileSync(
      path.join(root, 'calconfig.json'),
      JSON.stringify({ schemaVersion: 1, target: { version: 'NAV2018', build: null }, sources: { include: ['Objects/**/*.txt'], encoding: 'cp850' }, analysis: { ruleset: 'cal.ruleset.json' } }),
    );
    proc = spawn(process.execPath, [SERVER, '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    conn = createMessageConnection(new StreamMessageReader(proc.stdout!), new StreamMessageWriter(proc.stdin!));
    conn.onNotification('textDocument/publishDiagnostics', (p: Published) => latest.set(norm(URI.parse(p.uri).fsPath), p));
    conn.onNotification('window/logMessage', () => undefined);
    conn.onRequest('client/registerCapability', () => null);
    conn.listen();
    await conn.sendRequest('initialize', {
      processId: process.pid,
      rootUri: URI.file(root).toString(),
      workspaceFolders: [{ uri: URI.file(root).toString(), name: 'S06' }],
      capabilities: { workspace: { workspaceFolders: true } },
      initializationOptions: { debounceMs: 30 },
    });
    await conn.sendNotification('initialized', {});
    await conn.sendRequest('calWorkbench/reanalyze');
    await waitFor('diagnostics of COD60000', () => latest.has(file()));
  });

  afterAll(() => {
    conn?.dispose();
    proc?.kill();
  });

  it('publishes the same rule severities as calcheck; hidden findings are not shown', () => {
    const live = lspSet();
    expect(live).toEqual(expect.arrayContaining(['CC0001:error:10:12', 'CC0002:warning:13:12']));
    expect(live.some((d) => d.startsWith('QC0001'))).toBe(false);
    expect(live).toEqual(cliSet());
  });

  it('re-analyses when the ruleset changes', async () => {
    setRuleset([['CC0001', 'None']]);
    await conn.sendNotification('workspace/didChangeWatchedFiles', { changes: [{ uri: URI.file(path.join(root, 'cal.ruleset.json')).toString(), type: 2 }] });
    await waitFor('CC0001 gone', () => !lspSet().some((d) => d.startsWith('CC0001')));
    expect(lspSet()).toEqual(cliSet());
    expect(lspSet().some((d) => d.startsWith('CC0002:info'))).toBe(true); // back to the legacy-safe preset
  });

  it('offers "Configure rule" for a diagnostic (ANA-009)', async () => {
    const d = latest.get(file())!.diagnostics.find((x) => x.code === 'CC0002')!;
    const actions = (await conn.sendRequest('textDocument/codeAction', {
      textDocument: { uri: URI.file(path.join(root, 'Objects', 'COD60000.TXT')).toString() },
      range: d.range,
      context: { diagnostics: [{ ...d, source: 'C/AL Workbench' }] },
    })) as { title: string; command: { command: string; arguments: string[] } }[];
    expect(actions[0].command).toMatchObject({ command: 'calWorkbench.configureRule', arguments: ['CC0002'] });
  });

  it('reports an invalid ruleset on the ruleset file, live and in the CLI (exit 2)', async () => {
    setRuleset([['CALSTYLE001', 'Warning']]);
    await conn.sendNotification('workspace/didChangeWatchedFiles', { changes: [{ uri: URI.file(path.join(root, 'cal.ruleset.json')).toString(), type: 2 }] });
    const rs = norm(path.join(root, 'cal.ruleset.json'));
    await waitFor('CAL0007 on ruleset', () => (latest.get(rs)?.diagnostics ?? []).some((x) => x.code === 'CAL0007'));
    const r = spawnSync(process.execPath, [CLI, 'check', '--project', root, '--format', 'json'], { encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(JSON.parse(r.stdout)).toMatchObject({ status: 'tool-error', error: 'Invalid ruleset' });
  });

  it('calcheck rules lists effective actions as JSON', () => {
    setRuleset([['CC0002', 'Error']]);
    const r = spawnSync(process.execPath, [CLI, 'rules', '--project', root, '--format', 'json'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    const json = JSON.parse(r.stdout) as { rules: { id: string; effectiveAction: string; source: string }[] };
    expect(json.rules.find((x) => x.id === 'CC0002')).toMatchObject({ effectiveAction: 'Error', source: 'ruleset' });
    expect(json.rules.find((x) => x.id === 'CC0001')).toMatchObject({ effectiveAction: 'Info', source: 'preset' });
    const one = spawnSync(process.execPath, [CLI, 'rules', 'CC0001', '--project', root], { encoding: 'utf8' });
    expect(one.stdout).toContain('Unused local variable');
    expect(spawnSync(process.execPath, [CLI, 'rules', 'NOPE1', '--project', root], { encoding: 'utf8' }).status).toBe(2);
  });
});
