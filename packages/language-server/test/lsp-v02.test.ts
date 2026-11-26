import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import { createMessageConnection, MessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { URI } from 'vscode-uri';
import { copyFixture, readCp850, REPO, S03 } from '../../../test-support/fixtures';

const SERVER = path.join(REPO, 'packages/language-server/dist/server.js');

/** 0.2: asynchronous reanalyze, status request, one URI per file for every client spelling. */
describe('language server 0.2: async reanalyze and URI spelling', () => {
  let proc: ChildProcess;
  let conn: MessageConnection;
  let root: string;
  const published = new Map<string, unknown[]>();
  const finished: { root: string }[] = [];

  beforeAll(async () => {
    root = copyFixture(S03);
    proc = spawn(process.execPath, [SERVER, '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    conn = createMessageConnection(new StreamMessageReader(proc.stdout!), new StreamMessageWriter(proc.stdin!));
    conn.onNotification('textDocument/publishDiagnostics', (p: { uri: string; diagnostics: unknown[] }) => published.set(p.uri, p.diagnostics));
    conn.onNotification('calWorkbench/analysisFinished', (p: { root: string }) => finished.push(p));
    conn.onNotification('window/logMessage', () => undefined);
    conn.onRequest('client/registerCapability', () => null);
    conn.listen();
    const folderUri = URI.file(root).toString();
    await conn.sendRequest('initialize', {
      processId: process.pid,
      rootUri: folderUri,
      workspaceFolders: [{ uri: folderUri, name: 'S03' }],
      capabilities: { workspace: { workspaceFolders: true } },
      initializationOptions: { debounceMs: 30 },
    });
    await conn.sendNotification('initialized', {});
    await conn.sendRequest('calWorkbench/reanalyze');
  });

  afterAll(() => {
    conn?.dispose();
    proc?.kill();
  });

  it('reanalyze with wait:false returns at once and announces the end with analysisFinished', async () => {
    const before = finished.length;
    const r = (await conn.sendRequest('calWorkbench/reanalyze', { wait: false })) as { status: string; projects: { root: string }[] };
    expect(r.status).toBe('started');
    expect(r.projects.length).toBe(1);
    for (let i = 0; i < 200 && finished.length === before; i++) await new Promise((res) => setTimeout(res, 25));
    expect(finished.length).toBeGreaterThan(before);
    const st = (await conn.sendRequest('calWorkbench/status')) as { projects: { running: boolean; summary: { errors: number } }[] };
    expect(st.projects[0].summary.errors).toBe(0);
  });

  it('publishes diagnostics of an opened file under the URI the client used, and clears other spellings', async () => {
    const file = path.join(root, 'Objects', 'COD50000.TXT');
    // On Windows clients send file:///F:/... while the server would build file:///f%3A/...; the
    // server must answer under the client's spelling. On POSIX both spellings coincide.
    const odd = URI.file(file).toString();
    const text = readCp850(file).replace("EXIT('');", 'EXIT(Customer.NoSuchMember);');
    await conn.sendNotification('textDocument/didOpen', { textDocument: { uri: odd, languageId: 'cal', version: 1, text } });
    for (let i = 0; i < 200 && !(published.get(odd) ?? []).length; i++) await new Promise((res) => setTimeout(res, 25));
    expect((published.get(odd) ?? []).length).toBeGreaterThan(0);
    const others = [...published.entries()].filter(([u, d]) => u !== odd && URI.parse(u).fsPath === URI.parse(odd).fsPath && d.length > 0);
    expect(others).toEqual([]);
  });
});
