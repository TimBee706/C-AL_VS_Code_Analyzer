import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject, parseExport } from '@cal-workbench/core';
import { sortDiagnostics } from '../src/analyzers/diagnostics';

/**
 * 0.3.5: findings of the 0.3.4 run on a large NAV 2016–2018 export (9100 objects).
 * All examples are anonymised minimal reproductions of the affected syntax only.
 */

const OP = `  OBJECT-PROPERTIES\n  {\n    Date=01.12.26;\n    Time=12:00:00;\n  }\n`;

function project(objects: Record<string, string>, analysis: Record<string, unknown> = { enabled: false }, encoding = 'cp850'): string {
  const root = mkdtempSync(path.join(tmpdir(), 'calwb-v035-'));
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

const analyse = (objects: Record<string, string>, analysis?: Record<string, unknown>) => analyzeProject({ root: project({ 'TAB50000.txt': TABLE, ...objects }, analysis) });

describe('0.3.5 P1: implicit return values, platform model, implicit declarations', () => {
  it('[TryFunction] returns a Boolean implicitly (CAL0114)', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(
        50001,
        '            Rec1@1000 : Record 50000;',
        '            IF TryDo(Rec1) THEN;\n            IF NOT TryDo(Rec1) THEN\n              EXIT;',
        '    [TryFunction]\n    LOCAL PROCEDURE TryDo@2(VAR Rec1@1000 : Record 50000);\n    BEGIN\n    END;\n',
      ),
    });
    expect(found(a, 'COD50001.txt')).toEqual([]);
  });

  it('system option types, DEBUGGER, BREAK and SETASCENDING are known; "SECURITYFILTERING" quoted', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(
        50001,
        '            Rec1@1000 : Record 50000;\n            IsClientType@1001 : Boolean;\n            Enc@1002 : Integer;',
        [
          '            IF CURRENTCLIENTTYPE IN [CLIENTTYPE::Tablet,CLIENTTYPE::Phone] THEN;',
          '            IsClientType := CURRENTCLIENTTYPE = CLIENTTYPE::Web;',
          '            Enc := TEXTENCODING::UTF8;',
          '            IF DEBUGGER.ISACTIVE THEN;',
          '            IF REPORT.DEFAULTLAYOUT(1) = DEFAULTLAYOUT::RDLC THEN;',
          '            Rec1.SETASCENDING(Code,TRUE);',
          '            Rec1."SECURITYFILTERING"(SECURITYFILTER::Filtered);',
          '            REPEAT',
          '              BREAK;',
          '            UNTIL TRUE;',
          '            IF SID(USERID) = \'\' THEN;',
        ].join('\n'),
      ),
    });
    expect(found(a, 'COD50001.txt')).toEqual([]);
  });

  it('an unknown name before :: suggests platform.functions for option types, without a typo guess', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(50001, '            IsClientTyp@1001 : Integer;', '            IsClientTyp := CLIENTTYP::Web;'),
    });
    const msgs = found(a, 'COD50001.txt');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatch(/^CAL0116: 'CLIENTTYP' .*system option type \(CLIENTTYP::Member\)/);
  });

  it('query columns are arguments of SETRANGE, SETFILTER and COLUMNCAPTION and members after READ', async () => {
    const a = await analyse({
      'QUE50000.txt': QUERY,
      'COD50001.txt': codeunit(
        50001,
        '            Qry@1000 : Query 50000;\n            Txt@1001 : Text;\n            Node@1002 : Integer;',
        "            Qry.SETRANGE(Code,'A');\n            Qry.SETFILTER(Code,'A*');\n            Txt := Qry.COLUMNCAPTION(Code);\n            WHILE Qry.READ DO\n              Txt := Qry.Code;",
      ),
    });
    expect(found(a, 'COD50001.txt', true)).toEqual([]);
  });

  it('XMLport VariableName names the record variable of a node', async () => {
    const xml = `OBJECT XMLport 50000 Repro XMLport
{
${OP}  PROPERTIES
  {
    OnPreXMLport=BEGIN
                   TempVendor.RESET;
                   TempVendor.Code := 'A';
                   TempVendor.Nme := 'A';
                 END;

  }
  ELEMENTS
  {
    { [{11111111-2222-3333-4444-555555555555}];  ;root                ;Element ;Text     }

    { [{11111111-2222-3333-4444-555555555556}];1 ;item                ;Element ;Table   ;
                                                  VariableName=TempVendor;
                                                  SourceTable=Table50000;
                                                  Temporary=Yes }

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
    VAR
      TempVendor2@1005 : TEMPORARY Record 50000;

    BEGIN
    END.
  }
}
`;
    const a = await analyse({ 'XML50000.txt': xml });
    expect(found(a, 'XML50000.txt')).toEqual([`CAL0101: 'Nme' is not a field, procedure or method of Table 50000 "Repro Table".`]);
  });

  it('OnControlAddIn has the parameters Index and Data', async () => {
    const page = `OBJECT Page 50000 Repro Page
{
${OP}  PROPERTIES
  {
    SourceTable=Table50000;
  }
  CONTROLS
  {
    { 1   ;0   ;Container ;
                ContainerType=ContentArea }

    { 2   ;1   ;Field     ;
                SourceExpr=Code;
                OnControlAddIn=BEGIN
                                 IF Index = 0 THEN
                                   MESSAGE(Data);
                               END;
                                }

  }
  CODE
  {

    BEGIN
    END.
  }
}
`;
    const a = await analyse({ 'PAG50000.txt': page });
    expect(found(a, 'PAG50000.txt', true)).toEqual([]);
  });

  it('a report data item with an empty name column is named like its table', async () => {
    const report = `OBJECT Report 50000 Repro Report
{
${OP}  PROPERTIES
  {
  }
  DATASET
  {
    { 1   ;    ;DataItem;                    ;
               DataItemTable=Table50000;
               OnAfterGetRecord=BEGIN
                                  IF "Repro Table".Nme = '' THEN;
                                END;
                                 }

    { 2   ;1   ;Column  ;Code_Item           ;
               SourceExpr=Code }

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

    LOCAL PROCEDURE X@1();
    BEGIN
      "Repro Table".FINDFIRST;
      "Repro Table".Nme := '';
    END;

    BEGIN
    END.
  }
  RDLDATA
  {
  }
}
`;
    const a = await analyse({ 'REP50000.txt': report });
    expect(found(a, 'REP50000.txt')).toEqual([
      `CAL0101: 'Nme' is not a field, procedure or method of Table 50000 "Repro Table".`,
      `CAL0101: 'Nme' is not a field, procedure or method of Table 50000 "Repro Table".`,
    ]);
  });
});

