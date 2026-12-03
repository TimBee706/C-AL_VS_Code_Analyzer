import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject, DeclarationCache, parseExport } from '@cal-workbench/core';

/**
 * 0.3.4: findings of the 0.3.3 run on a large real Navision 4.0 SP3 export.
 * All examples are anonymised minimal reproductions of the affected syntax only.
 */

const OP = `  OBJECT-PROPERTIES\n  {\n    Date=26.11.26;\n    Time=12:00:00;\n  }\n`;

function project(objects: Record<string, string>, analysis: Record<string, unknown> = { enabled: false }): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v034-'));
  mkdirSync(path.join(root, 'Objects'));
  for (const [n, t] of Object.entries(objects)) write(root, n, t);
  writeFileSync(
    path.join(root, 'calconfig.json'),
    JSON.stringify({ schemaVersion: 1, target: { version: 'NAV40SP3', build: null }, sources: { include: ['Objects/**/*.txt'], encoding: 'cp850' }, analysis }),
  );
  return root;
}

function write(root: string, name: string, text: string): void {
  writeFileSync(path.join(root, 'Objects', name), iconv.encode(text.replace(/\r?\n/g, '\r\n'), 'cp850'));
}

const found = (a: Awaited<ReturnType<typeof analyzeProject>>, file?: string) =>
  a.diagnostics.filter((d) => d.severity !== 'info' && (!file || d.file === `Objects/${file}`)).map((d) => `${d.id}: ${d.message}`);

const table = (id: number, fields: string, code = '') => `OBJECT Table ${id} T${id}
{
${OP}  PROPERTIES
  {
  }
  FIELDS
  {
    { 1   ;   ;Code                ;Code10        }
${fields}
  }
  KEYS
  {
    {    ;Code                                    ;Clustered=Yes }
  }
  CODE
  {
${code}
    BEGIN
    END.
  }
}
`;

const codeunit = (id: number, vars: string, body: string, procs = '') => `OBJECT Codeunit ${id} C${id}
{
${OP}  PROPERTIES
  {
    OnRun=BEGIN
${body}
          END;

  }
  CODE
  {
    VAR
${vars}

${procs}
    BEGIN
    END.
  }
}
`;


const REC_TABLE = table(50140, '    { 2   ;   ;Blocked             ;Boolean       }\n    { 3   ;   ;Totaling            ;Text250       }\n    { 4   ;   ;Amount              ;Decimal       }\n    { 5   ;   ;Date Filter         ;Date          ;FieldClass=FlowFilter }\n    { 6   ;   ;Picture             ;BLOB          }');


const form = (id: number, props: string, code = '', vars = '') => `OBJECT Form ${id} F${id}
{
${OP}  PROPERTIES
  {
    Width=8000;
    Height=6000;
    SourceTable=Table50140;
${props}
  }
  CONTROLS
  {
  }
  CODE
  {
    VAR
${vars || '      Dummy@1000 : Integer;'}

${code}
    BEGIN
    END.
  }
}
`;

const report = (id: number, varName: string, code: string) => `OBJECT Report ${id} R${id}
{
${OP}  PROPERTIES
  {
  }
  DATAITEMS
  {
    { PROPERTIES
      {
        DataItemTable=Table50140;
        DataItemVarName=${varName};
        OnAfterGetRecord=BEGIN
${code}
                         END;

      }
      SECTIONS
      {
      }
       }
  }
  REQUESTFORM
  {
    PROPERTIES
    {
    }
    CONTROLS
    {
    }
  }
  CODE
  {
    VAR
      Line4@1000 : Record 50140;

    BEGIN
    END.
  }
}
`;



