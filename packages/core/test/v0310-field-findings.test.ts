import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject } from '@cal-workbench/core';

/**
 * 0.3.10: findings of the 0.3.9 run (B7, B20). The examples are the synthetic objects of the test
 * report (IDs 50000-50099, names T, C, Field1, ...), not code from the tested export.
 */

const OP = `  OBJECT-PROPERTIES\n  {\n    Date=01.01.20;\n    Time=12:00:00;\n    Version List=;\n  }\n`;

function project(objects: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v0310-'));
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

const QUERY = `OBJECT Query 50000 Q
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
               DataSource=Field2;
               Method=Sum }

  }
  CODE
  {

    BEGIN
    END.
  }
}
`;

describe('0.3.10 findings of the 0.3.9 run', () => {
  it('B7: incompatible types in arguments, assignments and comparisons, methods on simple types', async () => {
    const a = await analyse({
      'TAB50000.txt': TABLE,
      'COD50002.txt': codeunit(50002, '      Txt@1000 : Text[30];', '      Proc2(Txt);', '\n    PROCEDURE Proc2@2(Rec@1000 : Record 50000);\n    BEGIN\n    END;\n\n'),
      'COD50003.txt': codeunit(
        50003,
        '      Rec@1000 : Record 50000;\n      Txt@1001 : Text[30];\n      Flag@1002 : Boolean;',
        '      Txt := Rec;\n      Flag.FINDSET;\n      IF Rec.Field1 = TRUE THEN;\n      Flag := COPYSTR(Txt,1,1);',
      ),
    });
    expect(found(a, 'COD50002.txt')).toEqual(["CAL0119: A value of type TEXT[30] cannot be passed to parameter 'Rec' of type Record 50000."]);
    expect(found(a, 'COD50003.txt')).toEqual([
      'CAL0119: A value of type Record 50000 cannot be assigned to TEXT[30].',
      "CAL0120: 'FINDSET' cannot be called on a value of type BOOLEAN; this type has no methods.",
      // since 0.3.11 (B22) simple-type pairs are an unconfirmed info
      'CAL0122: A value of type CODE[20] is probably not comparable with a value of type BOOLEAN (unconfirmed conversion rule).',
      'CAL0122: A value of type TEXT is probably not assigned to BOOLEAN (unconfirmed conversion rule).',
    ]);
  });

  it('B7: valid conversions stay silent', async () => {
    const a = await analyse({
      'TAB50000.txt': TABLE,
      'COD50010.txt': codeunit(
        50010,
        [
          '      Rec@1000 : Record 50000;',
          '      Rec2@1001 : Record 50000;',
          '      Txt@1002 : Text[30];',
          '      Cd@1003 : Code[20];',
          '      Int@1004 : Integer;',
          '      Dec@1005 : Decimal;',
          '      Flag@1006 : Boolean;',
          '      D@1007 : Date;',
          '      T@1008 : Time;',
          '      DT@1009 : DateTime;',
          '      Ch@1010 : Char;',
          '      V@1011 : Variant;',
          "      Opt@1012 : 'A,B';",
        ].join('\n'),
        [
          '      Cd := Txt;',
          '      Txt := Cd;',
          '      Txt := Ch;',
          '      Int := Ch;',
          '      Dec := Int;',
          '      Int := Rec.Field2;',
          '      Int := Rec.Field3;',
          '      Opt := Int;',
          '      Txt := FORMAT(Int);',
          '      Int := STRLEN(Txt);',
          '      D := TODAY;',
          '      T := TIME;',
          '      DT := CREATEDATETIME(D,T);',
          '      DT := CURRENTDATETIME;',
          '      Flag := Rec.ISEMPTY;',
          '      Flag := Rec.FINDFIRST;',
          '      Int := Rec.COUNT;',
          '      Rec2 := Rec;',
          '      V := Rec;',
          '      Proc2(Rec);',
          '      IF Rec.Field2 = 1 THEN;',
          '      IF Flag = FALSE THEN;',
          '      IF Rec.FINDSET THEN;',
          '      IF D = 0D THEN;',
          '      IF Txt = Cd THEN;',
        ].join('\n'),
        '\n    PROCEDURE Proc2@2(VAR R@1000 : Record 50000);\n    BEGIN\n    END;\n\n',
      ),
    });
    expect(found(a, 'COD50010.txt')).toEqual([]);
  });

  it('B20: an unknown member of a query with known columns is a warning', async () => {
    const a = await analyse({
      'TAB50000.txt': TABLE,
      'QUE50000.txt': QUERY,
      'COD50006.txt': codeunit(
        50006,
        '      Qry@1000 : Query 50000;\n      Dec@1001 : Decimal;',
        '      IF Qry.OPEN THEN\n        WHILE Qry.READ DO BEGIN\n          Dec := Qry.Field_4;\n          Dec := Qry.Sum_Field2;\n          Dec := Qry.Field_9;\n          Dec := Qry.Totally_Unknown;\n        END;',
      ),
    });
    expect(found(a, 'COD50006.txt')).toEqual([
      `CAL0121: 'Field_9' is neither a column nor a procedure of Query 50000 "Q", nor a Query method.`,
      `CAL0121: 'Totally_Unknown' is neither a column nor a procedure of Query 50000 "Q", nor a Query method.`,
    ]);
  });
  it('B11: global procedures of a report use the request page SourceTable as implicit record', async () => {
    const report = `OBJECT Report 50000 R
{
${OP}  PROPERTIES
  {
    ProcessingOnly=Yes;
  }
  DATASET
  {
  }
  REQUESTPAGE
  {
    PROPERTIES
    {
      SourceTable=Table50000;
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

    PROCEDURE Proc1@1();
    BEGIN
      GET(Field1);
      SETRECFILTER;
      TESTFIELD(Field2);
    END;

    BEGIN
    END.
  }
}
`;
    const a = await analyse({ 'TAB50000.txt': TABLE, 'REP50000.txt': report });
    expect(found(a, 'REP50000.txt')).toEqual([]);
    const b = await analyse({ 'TAB50000.txt': TABLE, 'REP50000.txt': report.replace('TESTFIELD(Field2);', 'TESTFIELD(Field9);') });
    expect(found(b, 'REP50000.txt')).toEqual([`CAL0101: 'Field9' is not a field of Table 50000 "T" (argument of TESTFIELD).`]);
  });
});
