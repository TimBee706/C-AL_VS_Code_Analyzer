import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject, DeclarationCache, parseExport } from '@cal-workbench/core';

/**
 * 0.3: false positives and gaps found on a large real Navision 4.0 SP3 export (5270 objects).
 * All examples are anonymised minimal reproductions of the affected syntax only.
 */

const OP = `  OBJECT-PROPERTIES\n  {\n    Date=26.11.26;\n    Time=12:00:00;\n  }\n`;

function project(objects: Record<string, string>, analysis: Record<string, unknown> = { enabled: false }): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v03-'));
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

describe('0.3 false positives (A1–A9)', () => {
  it('A1: an empty RDLDATA block is valid and the report is parsed', () => {
    const r = parseExport(`OBJECT Report 50101 R
{
${OP}  PROPERTIES
  {
  }
  DATAITEMS
  {
  }
  CODE
  {

    BEGIN
    END.
  }
  RDLDATA
  {
  }
}
`);
    expect(r.diagnostics).toEqual([]);
    expect(r.objects).toHaveLength(1);
  });

  it('A2: A[i][j] is the same as A[i,j]; A[i][j] on Text elements indexes a character', async () => {
    const root = project({
      'COD50110.TXT': codeunit(
        50110,
        '      Caption@1000 : ARRAY [200,20] OF Text[250];\n      Names@1001 : ARRAY [10] OF Text[30];\n      C@1002 : Char;',
        "            Caption[1][2] := 'x';\n            Caption[1,2] := Caption[3][4];\n            C := Names[1][2];",
      ),
    });
    expect(found(await analyzeProject({ root }))).toEqual([]);
  });

  it('A2: wrong index counts are still reported', async () => {
    const root = project({
      'COD50111.TXT': codeunit(50111, '      Caption@1000 : ARRAY [200,20] OF Text[250];\n      I@1001 : Integer;', "            Caption[1] := 'x';\n            I[1] := 0;"),
    });
    expect(found(await analyzeProject({ root }))).toEqual([
      'CAL0111: Array has 2 dimension(s) but 1 index(es) are given.',
      'CAL0111: A value of type INTEGER cannot be indexed.',
    ]);
  });

  it('A3: an export id on the return value (with and without a name) is valid', async () => {
    const root = project({
      'COD50112.TXT': codeunit(
        50112,
        '      T@1000 : Text[30];',
        "            T := Convert('a');\n            T := FORMAT(Named);",
        `    PROCEDURE Convert@1150001(_String@1150001 : Text[1024]) @1150000 : Text[1024];
    BEGIN
      EXIT(_String);
    END;

    PROCEDURE Named@1150002() Result@1150003 : Integer;
    BEGIN
      Result := 1;
    END;
`,
      ),
    });
    const a = await analyzeProject({ root });
    expect(found(a)).toEqual([]);
    expect(a.coverage.extractionGaps).toBe(0);
  });

  it('A4/A5: field names may contain "=" and are quoted in [ ] when they contain special characters', async () => {
    const root = project({
      'TAB50113.TXT': table(
        50113,
        `    { 30  ;   ;[DELETEALL;]        ;Boolean       ;CaptionML=[DEU=Alle löschen;
                                                              ENU=Delete all] }
    { 106 ;   ;Check = TRUE        ;Boolean       ;CaptionML=ENU=Check }`,
        `    PROCEDURE Reset@1();
    BEGIN
      DELETEALL;
      IF "Check = TRUE" THEN
        "DELETEALL;" := FALSE;
    END;
`,
      ),
      'COD50114.TXT': codeunit(50114, '      Setup@1000 : Record 50113;', '            Setup."Check = TRUE" := TRUE;\n            Setup.NoSuchField := TRUE;'),
    });
    const a = await analyzeProject({ root });
    expect(found(a, 'TAB50113.TXT')).toEqual([]);
    // the table is indexed again, so a wrong field name is reported instead of silently skipped
    expect(found(a, 'COD50114.TXT')).toEqual(['CAL0101: \'NoSuchField\' is not a field, procedure or method of Table 50113 "T50113".']);
  });

  it('A6: forms with MenuItems=MENUITEMS (brace on the next, deeply indented line) parse', () => {
    const r = parseExport(`OBJECT Form 50115 F
{
${OP}  PROPERTIES
  {
    Width=9790;
    Height=6710;
  }
  CONTROLS
  {
    { 1   ;MenuButton   ;4400 ;7480 ;1980 ;550  ;HorzGlue=Right;
                                                 CaptionML=[DEU=&Funktion;
                                                            ENU=F&unctions];
                                                 MenuItems=MENUITEMS
                                                 {
                                                   { 2      ;1   ;Action    ;
                                                                  CaptionML=ENU=Test;
                                                                  OnAction=BEGIN
                                                                             MESSAGE('x');
                                                                           END;
                                                                            }
                                                   { 3      ;1   ;Separator  }
                                                 }
                                                  }
  }
  CODE
  {

    BEGIN
    END.
  }
}
`);
    expect(r.diagnostics).toEqual([]);
  });

  it('A7: inside WITH, the record method wins over an own procedure of the same name', async () => {
    const root = project({
      'TAB50116.TXT': table(50116, ''),
      'COD50117.TXT': codeunit(
        50117,
        '      Rec@1000 : Record 50116;',
        "            WITH Rec DO\n              SETFILTER(Code,'%1','A');",
        `    PROCEDURE SetFilter@1(F@1000 : Text[30]);
    BEGIN
    END;
`,
      ),
    });
    expect(found(await analyzeProject({ root }))).toEqual([]);
  });

  it('A9: a blank option member is addressed by its ordinal (Type::"3")', async () => {
    const root = project({
      'TAB50118.TXT': table(50118, '    { 5   ;   ;Type                ;Option        ;OptionString=[ ,Account,Item,,Asset] }'),
      'COD50119.TXT': codeunit(50119, '      R@1000 : Record 50118;', '            R.Type := R.Type::"3";\n            R.Type := R.Type::Item;\n            R.Type := R.Type::"2";'),
    });
    // "2" is "Item", not blank: still an error
    expect(found(await analyzeProject({ root }))).toEqual(["CAL0107: '2' is not an option of Option ( ,Account,Item,,Asset)."]);
  });
});

