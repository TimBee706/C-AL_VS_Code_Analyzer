import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject, parseExport } from '@cal-workbench/core';

/**
 * 0.3.6: findings of the 0.3.5 run on the same large NAV 2016–2018 export.
 * All examples are anonymised minimal reproductions of the affected syntax only.
 */

const OP = `  OBJECT-PROPERTIES\n  {\n    Date=01.12.26;\n    Time=12:00:00;\n  }\n`;

function project(objects: Record<string, string>, analysis: Record<string, unknown> = { enabled: false }, encoding = 'cp850'): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v036-'));
  mkdirSync(path.join(root, 'Objects'));
  for (const [n, t] of Object.entries(objects)) writeFileSync(path.join(root, 'Objects', n), iconv.encode(t.replace(/\r?\n/g, '\r\n'), encoding));
  writeFileSync(
    path.join(root, 'calconfig.json'),
    JSON.stringify({ schemaVersion: 1, target: { version: 'NAV2018', build: null }, sources: { include: ['Objects/**/*.txt'], encoding: 'cp850' }, analysis }),
  );
  return root;
}

type Analysis = Awaited<ReturnType<typeof analyzeProject>>;
const found = (a: Analysis, file?: string, withInfo = false) =>
  a.diagnostics.filter((d) => (withInfo || d.severity !== 'info') && (!file || d.file === `Objects/${file}`)).map((d) => `${d.id}: ${d.message}`);

const TABLE = `OBJECT Table 50000 Repro Table
{
${OP}  PROPERTIES
  {
  }
  FIELDS
  {
    { 1   ;   ;Code                ;Code20        }
    { 2   ;   ;Name                ;Text30        }
    { 3   ;   ;Status              ;Option        ;OptionString=A,B }
  }
  KEYS
  {
    {    ;Code                                    ;Clustered=Yes }
  }
  CODE
  {

    PROCEDURE AutofillQty@2(X@1000 : Integer);
    BEGIN
    END;

    BEGIN
    END.
  }
}
`;

const codeunit = (id: number, vars: string, body: string, code = '') => `OBJECT Codeunit ${id} C${id}
{
${OP}  PROPERTIES
  {
    OnRun=VAR
${vars}
          BEGIN
${body}
          END;

  }
  CODE
  {
${code}
    BEGIN
    END.
  }
}
`;

const QUERY = `OBJECT Query 50000 Repro Query
{
${OP}  PROPERTIES
  {
  }
  ELEMENTS
  {
    { 1   ;    ;DataItem;                    ;
               DataItemTable=Table50000 }

    { 2   ;1   ;Column  ;Code                ;
               DataSource=Code }

  }
  CODE
  {

    BEGIN
    END.
  }
}
`;

const analyse = (objects: Record<string, string>) => analyzeProject({ root: project({ 'TAB50000.txt': TABLE, ...objects }) });

describe('0.3.6: findings of the 0.3.5 run', () => {
  it('N1: system functions HASTABLECONNECTION, CHANGEUSERPASSWORD, DATABASE.USERSECURITYID, COPYCOMPANY', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(
        50001,
        '            Ok@1000 : Boolean;\n            Sid@1001 : GUID;',
        [
          "            Ok := HASTABLECONNECTION(TABLECONNECTIONTYPE::CRM,'X');",
          "            CHANGEUSERPASSWORD('a','b');",
          "            SETUSERPASSWORD(Sid,'b');",
          '            Sid := DATABASE.USERSECURITYID;',
          "            COPYCOMPANY('A','New');",
        ].join('\n'),
      ),
    });
    expect(found(a, 'COD50001.txt')).toEqual([]);
  });

  it('N2: the quoted argument of Rec."SECURITYFILTERING"(...) is no undeclared name', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(50001, '            Rec1@1000 : Record 50000;', '            Rec1."SECURITYFILTERING"("SECURITYFILTERING");'),
    });
    expect(found(a, 'COD50001.txt')).toEqual([]);
  });

  it('N3: the fallback to the system function checks its argument count', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(
        50001,
        '            Txt@1000 : Text;',
        '            Clear(Txt);\n            Clear(Txt,1);\n            Clear(Txt,1,2);',
        '    LOCAL PROCEDURE Clear@1(Rec@1000 : Text;Other@1001 : Integer);\n    BEGIN\n    END;\n',
      ),
    });
    expect(found(a, 'COD50001.txt')).toEqual(["CAL0105: procedure 'Clear' expects 2 argument(s), 3 given."]);
  });

  it('N4: a missing field reported as CAL0101 is not reported again unqualified as CAL0116', async () => {
    const cu = codeunit(50001, '            Cmp2@1000 : Record 50000;', '            Cmp2."Missing Fld" := "Missing Fld";').replace('  PROPERTIES\n  {\n', '  PROPERTIES\n  {\n    TableNo=50000;\n');
    const a = await analyse({ 'COD50001.txt': cu });
    expect(found(a, 'COD50001.txt')).toEqual([`CAL0101: 'Missing Fld' is not a field, procedure or method of Table 50000 "Repro Table".`]);
  });

  it('N7: query triggers use their columns with SETFILTER and SETRANGE', async () => {
    const q = QUERY.replace(
      '  PROPERTIES\n  {\n  }',
      "  PROPERTIES\n  {\n    OnBeforeOpen=BEGIN\n                   SETFILTER(Code,'A*');\n                   SETRANGE(Code,'A');\n                 END;\n\n  }",
    );
    const a = await analyse({ 'QUE50000.txt': q });
    expect(found(a, 'QUE50000.txt', true)).toEqual([]);
  });

  it('CAL0114 on a Try… procedure without [TryFunction] points at the missing attribute', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(50001, '            X@1000 : Integer;', '            IF NOT TryCreateX THEN\n              EXIT;', '    LOCAL PROCEDURE TryCreateX@2();\n    BEGIN\n    END;\n'),
    });
    expect(found(a, 'COD50001.txt')).toEqual([
      "CAL0114: Procedure 'TryCreateX' has no return value and cannot be used in an expression. Its name suggests a [TryFunction]: check whether the attribute is missing in the export or in the original object.",
    ]);
  });
  it('N8 (0.3.8): the Try hint needs a word boundary after "Try" (Tryout, Trying get no hint)', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(50001, '            X@1000 : Integer;', '            IF NOT Tryout THEN\n              EXIT;\n            IF NOT Try_Post THEN\n              EXIT;', '    LOCAL PROCEDURE Tryout@2();\n    BEGIN\n    END;\n\n    LOCAL PROCEDURE Try_Post@3();\n    BEGIN\n    END;\n'),
    });
    expect(found(a, 'COD50001.txt')).toEqual([
      "CAL0114: Procedure 'Tryout' has no return value and cannot be used in an expression.",
      "CAL0114: Procedure 'Try_Post' has no return value and cannot be used in an expression. Its name suggests a [TryFunction]: check whether the attribute is missing in the export or in the original object.",
    ]);
  });
});
