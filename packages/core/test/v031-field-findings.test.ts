import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject, DeclarationCache, parseExport } from '@cal-workbench/core';

/**
 * 0.3.1: false positives found by the 0.3.0 run on a large real Navision 4.0 SP3 export.
 * All examples are anonymised minimal reproductions of the affected syntax only.
 */

const OP = `  OBJECT-PROPERTIES\n  {\n    Date=26.11.26;\n    Time=12:00:00;\n  }\n`;

function project(objects: Record<string, string>, analysis: Record<string, unknown> = { enabled: false }): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v031-'));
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

describe('0.3.1 false positives (N1–N6)', () => {
  it('N1a: ACTION::LookupOK and ACTION::OK are system options', async () => {
    const root = project({
      'TAB50140.TXT': REC_TABLE,
      'COD50141.TXT': codeunit(
        50141,
        '      R@1000 : Record 50140;',
        '            IF FORM.RUNMODAL(0,R) = ACTION::LookupOK THEN;\n            IF FORM.RUNMODAL(0,R) <> ACTION::OK THEN;',
      ),
    });
    const a = await analyzeProject({ root });
    expect(found(a, 'COD50141.TXT')).toEqual([]);
  });

  it('N1b: classic variant/stream functions are known; new 0.3 checks are warnings that do not fail the gate', async () => {
    const root = project({
      'COD50142.TXT': codeunit(
        50142,
        '      D@1000 : Date;\n      T@1001 : Time;\n      V@1002 : Variant;',
        '            D := VARIANT2DATE(V);\n            T := VARIANT2TIME(V);\n            V := DATI2VARIANT(D,T);\n            NotDeclared := 1;',
      ),
    });
    const a = await analyzeProject({ root });
    expect(a.diagnostics.filter((d) => d.file === 'Objects/COD50142.TXT' && d.severity !== 'info').map((d) => `${d.severity} ${d.id}`)).toEqual(['warning CAL0116']);
  });

  it('N1c: in OnRun of a codeunit with TableNo, fields and methods of Rec are visible unqualified', async () => {
    const cu = codeunit(50143, '      X@1000 : Integer;', '            TESTFIELD(Blocked,FALSE);\n            VALIDATE(Amount,1);\n            MODIFY;\n            Rec.Blocked := TRUE;').replace(
      '  PROPERTIES\n  {\n    OnRun',
      '  PROPERTIES\n  {\n    TableNo=50140;\n    OnRun',
    );
    const root = project({ 'TAB50140.TXT': REC_TABLE, 'COD50143.TXT': cu });
    const a = await analyzeProject({ root });
    expect(found(a, 'COD50143.TXT')).toEqual([]);
  });

  it('N2: DataItemVarName= of a classic report declares the data item variable', async () => {
    const root = project({
      'TAB50140.TXT': REC_TABLE,
      'REP50144.TXT': report(50144, 'Line2', '                           Line2.Blocked := TRUE;\n                           Line4.Blocked := Line2.Blocked;'),
    });
    const a = await analyzeProject({ root });
    expect(found(a, 'REP50144.TXT')).toEqual([]);
  });

  it('N3: FIELD(FILTER(x)) and FIELD(UPPERLIMIT(x)) in CalcFormula check the field x', async () => {
    const t = table(
      50145,
      '    { 2   ;   ;Totaling            ;Text250       }\n    { 3   ;   ;Date Filter         ;Date          ;FieldClass=FlowFilter }\n' +
        '    { 4   ;   ;Balance             ;Decimal       ;FieldClass=FlowField;\n                                                   CalcFormula=Sum(T50140.Amount WHERE (Totaling=FIELD(FILTER(Totaling)),\n                                                                                        Date Filter=FIELD(UPPERLIMIT(Date Filter)))) }\n' +
        '    { 5   ;   ;Wrong               ;Decimal       ;FieldClass=FlowField;\n                                                   CalcFormula=Sum(T50140.Amount WHERE (Totaling=FIELD(FILTER(NoSuchField)))) }',
    );
    const root = project({ 'TAB50140.TXT': REC_TABLE, 'TAB50145.TXT': t });
    const a = await analyzeProject({ root });
    expect(found(a, 'TAB50145.TXT')).toEqual([expect.stringMatching(/^CAL0101: 'NoSuchField' is not a field of Table 50145/)]);
  });

  it('N4: assigning to a procedure of a codeunit variable gives one coverage note, no errors', async () => {
    const root = project({
      'COD50146.TXT': codeunit(
        50146,
        '      X@1000 : Integer;',
        '            X := 1;',
        `    PROCEDURE BarSize@1(NewValue@1000 : Integer);
    BEGIN
    END;
`,
      ),
      'COD50147.TXT': codeunit(50147, '      Progressbar@1000 : Codeunit 50146;', '            Progressbar.BarSize := 50;'),
    });
    const a = await analyzeProject({ root });
    const own = a.diagnostics.filter((d) => d.file === 'Objects/COD50147.TXT');
    expect(own.map((d) => d.id)).toEqual(['CAL9001']);
  });

  it('A2: a row of a two-dimensional array is passed to an ARRAY parameter', async () => {
    const root = project({
      'COD50148.TXT': codeunit(
        50148,
        '      Addr@1000 : ARRAY [3,8] OF Text[90];\n      Col@1001 : Integer;',
        '            Fill(Addr[Col]);',
        `    PROCEDURE Fill@1(VAR A@1000 : ARRAY [8] OF Text[90]);
    BEGIN
    END;
`,
      ),
    });
    expect(found(await analyzeProject({ root }), 'COD50148.TXT')).toEqual([]);
  });

  it('N6 (guard): BLOB field methods (HASVALUE, EXPORT, IMPORT, CREATEINSTREAM) are not record members', async () => {
    const root = project({
      'TAB50140.TXT': REC_TABLE,
      'COD50149.TXT': codeunit(
        50149,
        '      R@1000 : Record 50140;\n      S@1001 : InStream;',
        "            R.CALCFIELDS(Picture);\n            IF R.Picture.HASVALUE THEN\n              R.Picture.EXPORT('x');\n            R.Picture.IMPORT('x');\n            R.Picture.CREATEINSTREAM(S);\n            WITH R DO\n              IF Picture.HASVALUE THEN;",
      ),
    });
    expect(found(await analyzeProject({ root }), 'COD50149.TXT')).toEqual([]);
  });

  it('N5: a bracketed InitValue that itself contains brackets is parsed', () => {
    const t = table(50150, '    { 2   ;   ;Chars               ;Text100       ;InitValue=[!"#$%&\'()*+,-./:;<=>?@[\\]^_{|}~] }\n    { 3   ;   ;Next                ;Integer       }');
    const r = parseExport(t);
    expect(r.diagnostics).toEqual([]);
  });
});

