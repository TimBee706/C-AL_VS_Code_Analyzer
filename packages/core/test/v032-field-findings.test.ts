import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject, DeclarationCache, parseExport } from '@cal-workbench/core';

/**
 * 0.3.2: findings of the 0.3.1 run on a large real Navision 4.0 SP3 export.
 * All examples are anonymised minimal reproductions of the affected syntax only.
 */

const OP = `  OBJECT-PROPERTIES\n  {\n    Date=26.11.26;\n    Time=12:00:00;\n  }\n`;

function project(objects: Record<string, string>, analysis: Record<string, unknown> = { enabled: false }): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v032-'));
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


describe('0.3.2 findings of the 0.3.1 run', () => {
  it('system-table options: localised names and ordinals are accepted, unknown names are a CAL0117 warning', async () => {
    const root = project({
      'COD50160.TXT': codeunit(
        50160,
        '      Calendar@1000 : Record 2000000007;\n      Obj@1001 : Record 2000000001;',
        '            Calendar.SETRANGE("Period Type",Calendar."Period Type"::Jahr);\n            Calendar.SETRANGE("Period Type",Calendar."Period Type"::Month);\n' +
          '            IF Obj.Type = Obj.Type::"9" THEN;\n            IF Calendar."Period Type" = Calendar."Period Type"::Xyz THEN;',
      ),
    });
    const a = await analyzeProject({ root });
    expect(a.diagnostics.filter((d) => d.file === 'Objects/COD50160.TXT' && d.severity !== 'info').map((d) => `${d.severity} ${d.id} ${d.message.slice(0, 50)}`)).toEqual([
      'warning CAL0117 \'Xyz\' is not a known option of Date."Period Type" ',
    ]);
  });

  it('an ordinal of a blank member is accepted; beyond the OptionString it is a CAL0118 warning (0.3.3)', async () => {
    const t = table(50161, '    { 2   ;   ;Kind                ;Option        ;OptionString=[ ,Customer,Vendor,Bar Code] }', '    PROCEDURE P@1();\n    BEGIN\n      IF Kind = Kind::"0" THEN;\n      IF Kind = Kind::"4" THEN;\n      IF Kind = Kind::Vendorx THEN;\n    END;\n');
    const a = await analyzeProject({ root: project({ 'TAB50161.TXT': t }) });
    expect(found(a, 'TAB50161.TXT')).toEqual([expect.stringMatching(/^CAL0118: Option ordinal 4 is beyond the OptionString/), expect.stringMatching(/^CAL0107: 'Vendorx' is not an option/)]);
  });

  it('E04c: typos in report code are found again when a data item is on a system table', async () => {
    const rep = `OBJECT Report 50162 R
{
${OP}  PROPERTIES
  {
  }
  DATAITEMS
  {
    { PROPERTIES
      {
        DataItemTable=Table2000000026;
        OnAfterGetRecord=BEGIN
                           PeilDate1 := 0D;
                           PeilDate9 := 0D;
                           IF Integer.Number > 1 THEN;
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
      PeilDate1@1000 : Date;

    BEGIN
    END.
  }
}
`;
    const a = await analyzeProject({ root: project({ 'REP50162.TXT': rep }) });
    expect(found(a, 'REP50162.TXT')).toEqual(["CAL0115: 'PeilDate9' is not declared. Did you mean 'PeilDate1'?"]);
  });

  it('DIALOG./SYSTEM. functions, trigger parameters (Steps, Which) and arguments of unknown methods', async () => {
    const form = `OBJECT Form 50163 F
{
${OP}  PROPERTIES
  {
    Width=8000;
    Height=6000;
    SourceTable=Table50140;
    OnFindRecord=BEGIN
                   EXIT(FIND(Which));
                 END;

    OnNextRecord=BEGIN
                   EXIT(NEXT(Steps));
                 END;

    OnAfterGetRecord=BEGIN
                       IF DIALOG.CONFIRM('x') THEN;
                       IF SYSTEM.ENVIRON('x') = '' THEN;
                       "Insert Datex" := TODAY;
                       R.SETCURRENTKEYS(Code,Blocked);
                     END;

  }
  CONTROLS
  {
  }
  CODE
  {
    VAR
      R@1000 : Record 50140;

    BEGIN
    END.
  }
}
`;
    const a = await analyzeProject({ root: project({ 'TAB50140.TXT': REC_TABLE, 'FOR50163.TXT': form }) });
    // 0.3.4: a name in no possible record of the form is CAL0116 again
    expect(found(a, 'FOR50163.TXT')).toEqual([
      expect.stringMatching(/^CAL0116: 'Insert Datex' is not declared .* of Form 50163/),
      expect.stringMatching(/^CAL0101: 'SETCURRENTKEYS' is not a field, procedure or method/),
    ]);
  });

  it('messages: duplicate object id, field names with two blanks', async () => {
    const dup = codeunit(50164, '      X@1000 : Integer;', '            X := 1;');
    const root = project({
      'COD50164.TXT': dup,
      'COD50164B.TXT': dup,
      'COD50165.TXT': codeunit(50165, '      C@1000 : Codeunit 50164;', '            X := 1;').replace('      X := 1', '      X := 1'),
      'TAB50140.TXT': REC_TABLE,
      'TAB50166.TXT': table(
        50166,
        '    { 2   ;   ;Total               ;Decimal       ;FieldClass=FlowField;\n                                                   CalcFormula=Sum(T50140.Amount WHERE (Totaling=FIELD(Contact  No.))) }',
      ),
    });
    const a = await analyzeProject({ root });
    expect(a.diagnostics.find((d) => d.file === 'Objects/COD50165.TXT' && d.id === 'CAL0102')?.message).toMatch(/^Codeunit 50164 has a duplicate object id \(Objects\/COD50164\.TXT, Objects\/COD50164B\.TXT\)/);
    expect(a.diagnostics.find((d) => d.file === 'Objects/TAB50166.TXT' && d.id === 'CAL0101')?.message).toMatch(/^'Contact  No\.' is not a field/);
  });
});