describe('0.3.5 P1: parser', () => {
  const vars = [
    '            Rec1@1000 : Record 50000;',
    "            Node@1001 : DotNet \"'System.Xml'.System.Xml.XmlNode\";",
    "            Dt@1002 : DotNet \"'mscorlib'.System.DateTime\";",
    "            Kind@1003 : DotNet \"'mscorlib'.System.DateTimeKind\";",
    '            Counter@1004 : Integer;',
  ].join('\n');

  it('FOREACH, comparisons inside IN [...] and keyword members such as DateTimeKind.Local parse', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(
        50001,
        vars,
        [
          '            FOREACH Node IN Node.ChildNodes DO BEGIN',
          '              Counter := Counter + 1;',
          '            END;',
          "            IF TRUE IN [Rec1.Code = 'A',Rec1.Name = 'B'] THEN;",
          '            Dt := Dt.DateTime(Dt.Ticks,Kind.Local);',
          '            Counter := Countr;',
        ].join('\n'),
      ),
    });
    // the typo after the new constructs is still found: the rest of the trigger is analysed
    expect(found(a, 'COD50001.txt')).toEqual(["CAL0115: 'Countr' is not declared. Did you mean 'Counter'?"]);
  });

  it('an empty ; line at the end of a VAR block is accepted', async () => {
    const a = await analyse({ 'COD50001.txt': codeunit(50001, '            Counter@1004 : Integer;', '            Counter := 1;', '    VAR\n      Glob@1000 : Integer;\n      ;\n') });
    expect(found(a, 'COD50001.txt')).toEqual([]);
  });

  it('a syntax error is reported once per statement; the next statements are still analysed', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(50001, '            Counter@1004 : Integer;', '            Counter := (1 + ;\n            Counter := 2 3 4 5;\n            Counter := Countr;'),
    });
    const msgs = found(a, 'COD50001.txt');
    expect(msgs.filter((m) => m.startsWith('CAL0010'))).toHaveLength(2);
    expect(msgs).toContain("CAL0115: 'Countr' is not declared. Did you mean 'Counter'?");
  });

  it('LOCAL as a member name does not end the trigger', () => {
    const text = codeunit(50001, "            Kind@1003 : DotNet \"'mscorlib'.System.DateTimeKind\";\n            X@1004 : Integer;", '            X := Kind.Local;\n            X := 1;');
    expect(parseExport(text).diagnostics).toEqual([]);
  });
});