describe('0.3 new checks (L2–L5)', () => {
  it('L2: fields of modelled system tables (Object, Field, Integer, Date, AllObj) are checked', async () => {
    const root = project({
      'COD50120.TXT': codeunit(
        50120,
        '      Obj@1000 : Record 2000000001;\n      Fld@1001 : Record 2000000041;\n      Int@1002 : Record Integer;\n      Sess@1003 : Record 2000000009;',
        "            Obj.SETRANGE(Type,Obj.Type::Table);\n            Obj.SETRANGE(ID,1,100);\n            Fld.SETRANGE(FieldName,'Name');\n            Int.SETRANGE(Number,1,10);\n            Obj.NoSuchField := 1;\n            Obj.ID := 'abc';\n            Sess.Anything := 1;",
      ),
    });
    expect(found(await analyzeProject({ root }))).toEqual([
      'CAL0101: \'NoSuchField\' is not a field, procedure or method of Table 2000000001 "Object".',
      'CAL0108: A string value cannot be assigned to INTEGER.',
    ]);
  });

  it('L3: duplicate field numbers, field names, variables and procedures (CAL0113)', async () => {
    const root = project({
      'TAB50121.TXT': table(
        50121,
        '    { 1   ;   ;Other               ;Code10        }\n    { 2   ;   ;Code                ;Code10        }',
        `    VAR
      X@1000 : Integer;
      x@1001 : Integer;

    PROCEDURE P@1(A@1000 : Integer);
    VAR
      A@1001 : Integer;
    BEGIN
    END;

    PROCEDURE p@2();
    BEGIN
    END;
`,
      ),
      // clean counterpart: shadowing a global with a local is allowed
      'COD50122.TXT': codeunit(50122, '      X@1000 : Integer;', '            X := 1;', `    PROCEDURE P@1();\n    VAR\n      X@1000 : Integer;\n    BEGIN\n      X := 2;\n    END;\n`),
    });
    const a = await analyzeProject({ root });
    expect(found(a, 'TAB50121.TXT')).toEqual([
      'CAL0113: Field number 1 is used twice in Table 50121.',
      "CAL0113: Field name 'Code' is used twice in Table 50121.",
      "CAL0113: Global variable 'x' is declared twice.",
      "CAL0113: 'A' is declared twice in procedure 'P' (parameters, local variables and return value share one scope).",
      "CAL0113: Procedure 'p' is declared twice.",
    ]);
    expect(found(a, 'COD50122.TXT')).toEqual([]);
  });

  it('L4: CalcFormula target, field and WHERE filter fields are checked like TableRelation', async () => {
    const root = project({
      'TAB50123.TXT': table(50123, '    { 2   ;   ;Customer No.        ;Code20        }\n    { 3   ;   ;Amount              ;Decimal       }'),
      'TAB50124.TXT': table(
        50124,
        `    { 2   ;   ;No.                 ;Code20        }
    { 10  ;   ;Balance             ;Decimal       ;FieldClass=FlowField;
                                                   CalcFormula=Sum(T50123.Amount WHERE (Customer No.=FIELD(No.))) }
    { 11  ;   ;Wrong               ;Decimal       ;FieldClass=FlowField;
                                                   CalcFormula=-Sum(T50123.Amount WHERE (Customer Nme=FIELD(No.))) }
    { 12  ;   ;Has Entries         ;Boolean       ;FieldClass=FlowField;
                                                   CalcFormula=Exist(T50123 WHERE (Customer No.=FIELD(Nr.))) }`,
      ),
    });
    expect(found(await analyzeProject({ root }), 'TAB50124.TXT')).toEqual([
      'CAL0101: \'Customer Nme\' is not a field of Table 50123 "T50123" (CalcFormula filter).',
      'CAL0101: \'Nr.\' is not a field of Table 50124 "T50124" (CalcFormula FIELD filter).',
    ]);
  });

  it('L5: a procedure without return value used as a value; literal arguments of the wrong type', async () => {
    const root = project({
      'COD50125.TXT': codeunit(
        50125,
        '      N@1000 : Integer;',
        "            IF Check THEN;\n            N := Check;\n            Check;\n            Take('txt');\n            Take(1);\n            N := Count;",
        `    PROCEDURE Check@1();
    BEGIN
    END;

    PROCEDURE Take@2(I@1000 : Integer);
    BEGIN
    END;

    PROCEDURE Count@3() : Integer;
    BEGIN
      EXIT(1);
    END;
`,
      ),
    });
    expect(found(await analyzeProject({ root }))).toEqual([
      "CAL0114: Procedure 'Check' has no return value and cannot be used in an expression.",
      "CAL0114: Procedure 'Check' has no return value and cannot be used in an expression.",
      "CAL0108: A string value cannot be passed to parameter 'I' of type INTEGER.",
    ]);
  });
});

