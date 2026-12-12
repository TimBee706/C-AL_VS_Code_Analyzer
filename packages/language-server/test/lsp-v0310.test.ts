import { afterAll, describe, expect, it } from 'vitest';
import { spawn, ChildProcess } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import * as path from 'node:path';
import { createMessageConnection, MessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { URI } from 'vscode-uri';
import { copyFixture, readCp850, REPO, S03 } from '../../../test-support/fixtures';

const SERVER = path.join(REPO, 'packages/language-server/dist/server.js');

/** 0.3.10, B17 of the 0.3.9 run: without a declaration cache the open files are checked first. */
describe('language server 0.3.10: cold start publishes open files first', () => {
  let proc: ChildProcess | undefined;
  let conn: MessageConnection | undefined;
  afterAll(() => {
    conn?.dispose();
    proc?.kill();
  });

  it('publishes the open file before the full analysis finishes and writes the cache', async () => {
    const root = copyFixture(S03);
    rmSync(path.join(root, '.calbuild'), { recursive: true, force: true });
    const events: string[] = [];
    const logs: string[] = [];
    proc = spawn(process.execPath, [SERVER, '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    const c = createMessageConnection(new StreamMessageReader(proc.stdout!), new StreamMessageWriter(proc.stdin!));
    conn = c;
    const file = path.join(root, 'Objects', 'COD50000.TXT');
    const uri = URI.file(file).toString();
    c.onNotification('textDocument/publishDiagnostics', (p: { uri: string; diagnostics: unknown[] }) => {
      if (p.uri === uri && p.diagnostics.length) events.push('open-file');
    });
    c.onNotification('calWorkbench/analysisFinished', () => events.push('finished'));
    c.onNotification('window/logMessage', (m: { message: string }) => logs.push(m.message));
    c.onRequest('client/registerCapability', () => null);
    c.listen();
    const folderUri = URI.file(root).toString();
    await c.sendRequest('initialize', { processId: process.pid, rootUri: folderUri, workspaceFolders: [{ uri: folderUri, name: 'S03' }], capabilities: {}, initializationOptions: { debounceMs: 30 } });
    const text = readCp850(file).replace("EXIT('');", 'EXIT(Customer.NoSuchMember);');
    await c.sendNotification('textDocument/didOpen', { textDocument: { uri, languageId: 'cal', version: 1, text } });
    await c.sendNotification('initialized', {});
    for (let i = 0; i < 400 && !events.includes('finished'); i++) await new Promise((res) => setTimeout(res, 25));
    expect(events[0]).toBe('open-file');
    expect(events).toContain('finished');
    expect(logs.some((l) => l.includes('open files checked first'))).toBe(true);
    expect(existsSync(path.join(root, '.calbuild', 'cache', 'declarations.json'))).toBe(true);
  });
});
