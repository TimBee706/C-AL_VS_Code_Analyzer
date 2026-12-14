import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, ChildProcess } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { createMessageConnection, MessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { URI } from 'vscode-uri';
import { copyFixture, positionOf, readCp850, REPO } from '../../../test-support/fixtures';

const SERVER = path.join(REPO, 'packages/language-server/dist/server.js');
const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

interface Published {
  uri: string;
  diagnostics: { code: string; severity: number; message: string }[];
}

/** S02: multi-root isolation (WS-011) and file watching (WS-012) through the real LSP process. */
describe('language server: multi-root and file events', () => {
  let proc: ChildProcess;
  let conn: MessageConnection;
  let rootA: string;
  let rootB: string;
  const latest = new Map<string, Published>();
  const finished = new Set<string>();

  const waitFor = async (what: string, pred: () => boolean, timeoutMs = 10000) => {
    const start = Date.now();
    while (!pred()) {
      if (Date.now() - start > timeoutMs) throw new Error(`timeout: ${what}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const diags = (root: string, rel: string) => latest.get(norm(path.join(root, rel)))?.diagnostics;

  beforeAll(async () => {
    rootA = copyFixture();
    rootB = copyFixture(); // same object ids in both folders
    proc = spawn(process.execPath, [SERVER, '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    conn = createMessageConnection(new StreamMessageReader(proc.stdout!), new StreamMessageWriter(proc.stdin!));
    conn.onNotification('textDocument/publishDiagnostics', (p: Published) => latest.set(norm(URI.parse(p.uri).fsPath), p));
    conn.onNotification('calWorkbench/analysisFinished', (p: { root: string }) => finished.add(norm(p.root)));
    conn.onNotification('window/logMessage', () => undefined);
    conn.onRequest('client/registerCapability', () => null);
    conn.listen();
    await conn.sendRequest('initialize', {
      processId: process.pid,
      rootUri: null,
      workspaceFolders: [
        { uri: URI.file(rootA).toString(), name: 'A' },
        { uri: URI.file(rootB).toString(), name: 'B' },
      ],
      capabilities: { workspace: { workspaceFolders: true } },
      initializationOptions: { debounceMs: 30 },
    });
    await conn.sendNotification('initialized', {});
  });

  afterAll(() => {
    conn?.dispose();
    proc?.kill();
  });

  it('analyses each folder as its own project: equal ids are not duplicates', async () => {
    // 0.3.9: files without findings get no (empty) publish on startup
    await waitFor('both projects analysed', () => finished.has(norm(rootA)) && finished.has(norm(rootB)));
    expect(diags(rootA, 'Codeunits/COD50000.TXT') ?? []).toEqual([]);
    expect(diags(rootB, 'Codeunits/COD50000.TXT') ?? []).toEqual([]);
    expect([...latest.values()].flatMap((p) => p.diagnostics).some((d) => d.code === 'CAL0004')).toBe(false);
  });

  it('definition stays inside the project of the document', async () => {
    const cu = path.join(rootB, 'Codeunits/COD50000.TXT');
    const text = readCp850(cu);
    const uri = URI.file(cu).toString();
    await conn.sendNotification('textDocument/didOpen', { textDocument: { uri, languageId: 'cal', version: 1, text } });
    const loc = (await conn.sendRequest('textDocument/definition', { textDocument: { uri }, position: positionOf(text, 'EXIT(Customer.Name)', 15) })) as { uri: string };
    expect(norm(URI.parse(loc.uri).fsPath)).toBe(norm(path.join(rootB, 'Tables/TAB50000.TXT')));
  });

  it('deleting a file clears its diagnostics and re-checks dependants (WS-012)', async () => {
    const table = path.join(rootA, 'Tables/TAB50000.TXT');
    rmSync(table);
    await conn.sendNotification('workspace/didChangeWatchedFiles', { changes: [{ uri: URI.file(table).toString(), type: 3 }] });
    await waitFor('CAL0102 in codeunit of A', () => (diags(rootA, 'Codeunits/COD50000.TXT') ?? []).some((d) => d.code === 'CAL0102'));
    // project B is unaffected
    expect(diags(rootB, 'Codeunits/COD50000.TXT') ?? []).toEqual([]);
  });

  it('a broken calconfig.json is reported on the file itself', async () => {
    const cfg = path.join(rootA, 'calconfig.json');
    writeFileSync(cfg, '{ "schemaVersion": 1, "target": { "version": "NAV1999" } }');
    await conn.sendNotification('workspace/didChangeWatchedFiles', { changes: [{ uri: URI.file(cfg).toString(), type: 2 }] });
    await waitFor('CAL0007', () => (diags(rootA, 'calconfig.json') ?? []).some((d) => d.code === 'CAL0007'));
    expect(diags(rootA, 'calconfig.json')![0].message).toContain('NAV1999');
  });

  it('removing calconfig.json removes the project and clears its diagnostics', async () => {
    rmSync(path.join(rootA, 'calconfig.json'));
    await conn.sendNotification('workspace/didChangeWatchedFiles', { changes: [{ uri: URI.file(path.join(rootA, 'calconfig.json')).toString(), type: 3 }] });
    await waitFor('diagnostics of A cleared', () => (diags(rootA, 'Codeunits/COD50000.TXT') ?? [1]).length === 0);
  });
});
