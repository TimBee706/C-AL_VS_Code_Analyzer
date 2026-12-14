import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import { createMessageConnection, MessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { URI } from 'vscode-uri';
import { copyFixture, positionOf, readCp850, REPO } from '../../../test-support/fixtures';

const SERVER = path.join(REPO, 'packages/language-server/dist/server.js');
/** URI.fsPath lower-cases Windows drive letters; compare paths case-insensitively there. */
const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

interface PublishedDiagnostics {
  uri: string;
  diagnostics: { code: string; severity: number; range: { start: { line: number; character: number } }; message: string }[];
}

describe('language server (S01: Problems, definition, hover; J2 overlays)', () => {
  let proc: ChildProcess;
  let conn: MessageConnection;
  let root: string;
  const latest = new Map<string, PublishedDiagnostics>();
  let finished = 0;
  const waiters: (() => void)[] = [];

  const waitFor = async (pred: () => boolean, timeoutMs = 10000) => {
    const start = Date.now();
    while (!pred()) {
      if (Date.now() - start > timeoutMs) throw new Error('timeout waiting for diagnostics');
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 100);
      });
    }
  };

  beforeAll(async () => {
    root = copyFixture();
    proc = spawn(process.execPath, [SERVER, '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    conn = createMessageConnection(new StreamMessageReader(proc.stdout!), new StreamMessageWriter(proc.stdin!));
    conn.onNotification('textDocument/publishDiagnostics', (p: PublishedDiagnostics) => {
      latest.set(norm(URI.parse(p.uri).fsPath), p);
      waiters.splice(0).forEach((w) => w());
    });
    conn.onNotification('calWorkbench/analysisFinished', () => {
      finished++;
      waiters.splice(0).forEach((w) => w());
    });
    conn.onNotification('window/logMessage', () => undefined);
    conn.onRequest('client/registerCapability', () => null);
    conn.listen();
    await conn.sendRequest('initialize', {
      processId: process.pid,
      rootUri: URI.file(root).toString(),
      workspaceFolders: [{ uri: URI.file(root).toString(), name: 'fixture' }],
      capabilities: {},
      initializationOptions: { debounceMs: 50 },
    });
    await conn.sendNotification('initialized', {});
  });

  afterAll(() => {
    conn?.dispose();
    proc?.kill();
  });

  const cuPath = () => norm(path.join(root, 'Codeunits/COD50000.TXT'));
  const pagePath = () => norm(path.join(root, 'Pages/PAG50000.TXT'));
  const cuUri = () => URI.file(path.join(root, 'Codeunits/COD50000.TXT')).toString();

  it('publishes diagnostics for the whole project on startup (no errors in the clean fixture)', async () => {
    // 0.3.9: files without findings get no (empty) publish on startup
    await waitFor(() => finished > 0);
    expect(latest.get(cuPath())?.diagnostics ?? []).toEqual([]);
    expect(latest.get(pagePath())?.diagnostics ?? []).toEqual([]); // S03: page declarations are extracted; no code to report
  });

  it('go to definition on Customer.Name navigates to the field in the table', async () => {
    const text = readCp850(path.join(root, 'Codeunits/COD50000.TXT'));
    await conn.sendNotification('textDocument/didOpen', { textDocument: { uri: cuUri(), languageId: 'cal', version: 1, text } });
    const pos = positionOf(text, 'EXIT(Customer.Name)', 'EXIT(Customer.'.length + 2);
    const loc = (await conn.sendRequest('textDocument/definition', { textDocument: { uri: cuUri() }, position: pos })) as { uri: string; range: { start: { line: number; character: number } } };
    expect(norm(URI.parse(loc.uri).fsPath)).toBe(norm(path.join(root, 'Tables/TAB50000.TXT')));
    const tableText = readCp850(path.join(root, 'Tables/TAB50000.TXT'));
    expect(loc.range.start).toEqual(positionOf(tableText, 'Name                ;Text50'));

    const hover = (await conn.sendRequest('textDocument/hover', { textDocument: { uri: cuUri() }, position: pos })) as { contents: { value: string } };
    expect(hover.contents.value).toContain('Field 2 "Name" : Text50');
  });

  it('an unsaved invalid edit shows the same error as the CLI; fixing it clears the error', async () => {
    const text = readCp850(path.join(root, 'Codeunits/COD50000.TXT'));
    const broken = text.replace('EXIT(Customer.Name)', 'EXIT(Customer.Nmae)');
    await conn.sendNotification('textDocument/didChange', { textDocument: { uri: cuUri(), version: 2 }, contentChanges: [{ text: broken }] });
    await waitFor(() => (latest.get(cuPath())?.diagnostics.length ?? 0) > 0);
    const d = latest.get(cuPath())!.diagnostics[0];
    expect(d).toMatchObject({ code: 'CAL0101', severity: 1, range: { start: { line: 36, character: 20 } } });

    await conn.sendNotification('textDocument/didChange', { textDocument: { uri: cuUri(), version: 3 }, contentChanges: [{ text }] });
    await waitFor(() => latest.get(cuPath())!.diagnostics.length === 0);
  });
});
