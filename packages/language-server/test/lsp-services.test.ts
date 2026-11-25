import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync, ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import { createMessageConnection, MessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { URI } from 'vscode-uri';
import { copyFixture, positionOf, readCp850, REPO, S03, writeCp850 } from '../../../test-support/fixtures';

const SERVER = path.join(REPO, 'packages/language-server/dist/server.js');
const CLI = path.join(REPO, 'packages/cli/dist/main.js');
const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

interface Published {
  uri: string;
  version?: number;
  diagnostics: { code: string; severity: number; range: { start: { line: number; character: number } } }[];
}

/** S08: completion, signature help, semantic tokens and folding over the live (unsaved) editor text. */
describe('language services over LSP (UX-003..UX-008)', () => {
  let proc: ChildProcess;
  let conn: MessageConnection;
  let root: string;
  let original: string;
  let version = 1;
  const latest = new Map<string, Published>();
  const cuPath = () => path.join(root, 'Objects', 'COD50000.TXT');
  const cuUri = () => URI.file(cuPath()).toString();
  const waitFor = async (what: string, pred: () => boolean) => {
    const start = Date.now();
    while (!pred()) {
      if (Date.now() - start > 10000) throw new Error(`timeout: ${what}`);
      await new Promise((r) => setTimeout(r, 30));
    }
  };
  const change = (text: string) => conn.sendNotification('textDocument/didChange', { textDocument: { uri: cuUri(), version: ++version }, contentChanges: [{ text }] });
  /** Replace the document text and return the position of the `|` marker (removed from the text). */
  const edit = async (marked: string) => {
    const pos = positionOf(marked, '|');
    await change(marked.replace('|', ''));
    return pos;
  };

  beforeAll(async () => {
    root = copyFixture(S03);
    original = readCp850(cuPath());
    proc = spawn(process.execPath, [SERVER, '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    conn = createMessageConnection(new StreamMessageReader(proc.stdout!), new StreamMessageWriter(proc.stdin!));
    conn.onNotification('textDocument/publishDiagnostics', (p: Published) => latest.set(norm(URI.parse(p.uri).fsPath), p));
    conn.onNotification('window/logMessage', () => undefined);
    conn.onRequest('client/registerCapability', () => null);
    conn.listen();
    const init = (await conn.sendRequest('initialize', {
      processId: process.pid,
      rootUri: URI.file(root).toString(),
      workspaceFolders: [{ uri: URI.file(root).toString(), name: 'S08' }],
      capabilities: {},
      initializationOptions: { debounceMs: 30 },
    })) as { capabilities: Record<string, unknown> };
    expect(init.capabilities).toMatchObject({ completionProvider: { triggerCharacters: ['.', ':'] }, signatureHelpProvider: {}, foldingRangeProvider: true });
    await conn.sendNotification('initialized', {});
    await conn.sendNotification('textDocument/didOpen', { textDocument: { uri: cuUri(), languageId: 'cal', version, text: original } });
    await waitFor('first diagnostics', () => latest.has(norm(cuPath())));
  });

  afterAll(() => {
    conn?.dispose();
    proc?.kill();
  });

  it('completes members of an unsaved edit, without waiting for the debounce', async () => {
    const position = await edit(original.replace('      Cust.MODIFY;', '      Cust.|'));
    const items = (await conn.sendRequest('textDocument/completion', { textDocument: { uri: cuUri() }, position })) as { label: string; kind: number; insertText?: string }[];
    expect(items.map((i) => i.label)).toEqual(expect.arrayContaining(['Search Name', 'SETRANGE', 'IsBlocked']));
    expect(items.find((i) => i.label === 'Search Name')).toMatchObject({ kind: 5, insertText: '"Search Name"' }); // Field
  });

  it('offers a local that exists only in the editor', async () => {
    const position = await edit(
      original
        .replace('    PROCEDURE CountBlocked@3() Result : Integer;\r\n    VAR\r\n', '    PROCEDURE CountBlocked@3() Result : Integer;\r\n    VAR\r\n      Unsaved@1001 : Decimal;\r\n')
        .replace('      Result := Cust.COUNT;', '      Result := Cust.COUNT;\r\n      Uns|'),
    );
    const items = (await conn.sendRequest('textDocument/completion', { textDocument: { uri: cuUri() }, position })) as { label: string; detail?: string }[];
    expect(items.find((i) => i.label === 'Unsaved')).toMatchObject({ detail: 'Decimal' });
  });

  it('signature help names the active parameter', async () => {
    const position = await edit(original.replace('      Cust.MODIFY;', '      GetName(|'));
    const help = (await conn.sendRequest('textDocument/signatureHelp', { textDocument: { uri: cuUri() }, position })) as { signatures: { label: string }[]; activeParameter: number };
    expect(help).toMatchObject({ signatures: [{ label: 'GetName(CustomerNo : Code[20]) : Text[50]' }], activeParameter: 0 });
  });

  it('semantic tokens and folding ranges follow the current text', async () => {
    await change(original);
    const tokens = (await conn.sendRequest('textDocument/semanticTokens/full', { textDocument: { uri: cuUri() } })) as { data: number[] };
    expect(tokens.data.length % 5).toBe(0);
    expect(tokens.data.length).toBeGreaterThan(5 * 10);
    const ranges = (await conn.sendRequest('textDocument/foldingRange', { textDocument: { uri: cuUri() } })) as { startLine: number; endLine: number }[];
    expect(ranges[0].startLine).toBe(0);
    expect(ranges.length).toBeGreaterThan(3);
  });

  it('after rapid edits the last published diagnostics carry the last version (no stale results)', async () => {
    const broken = original.replace('EXIT(Customer.Name);', 'EXIT(Customer.Nmae);');
    for (let i = 0; i < 5; i++) await change(i % 2 === 0 ? broken : original);
    const finalVersion = ++version;
    await conn.sendNotification('textDocument/didChange', { textDocument: { uri: cuUri(), version: finalVersion }, contentChanges: [{ text: broken }] });
    await waitFor('final version published', () => latest.get(norm(cuPath()))?.version === finalVersion);
    await new Promise((r) => setTimeout(r, 200)); // nothing older may arrive afterwards
    const last = latest.get(norm(cuPath()))!;
    expect(last.version).toBe(finalVersion);
    expect(last.diagnostics.map((d) => d.code)).toContain('CAL0101');
  });

  it('after saving, live and CLI diagnostics agree', async () => {
    const broken = original.replace('EXIT(Customer.Name);', 'EXIT(Customer.Nmae);');
    writeCp850(cuPath(), broken);
    await change(broken);
    await waitFor('published', () => latest.get(norm(cuPath()))?.version === version);
    const live = latest
      .get(norm(cuPath()))!
      .diagnostics.map((d) => `${d.code}:${d.range.start.line}:${d.range.start.character}`)
      .sort();
    const r = spawnSync(process.execPath, [CLI, 'check', '--project', root, '--format', 'json'], { encoding: 'utf8' });
    const cli = (JSON.parse(r.stdout).diagnostics as { id: string; file: string; severity: string; range: { start: { line: number; character: number } } }[])
      .filter((d) => d.file === 'Objects/COD50000.TXT' && d.severity !== 'hidden')
      .map((d) => `${d.id}:${d.range.start.line}:${d.range.start.character}`)
      .sort();
    expect(live).toEqual(cli);
  });
});