describe('0.3.5 P2: arity fallback, export structure, CC0002', () => {
  it('an own procedure named like a system function does not hide it with another argument count', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(50001, '            Txt@1000 : Text;', "            CLEAR(Txt);\n            Clear;\n            Clear();", '    LOCAL PROCEDURE Clear@4();\n    BEGIN\n    END;\n'),
    });
    expect(found(a, 'COD50001.txt')).toEqual([]);
    // the call with an argument is the system function, the calls without are the own procedure
    const fa = a.files.find((f) => f.file.relativePath === 'Objects/COD50001.txt')!;
    const refs = fa.bind!.references.filter((r) => /^clear$/i.test(fa.file.text.slice(r.start, r.end)));
    // declaration, CLEAR(Txt) → system function, Clear; and Clear() → own procedure
    expect(refs.map((r) => r.target.kind).sort()).toEqual(['builtin', 'procedure', 'procedure', 'procedure']);
  });

  it('a page procedure named like a source table procedure: the call with its arguments goes to the table', async () => {
    const page = `OBJECT Page 50000 Repro Page
{
${OP}  PROPERTIES
  {
    SourceTable=Table50000;
  }
  CONTROLS
  {
  }
  CODE
  {

    LOCAL PROCEDURE AutofillQty@1();
    BEGIN
      AutofillQty(1);
    END;

    BEGIN
    END.
  }
}
`;
    const a = await analyse({ 'PAG50000.txt': page });
    expect(found(a, 'PAG50000.txt')).toEqual([]);
  });

  it('a wrong argument count is not followed by CAL0106/CAL0108 on the remaining arguments; "An integer"', async () => {
    const a = await analyse({
      'COD50001.txt': codeunit(
        50001,
        '            Txt@1000 : Text;',
        "            P(1, 'x', 3);\n            Q(5);",
        '    LOCAL PROCEDURE P@4(VAR A@1000 : Integer; B@1001 : Integer);\n    BEGIN\n    END;\n\n    LOCAL PROCEDURE Q@5(T@1000 : Text);\n    BEGIN\n    END;\n',
      ),
    });
    expect(found(a, 'COD50001.txt')).toEqual([
      "CAL0105: procedure 'P' expects 2 argument(s), 3 given.",
      "CAL0108: An integer value cannot be passed to parameter 'T' of type TEXT.",
    ]);
  });

  it('CAL0001: ]] in a bracketed field name, a key row without fields, an object header in brackets', () => {
    const table = TABLE.replace('    { 3   ;   ;Status ', '    { 15  ;   ;[p_tag[alpha]]{0}]  ;Text30        }\n    { 3   ;   ;Status ').replace(
      '    {    ;Code                                    ;Clustered=Yes }',
      '    {    ;Code                                    ;Clustered=Yes }\n    { No ;                                         }',
    );
    const t = parseExport(table);
    expect(t.diagnostics).toEqual([]);
    const fields = t.objects[0].sections.find((s) => s.kind === 'fields')!.fields!;
    expect(fields.map((f) => f.name)).toEqual(['Code', 'Name', 'p_tag[alpha]{0}', 'Status']);
    expect(t.objects[0].sections.find((s) => s.kind === 'keys')!.keys!.map((k) => k.fields)).toEqual([['Code'], []]);

    const x = parseExport(`OBJECT [XMLport 50001 Bracket Name ]\n{\n${OP}  PROPERTIES\n  {\n  }\n  ELEMENTS\n  {\n  }\n  EVENTS\n  {\n  }\n  CODE\n  {\n\n    BEGIN\n    END.\n  }\n}\n`);
    expect(x.diagnostics).toEqual([]);
    expect(x.objects[0]).toMatchObject({ type: 'XMLport', id: 50001, name: 'Bracket Name ' });
  });

  it('CC0002: unqualified record methods have side effects; ISV marker variables are not CC0001', async () => {
    const table = TABLE.replace(
      '    PROCEDURE AutofillQty@2(X@1000 : Integer);\n    BEGIN\n    END;',
      "    PROCEDURE AutofillQty@2(X@1000 : Integer);\n    VAR\n      \"+++ ISV +++\"@1001 : Integer;\n    BEGIN\n      IF FINDFIRST THEN;\n      IF GET('A') THEN;\n      IF INSERT THEN;\n      IF X <> 0 THEN;\n    END;",
    );
    const a = await analyzeProject({ root: project({ 'TAB50000.txt': table }, { enabled: true, preset: 'legacy-safe' }) });
    const cops = a.diagnostics.filter((d) => d.id.startsWith('CC')).map((d) => `${d.id}@${d.range.start.line + 1}`);
    expect(cops).toEqual(['CC0002@31']); // IF X <> 0 THEN;
  });
});

