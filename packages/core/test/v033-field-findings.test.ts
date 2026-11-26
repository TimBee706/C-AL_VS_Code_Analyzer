import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject, DeclarationCache, parseExport } from '@cal-workbench/core';

/**
 * 0.3.3: findings of the 0.3.2 run on a large real Navision 4.0 SP3 export.
 * All examples are anonymised minimal reproductions of the affected syntax only.
 */

const OP = `  OBJECT-PROPERTIES\n  {\n    Date=26.11.26;\n    Time=12:00:00;\n  }\n`;

function project(objects: Record<string, string>, analysis: Record<string, unknown> = { enabled: false }): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v033-'));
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


describe('0.3.3 findings of the 0.3.2 run', () => {
  it('forms: CloseAction in OnQueryCloseForm/Page, arguments on a receiver of unknown type, unknown names stay info', async () => {
    const f = form(
      50170,
      `    OnQueryCloseForm=BEGIN
                       IF CloseAction = ACTION::LookupOK THEN
                         EXIT(TRUE);
                     END;

    OnOpenForm=BEGIN
                 CurrForm.Matrix.MatrixRec.SETFILTER("Period Start",'%1..',WORKDATE);
                 UnknownHelper;
               END;
`,
    );
    const a = await analyzeProject({ root: project({ 'TAB50140.TXT': REC_TABLE, 'FOR50170.TXT': f }) });
    expect(found(a, 'FOR50170.TXT')).toEqual([]);
    expect(a.diagnostics.filter((d) => d.file === 'Objects/FOR50170.TXT' && d.id === 'CAL9001').map((d) => d.message.slice(0, 16))).toEqual(["'UnknownHelper' "]);
  });

  it('forms: a probable typo is still a CAL0115 warning', async () => {
    const f = form(50171, `    OnOpenForm=BEGIN
                 Counterx := 1;
               END;
`, '', '      Counter@1000 : Integer;');
    const a = await analyzeProject({ root: project({ 'TAB50140.TXT': REC_TABLE, 'FOR50171.TXT': f }) });
    expect(found(a, 'FOR50171.TXT')).toEqual(["CAL0115: 'Counterx' is not declared. Did you mean 'Counter'?"]);
  });

  it('codeunit with TableNo: Rec and its fields are visible in every procedure (FIELDCAPTION)', async () => {
    const cu = `OBJECT Codeunit 50172 C
{
${OP}  PROPERTIES
  {
    TableNo=50140;
    OnRun=BEGIN
            Check;
          END;

  }
  CODE
  {

    PROCEDURE Check@1();
    BEGIN
      IF Blocked THEN
        ERROR('%1 %2',FIELDCAPTION(Blocked),Rec.Code);
      TESTFIELD(Amount);
      Undeclared := 1;
    END;

    BEGIN
    END.
  }
}
`;
    const a = await analyzeProject({ root: project({ 'TAB50140.TXT': REC_TABLE, 'COD50172.TXT': cu }) });
    expect(found(a, 'COD50172.TXT')).toEqual([expect.stringMatching(/^CAL0116: 'Undeclared' is not declared .* of Codeunit 50172/)]);
  });

  it('option variables: ordinal beyond the OptionString is CAL0118', async () => {
    const root = project({
      'COD50173.TXT': codeunit(50173, "      Kind@1000 : 'A,B,C';", '            IF Kind = Kind::C THEN;\n            IF Kind = Kind::"3" THEN;'),
    });
    const a = await analyzeProject({ root });
    expect(found(a, 'COD50173.TXT')).toEqual([expect.stringMatching(/^CAL0118: Option ordinal 3 is beyond the OptionString/)]);
  });

  it('parse: ]] inside a bracketed value is an escaped ]', () => {
    const t = table(50174, '    { 2   ;   ;Chars               ;Text100       ;InitValue=[a[\\]]b;c}];\n                                                   Description=x }\n    { 3   ;   ;Next                ;Integer       }');
    const r = parseExport(t);
    expect(r.diagnostics).toEqual([]);
    const fields = r.objects[0].sections.find((s) => s.kind === 'fields')!.fields!;
    expect(fields.map((f) => f.name)).toEqual(['Code', 'Chars', 'Next']);
  });
});

describe('0.3.3 answers to the open questions', () => {
  it('L-Form: classic menu items { ID=n; ... OnPush=... } are bound (typo found)', async () => {
    const f = `OBJECT Form 50175 F
{
${OP}  PROPERTIES
  {
    Width=8000;
    Height=6000;
    SourceTable=Table50140;
  }
  CONTROLS
  {
    { 1   ;MenuButton   ;2500 ;200  ;2200 ;550  ;CaptionML=[DEU=F&unktionen;
                                                            ENU=F&unctions];
                                                 Menu=MENUITEMS
                                                 {
                                                   { ID=2;
                                                     CaptionML=[DEU=Setzen;
                                                                ENU=Set];
                                                     OnPush=BEGIN
                                                              Counterx := 1;
                                                            END;
                                                             }
                                                   { ID=3;
                                                     MenuItemType=Separator }
                                                   { ID=4;
                                                     Ellipsis=Yes;
                                                     OnPush=VAR
                                                              Other@1000 : Record 50140;
                                                            BEGIN
                                                              CurrForm.SETSELECTIONFILTER(Other);
                                                              Other.Blockedz := TRUE;
                                                            END;
                                                             }
                                                 }
                                                  }
  }
  CODE
  {
    VAR
      Counter@1000 : Integer;

    BEGIN
    END.
  }
}
`;
    const a = await analyzeProject({ root: project({ 'TAB50140.TXT': REC_TABLE, 'FOR50175.TXT': f }) });
    expect(found(a, 'FOR50175.TXT')).toEqual([
      "CAL0115: 'Counterx' is not declared. Did you mean 'Counter'?",
      expect.stringMatching(/^CAL0101: 'Blockedz' is not a field/),
    ]);
  });

  it('RDLDATA terminated by END_OF_RDLDatA (mixed case, as C/SIDE writes it) parses', () => {
    const rep = `OBJECT Report 50176 R
{
${OP}  PROPERTIES
  {
  }
  DATAITEMS
  {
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

    BEGIN
    END.
  }
  RDLDATA
  {
    <?xml version="1.0" encoding="utf-8"?><Report><Code>Public Function F(ByVal V As Decimal)    Return VEnd Function</Code></Report>
    END_OF_RDLDatA
  }
}
`;
    expect(parseExport(rep).diagnostics).toEqual([]);
  });

  it('a BLOB field named like its data item: Picture.HASVALUE is the field (no CAL0101)', async () => {
    const root = project({ 'TAB50140.TXT': REC_TABLE, 'REP50177.TXT': report(50177, 'Picture', '                           CALCFIELDS(Picture);\n                           IF Picture.HASVALUE THEN;\n                           IF Picture.FIND(\'-\') THEN;') });
    const a = await analyzeProject({ root });
    expect(found(a, 'REP50177.TXT')).toEqual([]);
  });
});
