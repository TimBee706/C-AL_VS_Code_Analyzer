import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { analyzeProject, foldingRanges, LanguageServices, pathKey, semanticTokens } from '@cal-workbench/core';
import { readCp850, S03, S03_CLASSIC } from '../../../test-support/fixtures';

/**
 * Analyse a fixture with one file replaced by an unsaved editor text (overlay). `|` marks the
 * cursor; it is removed from the text.
 */
async function at(root: string, rel: string, edit: (text: string) => string) {
  const file = path.join(root, rel);
  const marked = edit(readCp850(file));
  const offset = marked.indexOf('|');
  if (offset < 0) throw new Error('no cursor marker');
  const text = marked.slice(0, offset) + marked.slice(offset + 1);
  const analysis = await analyzeProject({ root, overlays: new Map([[pathKey(file), { text, uri: `file://${file}` }]]) });
  const fa = analysis.files.find((f) => f.file.relativePath === rel)!;
  return { analysis, fa, offset, services: new LanguageServices(analysis) };
}
const labels = (items: { label: string }[]) => items.map((i) => i.label);

describe('S08 completion (UX-005) on NAV2018 objects', () => {
  const CU = 'Objects/COD50000.TXT';

  it('offers locals, parameters, globals, procedures, system functions and keywords', async () => {
    const { fa, offset, services } = await at(S03, CU, (t) => t.replace('      Cust.MODIFY;\r\n', '      Cust.MODIFY;\r\n      |\r\n'));
    const r = services.completions(fa, offset);
    expect(r.context).toBe('names');
    expect(labels(r.items)).toEqual(expect.arrayContaining(['Cust', 'Customer', 'Text001', 'UpdateSearchName', 'GetName', 'MESSAGE', 'ERROR', 'BEGIN', 'DATABASE']));
    expect(r.items.find((i) => i.label === 'Cust')).toMatchObject({ kind: 'variable', detail: 'Record 50000' });
    expect(r.items.find((i) => i.label === 'GetName')!.detail).toBe('GetName(CustomerNo : Code[20]) : Text[50]');
  });

  it('uses unsaved changes: a local declared in the editor text is offered', async () => {
    const { fa, offset, services } = await at(S03, CU, (t) =>
      t.replace('    PROCEDURE CountBlocked@3() Result : Integer;\r\n    VAR\r\n', '    PROCEDURE CountBlocked@3() Result : Integer;\r\n    VAR\r\n      FreshLocal@1001 : Decimal;\r\n').replace('      Result := Cust.COUNT;', '      Result := Cust.COUNT;\r\n      Fresh|'),
    );
    const r = services.completions(fa, offset);
    expect(r.items.find((i) => i.label === 'FreshLocal')).toMatchObject({ kind: 'variable', detail: 'Decimal' });
    expect(labels(r.items)).toContain('Result'); // return variable
  });

  it('member completion of a record: fields (quoted when needed), table procedures, record methods', async () => {
    const { fa, offset, services } = await at(S03, CU, (t) => t.replace('      Cust.MODIFY;', '      Cust.|'));
    const r = services.completions(fa, offset);
    expect(r.context).toBe('members');
    expect(r.items.find((i) => i.label === 'Search Name')).toMatchObject({ kind: 'field', insertText: '"Search Name"', detail: 'Code50' });
    expect(labels(r.items)).toEqual(expect.arrayContaining(['No.', 'Name', 'Blocked', 'SETRANGE', 'FINDSET', 'IsBlocked']));
  });

  it('option members after ::, for fields and qualified fields', async () => {
    const a = await at(S03, CU, (t) => t.replace("Cust.SETFILTER(Blocked,'<>%1',Cust.Blocked::\" \");", "Cust.SETFILTER(Blocked,'<>%1',Cust.Blocked::|"));
    const r = a.services.completions(a.fa, a.offset);
    expect(r.context).toBe('option-members');
    expect(labels(r.items)).toEqual(['" "', 'Ship', 'Invoice', 'All']);
  });

  it('object names after DATABASE:: and CODEUNIT::', async () => {
    const a = await at(S03, CU, (t) => t.replace('      Cust.MODIFY;', '      Cust.SETRANGE("No.", FORMAT(DATABASE::|'));
    const r = a.services.completions(a.fa, a.offset);
    expect(r.context).toBe('objects');
    expect(r.items.map((i) => i.insertText)).toEqual(['"CW Customer"']);
  });

  it('claims nothing for an unknown receiver or inside strings and comments', async () => {
    const unknown = await at(S03, CU, (t) => t.replace('      Cust.MODIFY;', '      NotDeclared.|'));
    expect(unknown.services.completions(unknown.fa, unknown.offset)).toMatchObject({ items: [], context: 'unknown-receiver' });
    const str = await at(S03, CU, (t) => t.replace("EXIT('');", "EXIT('Cust.|');"));
    expect(str.services.completions(str.fa, str.offset).items).toEqual([]);
    const outside = await at(S03, CU, (t) => t.replace('    Version List=CW1.00;', '    Version List=CW1.00|;'));
    expect(outside.services.completions(outside.fa, outside.offset).context).toBe('none');
  });
});

