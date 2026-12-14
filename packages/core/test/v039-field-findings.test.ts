import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject, findReferences } from '@cal-workbench/core';

/**
 * 0.3.9: findings of the 0.3.8 run (B9-B11). The examples are the synthetic objects of the test
 * report (IDs 50000-50099, names T, C, Field1, ...), not code from the tested export.
 */

const OP = `  OBJECT-PROPERTIES\n  {\n    Date=01.01.20;\n    Time=12:00:00;\n    Version List=;\n  }\n`;

function project(objects: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v039-'));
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

describe('0.3.9 findings of the 0.3.8 run', () => {
  it('B9: a query column without a name is addressed by a name derived from its DataSource', async () => {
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
               DataSource=Field2;
               MethodType=Totals;
               Method=Sum }

  }
  CODE
  {

    BEGIN
    END.
  }
}
`;
    const a = await analyse({
      'TAB50000.txt': TABLE,
      'QUE50000.txt': query,
      'COD50006.txt': codeunit(
        50006,
        '      Qry@1000 : Query 50000;\n      Dec@1001 : Decimal;',
        '      IF Qry.OPEN THEN\n        WHILE Qry.READ DO BEGIN\n          Dec := Qry.Field_4;\n          Dec := Qry.Sum_Field2;\n          Dec := Qry.Field_5;\n        END;',
      ),
    });
    // since 0.3.10 (B20) an unknown member of a complete query is CAL0121
    expect(found(a, 'COD50006.txt')).toEqual([`CAL0121: 'Field_5' is neither a column nor a procedure of Query 50000 "Q", nor a Query method.`]);
  });

  it('B10: an XMLport table node without VariableName is a record variable named after its table', async () => {
    const xml = `OBJECT XMLport 50000 X
{
${OP}  PROPERTIES
  {
  }
  ELEMENTS
  {
    { [{00000000-0000-0000-0000-000000000001}];  ;Root                ;Element ;Text    }

    { [{00000000-0000-0000-0000-000000000002}];1 ;Elem1               ;Element ;Table   ;
                                                  SourceTable=Table50000;
                                                  Import::OnBeforeInsertRecord=BEGIN
                                                                                 T.Field2 := 1;
                                                                                 T.Field9 := 1;
                                                                               END;
                                                                                }

    { [{00000000-0000-0000-0000-000000000003}];2 ;Attr1               ;Attribute;Field  ;
                                                  DataType=Code;
                                                  SourceField=T::Field1 }

  }
  EVENTS
  {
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
  CODE
  {

    BEGIN
    END.
  }
}
`;
    const a = await analyse({ 'TAB50000.txt': TABLE, 'XML50000.txt': xml });
    expect(found(a, 'XML50000.txt')).toEqual(['CAL0101: \'Field9\' is not a field, procedure or method of Table 50000 "T".']);
  });

  it('B11: triggers of a report request page with SourceTable use its record implicitly', async () => {
    const rep = `OBJECT Report 50000 R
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
      OnOpenPage=BEGIN
                   GET(Field1);
                   SETRECFILTER;
                   TESTFIELD(Field2);
                   TESTFIELD(Field9);
                 END;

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

    BEGIN
    END.
  }
}
`;
    const a = await analyse({ 'TAB50000.txt': TABLE, 'REP50000.txt': rep });
    expect(found(a, 'REP50000.txt')).toEqual(['CAL0101: \'Field9\' is not a field of Table 50000 "T" (argument of TESTFIELD).']);
  });

  it('find references binds released files on demand and only those that look up the object', async () => {
    const root = project({
      'TAB50000.txt': TABLE,
      'COD50001.txt': codeunit(50001, '      Rec@1000 : Record 50000;', '      Rec.Field2 := 1;\n      Rec.MODIFY;'),
      'COD50002.txt': codeunit(50002, '      Txt@1000 : Text[30];', "      Txt := 'x';\n      MESSAGE(Txt);"),
    });
    const a = await analyzeProject({ root, retainSyntax: 'none' });
    expect(a.files.every((f) => !f.bind && !f.parse)).toBe(true);
    expect(a.files.find((f) => f.file.relativePath.endsWith('COD50002.txt'))!.deps).not.toContain('Table:50000');
    const table = a.index.get('Table', 50000)!;
    const field = table.fields.find((f) => f.name === 'Field2')!;
    const refs = findReferences(a, { kind: 'field', object: table, field }, false);
    expect(refs.map((r) => r.uri.replace(/^.*\//, ''))).toEqual(['COD50001.txt']);
  });
  it('B6: argument counts of system functions are checked, also without parentheses', async () => {
    const a = await analyse({
      'TAB50000.txt': TABLE,
      'COD50001.txt': codeunit(
        50001,
        '      Txt@1000 : Text[30];\n      Rec@1001 : Record 50000;',
        '      MESSAGE;\n      Txt := UPPERCASE(Txt,1);\n      Txt := COPYSTR(Txt,1,2,3);\n      Txt := FORMAT(1,2,3,4);\n      IF STRLEN = 0 THEN;\n      Rec.INSERT(TRUE,TRUE,TRUE);\n' +
          "      MESSAGE('%1',Txt);\n      Txt := COPYSTR(Txt,1);\n      Txt := FORMAT(1,0,'<Integer>');\n      IF TODAY = 0D THEN;\n      Rec.INSERT(TRUE);",
      ),
    });
    expect(found(a, 'COD50001.txt')).toEqual([
      'CAL0105: MESSAGE expects at least 1 argument(s), 0 given.',
      'CAL0105: UPPERCASE expects 1 argument(s), 2 given.',
      'CAL0105: COPYSTR expects 2–3 argument(s), 4 given.',
      'CAL0105: FORMAT expects 1–3 argument(s), 4 given.',
      'CAL0105: STRLEN expects 1 argument(s), 0 given.',
      'CAL0105: INSERT expects 0–1 argument(s), 3 given.',
    ]);
  });

  it('B5: the gate-strict preset makes undeclared names errors; the default keeps them warnings', async () => {
    const objects = { 'COD50004.txt': codeunit(50004, '', '      Undeclared1 := 1;\n      NoSuchProc(1);') };
    const severities = (a: Analysis) => a.diagnostics.filter((d) => d.id === 'CAL0116').map((d) => d.severity);
    expect(severities(await analyse(objects))).toEqual(['warning', 'warning']);
    const root = project(objects);
    writeFileSync(
      path.join(root, 'calconfig.json'),
      JSON.stringify({ schemaVersion: 1, target: { version: 'NAV2018', build: null }, sources: { include: ['Objects/**/*.txt'], encoding: 'cp850' }, analysis: { preset: 'gate-strict', enabled: false } }),
    );
    const strict = await analyzeProject({ root });
    expect(strict.loaded.problems).toEqual([]);
    expect(severities(strict)).toEqual(['error', 'error']);
    expect(strict.rules.find((r) => r.id === 'CAL0116')).toMatchObject({ effectiveAction: 'Error', source: 'preset' });
  });

  it('B12: Dialog, File, BigText and stream methods are modelled; the coverage breakdown names the rest', async () => {
    const a = await analyse({
      'COD50008.txt': codeunit(
        50008,
        '      Dlg@1000 : Dialog;\n      Big@1001 : BigText;\n      Ins@1002 : InStream;\n      RecRef@1003 : RecordRef;',
        "      Dlg.OPEN('x');\n      Dlg.UPDATE(1,2);\n      Dlg.CLOSE;\n      Big.ADDTEXT('x');\n      Ins.READTEXT(Big);\n      RecRef.OPEN(18);",
      ),
    });
    expect(a.coverage.unsupportedConstructs).toBe(0);
    expect(a.coverage.breakdown).toEqual({ 'missingExternalMetadata: members of RECORDREF': 1 });
  });

  it('B3: releasing syntax trees (CLI) gives the same diagnostics and coverage as keeping them', async () => {
    const objects = {
      'TAB50000.txt': TABLE,
      'COD50001.txt': codeunit(50001, '      Rec@1000 : Record 50000;', '      Rec.Field9 := 1;\n      Undeclared1 := 2;'),
    };
    const root = project(objects);
    const all = await analyzeProject({ root });
    const none = await analyzeProject({ root, retainSyntax: 'none' });
    expect(none.diagnostics).toEqual(all.diagnostics);
    expect(none.coverage).toEqual(all.coverage);
  });
});