describe('0.3.4 findings of the 0.3.3 run', () => {
  it('CAL0118: an option member named like a number is a name, not an ordinal', async () => {
    const root = project({
      'COD50180.TXT': codeunit(
        50180,
        "      Factor@1000 : 'None,1,1000,1000000';\n      Kind@1001 : 'A,B,C';",
        '            IF Factor = Factor::"1000" THEN;\n            IF Factor = Factor::"1000000" THEN;\n            IF Kind = Kind::"7" THEN;',
      ),
    });
    const a = await analyzeProject({ root });
    expect(found(a, 'COD50180.TXT')).toEqual([expect.stringMatching(/^CAL0118: Option ordinal 7 is beyond the OptionString/)]);
  });

  it('CAL0118: an unquoted number after :: stays a syntax error', async () => {
    const root = project({ 'COD50181.TXT': codeunit(50181, "      Kind@1000 : 'A,B,C';", '            IF Kind = Kind::7 THEN;') });
    const a = await analyzeProject({ root });
    const ids = new Set(found(a, 'COD50181.TXT').map((f) => f.slice(0, 7)));
    expect([...ids]).toEqual(['CAL0010']);
  });

  it('CAL0105: in a codeunit with TableNo an own procedure wins over a method or procedure of Rec', async () => {
    const tab = table(50182, '    { 2   ;   ;Blocked             ;Boolean       }', '    PROCEDURE GetItem@1(ItemNo@1000 : Code[20];VariantCode@1001 : Code[10]);\n    BEGIN\n    END;\n');
    const cu = `OBJECT Codeunit 50183 C
{
${OP}  PROPERTIES
  {
    TableNo=50182;
    OnRun=VAR
            Other@1000 : Record 50182;
          BEGIN
            Reset(Other);
            GetItem(Code);
            IF Blocked THEN;
          END;

  }
  CODE
  {

    LOCAL PROCEDURE Reset@1(VAR R@1000 : Record 50182);
    BEGIN
    END;

    LOCAL PROCEDURE GetItem@2(ItemNo@1000 : Code[20]);
    BEGIN
    END;

    BEGIN
    END.
  }
}
`;
    const a = await analyzeProject({ root: project({ 'TAB50182.TXT': tab, 'COD50183.TXT': cu }) });
    expect(found(a, 'COD50183.TXT')).toEqual([]);
  });

  it('reports: a name in no data item table is CAL0116; a field of another data item stays info', async () => {
    const rep = `OBJECT Report 50184 R
{
${OP}  PROPERTIES
  {
  }
  DATAITEMS
  {
    { PROPERTIES
      {
        DataItemTable=Table50140;
      }
      SECTIONS
      {
      }
       }
  }
  REQUESTFORM
  {
    PROPERTIES
    {
    }
    CONTROLS
    {
    }
  }
  CODE
  {

    PROCEDURE P@1();
    BEGIN
      IF Blocked THEN;
      IF "Serial Nox" = '' THEN;
    END;

    BEGIN
    END.
  }
}
`;
    const a = await analyzeProject({ root: project({ 'TAB50140.TXT': REC_TABLE, 'REP50184.TXT': rep }) });
    expect(found(a, 'REP50184.TXT')).toEqual([expect.stringMatching(/^CAL0116: 'Serial Nox' is not declared .* of Report 50184/)]);
    expect(a.diagnostics.filter((d) => d.file === 'Objects/REP50184.TXT' && d.id === 'CAL9001').map((d) => d.message.slice(0, 9))).toEqual(["'Blocked'"]);
  });

  it('pages without SourceTable: an undeclared name is CAL0116', async () => {
    const page = `OBJECT Page 50185 P
{
${OP}  PROPERTIES
  {
    OnQueryClosePage=BEGIN
                       EXIT(CloseActionx IN [ACTION::OK]);
                     END;

  }
  CONTROLS
  {
  }
  CODE
  {

    BEGIN
    END.
  }
}
`;
    const a = await analyzeProject({ root: project({ 'PAG50185.TXT': page }) });
    expect(found(a, 'PAG50185.TXT').filter((f) => !f.startsWith('CAL0011'))).toEqual([expect.stringMatching(/^CAL0116: 'CloseActionx' is not declared .* of Page 50185/)]);
  });

  it('CalcFormula FIELD() filter finds a field whose name has two blanks', async () => {
    const t = table(
      50186,
      '    { 2   ;   ;Contact  No.        ;Code20        }\n    { 3   ;   ;Total               ;Decimal       ;FieldClass=FlowField;\n                                                   CalcFormula=Sum(T50140.Amount WHERE (Totaling=FIELD(Contact  No.))) }',
    );
    const a = await analyzeProject({ root: project({ 'TAB50140.TXT': REC_TABLE, 'TAB50186.TXT': t }) });
    expect(found(a, 'TAB50186.TXT')).toEqual([]);
  });

  it('assignment to a procedure with a VAR parameter names the reason', async () => {
    const root = project({
      'COD50187.TXT': codeunit(50187, '      X@1000 : Integer;', '            X := 1;', '    PROCEDURE SetRec@1(VAR R@1000 : Record 50140);\n    BEGIN\n    END;\n'),
      'COD50188.TXT': codeunit(50188, '      C@1000 : Codeunit 50187;\n      R@1001 : Record 50140;', '            C.SetRec := R;'),
      'TAB50140.TXT': REC_TABLE,
    });
    const a = await analyzeProject({ root });
    expect(a.diagnostics.find((d) => d.file === 'Objects/COD50188.TXT' && d.id === 'CAL9001')?.message).toMatch(/^Assignment to procedure 'SetRec': its only parameter 'R' is VAR\./);
  });
});