describe('S08 completion on NAV2009 classic objects', () => {
  it('report data item trigger: implicit record fields and CurrReport', async () => {
    const { fa, offset, services } = await at(S03_CLASSIC, 'Objects/REP50000.TXT', (t) => t.replace('CurrReport.SKIP;', 'CurrReport.SKIP;\r\n                             |'));
    const r = services.completions(fa, offset);
    expect(labels(r.items)).toEqual(expect.arrayContaining(['Name', 'Blocked', 'CurrReport', 'ShowBlocked']));
  });

  it('table field trigger: Rec, xRec and own fields', async () => {
    const { fa, offset, services } = await at(S03_CLASSIC, 'Objects/TAB50000.TXT', (t) => t.replace('"Search Name" := UPPERCASE(Name);', '"Search Name" := UPPERCASE(xRec.|);'));
    const r = services.completions(fa, offset);
    expect(r.context).toBe('members');
    expect(labels(r.items)).toEqual(expect.arrayContaining(['Search Name', 'Name', 'TESTFIELD']));
  });
});

describe('S08 signature help (UX-008)', () => {
  it('shows the user procedure and the active parameter; nothing for built-ins', async () => {
    const a = await at(S03, 'Objects/COD50000.TXT', (t) => t.replace('      Cust.MODIFY;', '      GetName(|'));
    expect(a.services.signature(a.fa, a.offset)).toMatchObject({ label: 'GetName(CustomerNo : Code[20]) : Text[50]', parameters: ['CustomerNo : Code[20]'], activeParameter: 0 });
    const own = await at(S03, 'Objects/COD50000.TXT', (t) => t.replace('UpdateSearchName(Rec);', 'UpdateSearchName(|Rec);'));
    expect(own.services.signature(own.fa, own.offset)!.parameters).toEqual(['VAR Cust : Record 50000']);
    const builtin = await at(S03, 'Objects/COD50000.TXT', (t) => t.replace("Cust.SETFILTER(Blocked,'<>%1'", "Cust.SETFILTER(Blocked,|'<>%1'"));
    expect(builtin.services.signature(builtin.fa, builtin.offset)).toBeUndefined();
  });

  it('works across objects through a codeunit variable', async () => {
    const root = S03;
    const a = await at(root, 'Objects/COD50000.TXT', (t) => t.replace('    VAR\r\n      Customer@', '    VAR\r\n      Self@1999 : Codeunit 50000;\r\n      Customer@').replace('      Cust.MODIFY;', '      Self.GetName(|'));
    expect(a.services.signature(a.fa, a.offset)).toMatchObject({ label: 'GetName(CustomerNo : Code[20]) : Text[50]', activeParameter: 0 });
  });
});

describe('S08 semantic tokens and folding (UX-004, UX-008)', () => {
  it('classifies fields, variables, parameters, procedures and objects', async () => {
    const analysis = await analyzeProject({ root: S03 });
    const fa = analysis.files.find((f) => f.file.relativePath === 'Objects/COD50000.TXT')!;
    const tokens = semanticTokens(fa);
    const lines = fa.file.text.split(/\r\n/);
    const word = (t: { line: number; character: number; length: number }) => lines[t.line].slice(t.character, t.character + t.length);
    const kinds = new Map(tokens.map((t) => [word(t), t.type]));
    expect(kinds.get('"Search Name"') ?? kinds.get('Search Name')).toBe('property');
    expect(tokens.find((t) => word(t) === 'Cust')!.type).toBe('parameter'); // first use: UpdateSearchName parameter
    expect(kinds.get('Customer')).toBe('variable');
    expect(kinds.get('UpdateSearchName')).toBe('function');
    expect(tokens.find((t) => word(t) === 'MODIFY')).toMatchObject({ type: 'method', modifiers: ['defaultLibrary'] });
    for (let i = 1; i < tokens.length; i++) expect(tokens[i].line > tokens[i - 1].line || tokens[i].character > tokens[i - 1].character).toBe(true);
  });

  it('folds the object, sections, procedures and triggers in RTC and classic objects', async () => {
    for (const [root, rel] of [[S03, 'Objects/COD50000.TXT'], [S03_CLASSIC, 'Objects/REP50000.TXT']] as const) {
      const analysis = await analyzeProject({ root });
      const fa = analysis.files.find((f) => f.file.relativePath === rel)!;
      const ranges = foldingRanges(fa);
      const lines = fa.file.text.split(/\r\n/);
      expect(ranges[0].startLine).toBe(0); // whole object
      expect(ranges.some((r) => lines[r.startLine].trimStart().startsWith('CODE'))).toBe(true);
      expect(ranges.every((r) => r.endLine > r.startLine)).toBe(true);
    }
  });
});
