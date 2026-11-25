import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import { createMessageConnection, MessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { URI } from 'vscode-uri';
import { copyFixture, positionOf, readCp850, REPO, S03 } from '../../../test-support/fixtures';

const SERVER = path.join(REPO, 'packages/language-server/dist/server.js');

interface Loc {
  uri: string;
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
}
interface DocSym {
  name: string;
  detail?: string;
  children?: DocSym[];
}

/** S04: navigation in all object types through the real LSP process. */
describe('language server: references, definition and outline across object types', () => {
  let proc: ChildProcess;
  let conn: MessageConnection;
  let root: string;
  const uri = (rel: string) => URI.file(path.join(root, rel)).toString();
  const rel = (u: string) => path.relative(root, URI.parse(u).fsPath).replace(/\\/g, '/').toLowerCase();
  const text = (r: string) => readCp850(path.join(root, r));

  beforeAll(async () => {
    root = copyFixture(S03);
    proc = spawn(process.execPath, [SERVER, '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
    conn = createMessageConnection(new StreamMessageReader(proc.stdout!), new StreamMessageWriter(proc.stdin!));
    conn.onNotification('textDocument/publishDiagnostics', () => undefined);
    conn.onNotification('window/logMessage', () => undefined);
    conn.onRequest('client/registerCapability', () => null);
    conn.listen();
    const init = (await conn.sendRequest('initialize', {
      processId: process.pid,
      rootUri: URI.file(root).toString(),
      workspaceFolders: [{ uri: URI.file(root).toString(), name: 'S03' }],
      capabilities: { workspace: { workspaceFolders: true } },
      initializationOptions: { debounceMs: 30 },
    })) as { capabilities: { referencesProvider?: boolean; documentSymbolProvider?: boolean } };
    expect(init.capabilities.referencesProvider).toBe(true);
    expect(init.capabilities.documentSymbolProvider).toBe(true);
    await conn.sendNotification('initialized', {});
    await conn.sendRequest('calWorkbench/reanalyze');
  });

  afterAll(() => {
    conn?.dispose();
    proc?.kill();
  });

  it('finds all references of a table field from its declaration, across pages, report, query-free code', async () => {
    const tab = 'Objects/TAB50000.TXT';
    const pos = positionOf(text(tab), ';Name                ;Text50', 1);
    const refs = (await conn.sendRequest('textDocument/references', {
      textDocument: { uri: uri(tab) },
      position: pos,
      context: { includeDeclaration: true },
    })) as Loc[];
    const files = [...new Set(refs.map((r) => rel(r.uri)))].sort();
    // declaration + table code, codeunit, page SourceExpr, report column SourceExpr
    expect(files).toEqual(expect.arrayContaining(['objects/tab50000.txt', 'objects/cod50000.txt', 'objects/pag50000.txt', 'objects/pag50001.txt', 'objects/rep50000.txt']));
  });

  it('goes from a page SourceExpr to the table field', async () => {
    const page = 'Objects/PAG50000.TXT';
    const def = (await conn.sendRequest('textDocument/definition', {
      textDocument: { uri: uri(page) },
      position: positionOf(text(page), 'SourceExpr=Name', 'SourceExpr='.length + 1),
    })) as Loc;
    expect(rel(def.uri)).toBe('objects/tab50000.txt');
    const line = text('Objects/TAB50000.TXT').split('\r\n')[def.range.start.line];
    expect(line.slice(def.range.start.character, def.range.end.character)).toBe('Name');
  });

  it('goes from a report data item trigger field to the table field (implicit data item record)', async () => {
    const rep = 'Objects/REP50000.TXT';
    const def = (await conn.sendRequest('textDocument/definition', {
      textDocument: { uri: uri(rep) },
      position: positionOf(text(rep), 'IF Blocked <>', 4),
    })) as Loc;
    expect(rel(def.uri)).toBe('objects/tab50000.txt');
  });

  it('shows an outline with data items and columns for a report', async () => {
    const syms = (await conn.sendRequest('textDocument/documentSymbol', { textDocument: { uri: uri('Objects/REP50000.TXT') } })) as DocSym[];
    expect(syms[0].name).toBe('Report 50000 CW Customer List');
    const names = syms[0].children!.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['ShowBlocked', 'Customer', 'No_Customer', 'ReportTitleLbl']));
  });
});