describe('0.3.5 P3: messages and output', () => {
  it('system tables by name; Table0 gets its own message', async () => {
    const t = TABLE.replace('{ 2   ;   ;Name                ;Text30        }', '{ 2   ;   ;Name                ;Text30        ;TableRelation="Aggregate Permission Set" }\n    { 4   ;   ;Rel                 ;Code20        ;TableRelation=Table0 }');
    const a = await analyzeProject({ root: project({ 'TAB50000.txt': t }) });
    expect(found(a, 'TAB50000.txt')).toEqual([
      'CAL0102: Table 0 (TableRelation) cannot exist: object ids start at 1. The reference points to a deleted or never selected object; remove it or select the intended table.',
    ]);
  });

  it('CAL0006: one finding per line, naming the characters', async () => {
    const root = project({}, { enabled: false });
    writeFileSync(path.join(root, 'Objects', 'COD50002.txt'), codeunit(50002, '            T@1000 : Text;', "            T := '€ ≠ €';\n            T := '…';").replace(/\r?\n/g, '\r\n'), 'utf8');
    const a = await analyzeProject({ root });
    const w = a.diagnostics.filter((d) => d.id === 'CAL0006').map((d) => d.message);
    expect(w).toHaveLength(2);
    expect(w[0]).toMatch(/^3 characters of this line \('€' \(U\+20AC\), '≠' \(U\+2260\)\) cannot be saved as CP850/);
    expect(w[1]).toMatch(/^'…' \(U\+2026\) cannot be saved/);
  });

  it('diagnostics have a total order independent of input order', () => {
    const d = (message: string, endChar: number) => ({
      id: 'CAL0101', category: 'core' as const, severity: 'error' as const, message, uri: 'u', file: 'a.txt', confidence: 'certain' as const, helpUri: '',
      range: { start: { line: 1, character: 1 }, end: { line: 1, character: endChar } },
    });
    const list = [d('b', 5), d('a', 5), d('c', 3)];
    expect(sortDiagnostics(list).map((x) => x.message)).toEqual(['c', 'a', 'b']);
    expect(sortDiagnostics([...list].reverse()).map((x) => x.message)).toEqual(['c', 'a', 'b']);
  });
});
