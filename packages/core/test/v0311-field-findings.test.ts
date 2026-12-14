import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject } from '@cal-workbench/core';

/**
 * 0.3.11: findings of the 0.3.10 run (B20-B22). The examples are the synthetic objects of the test
 * report (IDs 50000-50099, names T, C, Field1, ...), not code from the tested export.
 */

const OP = `  OBJECT-PROPERTIES\n  {\n    Date=01.01.20;\n    Time=12:00:00;\n    Version List=;\n  }\n`;

function project(objects: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v0311-'));
  mkdirSync(path.join(root, 'Objects'));
  for (const [n, t] of Object.entries(objects)) writeFileSync(path.join(root, 'Objects', n), iconv.encode(t.replace(/\r?\n/g, '\r\n'), 'cp850'));
  writeFileSync(
    path.join(root, 'calconfig.json'),
    JSON.stringify({ schemaVersion: 1, target: { version: 'NAV2018', build: null }, sources: { include: ['Objects/**/*.txt'], encoding: 'cp850' }, analysis: { enabled: false } }),
  );
  return root;
}

type Analysis = Awaited<ReturnType<typeof analyzeProject>>;
const found = (a: Analysis, file: string) => a.diagnostics.filter((d) => d.file === `Objects/${file}`).map((d) => `${d.id}: ${d.message}`);

const TABLE = `OBJECT Table 50000 T
{
${OP}  PROPERTIES
  {
  }
  FIELDS
  {
    { 1   ;   ;Field1              ;Code20        }
    { 2   ;   ;Field2              ;Integer       }
    { 3   ;   ;Field3              ;Option        ;OptionString=A,B,C }
    { 4   ;   ;Field 4             ;Decimal       }
  }
  KEYS
  {
    {    ;Field1                                  ;Clustered=Yes }
  }
  CODE
  {

    BEGIN
    END.
  }
}
`;

const codeunit = (id: number, vars: string, body: string, procs = '') => `OBJECT Codeunit ${id} C
{
${OP}  PROPERTIES
  {
    OnRun=BEGIN
          END;

  }
  CODE
  {

    PROCEDURE Proc1@1();
${vars ? `    VAR\n${vars}\n` : ''}    BEGIN
${body}
    END;
${procs}
    BEGIN
    END.
  }
}
`;

const analyse = (objects: Record<string, string>) => analyzeProject({ root: project(objects) });

const T50001 = TABLE.replace('OBJECT Table 50000 T', 'OBJECT Table 50001 Field 4');

describe('0.3.11 findings of the 0.3.10 run', () => {
  it('B21: in a data item trigger a field of the current record wins over a data item of the same name', async () => {
    const report = (stmt: string) => `OBJECT Report 50000 R
{
${OP}  PROPERTIES
  {
    ProcessingOnly=Yes;
  }
  DATASET
  {
    { 1   ;    ;DataItem;                    ;
               DataItemTable=Table50000;
               OnAfterGetRecord=BEGIN
                                  ${stmt}
                                END;
                                 }

    { 2   ;    ;DataItem;                    ;
               DataItemTable=Table50001 }

  }
  REQUESTPAGE
  {
    PROPERTIES
    {
    }
    CONTROLS
    {
    }
  }
  LABELS
  {
  }
  CODE
  {
    VAR
      Dec@1001 : Decimal;
      Txt@1002 : Text[30];

    BEGIN
    END.
  }
}
`;
    const a = await analyse({ 'TAB50000.txt': TABLE, 'TAB50001.txt': T50001, 'REP50000.txt': report('Dec := "Field 4"; IF NOT ("Field 4" = Dec) THEN Dec := 0;') });
    expect(found(a, 'REP50000.txt')).toEqual([]);
    // a data item that is really assigned is still reported
    const b = await analyse({ 'TAB50000.txt': TABLE, 'TAB50001.txt': T50001, 'REP50000.txt': report('Txt := Table50000;').replace('DataItemTable=Table50000;', 'DataItemTable=Table50000;\n               DataItemVarName=Table50000;') });
    expect(found(b, 'REP50000.txt').filter((d) => d.startsWith('CAL0119'))).toHaveLength(1);
  });

  it('B22: numbers, dates and Booleans assigned to Text/Code are not reported; other simple pairs are an info', async () => {
    const a = await analyse({
      'TAB50000.txt': TABLE,
      'COD50001.txt': codeunit(
        50001,
        '      Rec@1000 : Record 50000;\n      Cod@1001 : Code[20];\n      Int@1002 : Integer;\n      Txt@1003 : Text[30];\n      D@1004 : Date;',
        '      Cod := Int;\n      Rec.Field1 := Int;\n      Txt := D;\n      Int := Rec.Field1;',
      ),
    });
    expect(found(a, 'COD50001.txt')).toEqual(['CAL0122: A value of type CODE[20] is probably not assigned to INTEGER (unconfirmed conversion rule).']);
  });
  it('B20: unnamed query columns whose derived names differ only in special characters are ambiguous', async () => {
    const table = TABLE.replace("    { 4   ;   ;Field 4             ;Decimal       }", "    { 4   ;   ;Field 4             ;Decimal       }\n    { 5   ;   ;Field-4             ;Decimal       }");
    const query = `OBJECT Query 50000 Q
{
${OP}  PROPERTIES
  {
  }
  ELEMENTS
  {
    { 1   ;    ;DataItem;                    ;
               DataItemTable=Table50000 }

    { 2   ;1   ;Column  ;                    ;
               DataSource=Field 4 }

    { 3   ;1   ;Column  ;                    ;
               DataSource=Field-4 }

    { 4   ;1   ;Column  ;                    ;
               DataSource=Field2 }

  }
  CODE
  {

    BEGIN
    END.
  }
}
`;
    const a = await analyse({
      'TAB50000.txt': table,
      'QUE50000.txt': query,
      'COD50002.txt': codeunit(50002, '      Qry@1000 : Query 50000;\n      Dec@1001 : Decimal;', '      IF Qry.OPEN THEN\n        WHILE Qry.READ DO BEGIN\n          Dec := Qry.Field_4;\n          Dec := Qry.Field2;\n        END;'),
    });
    expect(found(a, 'COD50002.txt')).toEqual([
      `CAL0121: 'Field_4' matches more than one unnamed column of Query 50000 "Q" (names derived from DataSource); give the columns a name.`,
    ]);
  });
});