describe('0.3 typos in names (L1)', () => {
  it('an undeclared name one edit away from a declared one is an error (CAL0115); other unknown names are CAL0116', async () => {
    const root = project({
      'COD50128.TXT': codeunit(
        50128,
        '      ObjectType2@1000 : Integer;\n      Customer2@1001 : Integer;',
        '            ObjectType3 := 1;\n            CheckTokenz;\n            ObjectType2 := SOMEADDONFUNCTION(1);\n            Customer2 := 1;',
        `    PROCEDURE CheckTokens@1();
    BEGIN
    END;
`,
      ),
    });
    const a = await analyzeProject({ root });
    expect(found(a)).toEqual([
      "CAL0115: 'ObjectType3' is not declared. Did you mean 'ObjectType2'?",
      "CAL0115: 'CheckTokenz' is not declared. Did you mean 'CheckTokens'?",
      "CAL0116: 'SOMEADDONFUNCTION' is not declared as a variable, parameter or procedure of Codeunit 50128. " +
        'If it is a system function the platform model does not know, add it to platform.functions in calconfig.json.',
    ]);
    expect(a.diagnostics.filter((d) => d.id === 'CAL9001')).toEqual([]);
  });

  it('CAL0116 only in a safe scope: platform.functions, WITH on a record outside the export or on a system table stay quiet', async () => {
    const root = project({
      'COD50129.TXT': codeunit(
        50129,
        '      Ext@1000 : Record 50999;\n      Sys@1001 : Record 2000000026;\n      N@1002 : Integer;',
        '            N := ADDONFN(1);\n            WITH Ext DO\n              N := SomeField;\n            WITH Sys DO\n              N := OtherField;',
      ),
      'TAB50130.TXT': table(50130, '', `    PROCEDURE P@1();
    BEGIN
      Undeclared := 1;
    END;
`),
    });
    const cfgPath = path.join(root, 'calconfig.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.platform = { functions: ['ADDONFN'] };
    writeFileSync(cfgPath, JSON.stringify(cfg));
    const a = await analyzeProject({ root });
    expect(found(a, 'COD50129.TXT').filter((m) => !m.startsWith('CAL0102'))).toEqual([]);
    expect(a.diagnostics.filter((d) => d.file === 'Objects/COD50129.TXT' && d.id === 'CAL9001').map((d) => d.message)).toEqual([
      expect.stringContaining('OtherField'),
    ]);
    expect(found(a, 'TAB50130.TXT')).toEqual([expect.stringMatching(/^CAL0116: 'Undeclared' is not declared .* of Table 50130\./)]);
  });
});

describe('0.3 message quality', () => {
  it('an empty file is reported with CAL0003; a UTF-8 BOM is named in CAL0008', async () => {
    const root = project({ 'EMPTY.TXT': '' });
    writeFileSync(path.join(root, 'Objects', 'BOM.TXT'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(codeunit(50126, '      T@1000 : Text[30];', "            T := '€';"), 'utf8')]));
    const a = await analyzeProject({ root });
    expect(a.diagnostics.filter((d) => d.file === 'Objects/EMPTY.TXT').map((d) => d.id)).toEqual(['CAL0003']);
    const bom = a.diagnostics.filter((d) => d.file === 'Objects/BOM.TXT');
    expect(bom.find((d) => d.id === 'CAL0008')?.message).toContain('byte order mark');
    // the euro sign has no CP850 code: converting the file would lose it
    expect(bom.find((d) => d.id === 'CAL0006')?.message).toContain('U+20AC');
  });

  it('C/SIDE placeholder names (Form181) are resolved to ids: one message format per object', async () => {
    const root = project({
      'TAB50127.TXT': table(50127, '', '').replace('  PROPERTIES\n  {\n  }', '  PROPERTIES\n  {\n    LookupFormID=Form181;\n    DrillDownFormID=Form8703;\n  }'),
    });
    const msgs = found(await analyzeProject({ root })).filter((m) => m.startsWith('CAL0102'));
    expect(msgs.every((m) => /^CAL0102: Form \d+ \(/.test(m))).toBe(true);
  });
});

describe('0.3 result reuse in the declaration cache', () => {
  it('reuses the results of unchanged files while declarations stay the same, and re-checks on a declaration change', async () => {
    const root = project({
      'COD50130.TXT': codeunit(50130, '      X@1000 : Integer;', '            X := 1;', '    PROCEDURE Api@1(A@1000 : Integer);\n    BEGIN\n    END;\n'),
      'COD50131.TXT': codeunit(50131, '      C@1000 : Codeunit 50130;', '            C.Api(1);'),
    });
    const run = async () => {
      const cache = DeclarationCache.load(root, '.calbuild', 'cp850');
      const a = await analyzeProject({ root, declarationCache: cache });
      cache.save();
      return a;
    };
    expect(found(await run())).toEqual([]);
    // body edit in the callee: the caller keeps its (clean) result
    write(root, 'COD50130.TXT', codeunit(50130, '      X@1000 : Integer;', '            X := 2;', '    PROCEDURE Api@1(A@1000 : Integer);\n    BEGIN\n    END;\n'));
    expect(found(await run())).toEqual([]);
    // signature change in the callee: the unchanged caller must be checked again
    write(root, 'COD50130.TXT', codeunit(50130, '      X@1000 : Integer;', '            X := 2;', '    PROCEDURE Api@1();\n    BEGIN\n    END;\n'));
    expect(found(await run(), 'COD50131.TXT')).toEqual(["CAL0105: procedure 'Api' expects 0 argument(s), 1 given."]);
    // and a warm run returns the same findings from the cache
    const again = await run();
    expect(found(again, 'COD50131.TXT')).toEqual(["CAL0105: procedure 'Api' expects 0 argument(s), 1 given."]);
    expect(again.coverage.filesParsed).toBe(2);
  });
});
