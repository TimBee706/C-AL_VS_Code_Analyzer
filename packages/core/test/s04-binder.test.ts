import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { analyzeProject, findReferences, parseExport, referencingObjects } from '@cal-workbench/core';
import { copyFixture, editCp850, S03, writeCp850 } from '../../../test-support/fixtures';

type Analysis = Awaited<ReturnType<typeof analyzeProject>>;
const diag = (a: Analysis, sev?: string) => a.diagnostics.filter((d) => !sev || d.severity === sev).map((d) => `${d.file}:${d.id}`);

const OP = `  OBJECT-PROPERTIES\r\n  {\r\n    Date=25.11.26;\r\n    Time=12:00:00;\r\n  }\r\n`;
const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n');

/** A temp project containing the S03 table plus the given objects (CP850, CRLF). */
function project(objects: Record<string, string>, version = 'NAV2018'): string {
  const root = copyFixture(S03);
  for (const [name, text] of Object.entries(objects)) writeCp850(path.join(root, 'Objects', name), crlf(text));
  const cfg = path.join(root, 'calconfig.json');
  writeFileSync(cfg, JSON.stringify({ schemaVersion: 1, target: { version, build: null }, sources: { include: ['Objects/**/*.txt'], encoding: 'cp850' } }));
  return root;
}

function codeunit(id: number, body: string, vars = ''): string {
  return `OBJECT Codeunit ${id} T${id}\n{\n${OP}  PROPERTIES\n  {\n    OnRun=${vars ? `VAR\n${vars}\n          ` : ''}BEGIN\n${body}\n          END;\n\n  }\n  CODE\n  {\n\n    BEGIN\n    END.\n  }\n}\n`;
}

describe('S04 grammar branches (LNG-003, LNG-016)', () => {
  const src = crlf(`OBJECT Codeunit 1 G
{
  PROPERTIES
  {
    OnRun=VAR
            i@1000 : Integer;
            d@1001 : Decimal;
            t@1002 : Text[30];
            a@1003 : ARRAY [2] OF Integer;
            b@1004 : Boolean;
            c@1005 : Record 50000;
          BEGIN
            i := 1;
            i += 2; i -= 1; i *= 3; d /= 2;
            IF (i > 1) AND NOT b OR (i <= 3) XOR (i >= 0) THEN
              i := i DIV 2
            ELSE
              i := i MOD 2;
            CASE i OF
              1: ;
              2..5, 7: i := -i;
              ELSE i := 0;
            END;
            WHILE i < 10 DO i := i + 1;
            REPEAT i := i - 1 UNTIL i = 0;
            FOR i := 1 TO 3 DO a[1] := i;
            FOR i := 3 DOWNTO 1 DO a[2] := i * 2;
            b := i IN [1, 2..4];
            d := 1.5 + 010120D - 010120D;
            t := 'it''s' + FORMAT(120000T) + FORMAT(TRUE);
            b := (i <> 0) = (i < 1);
            WITH c DO BEGIN
              Name := 'x';
              c.Blocked := c.Blocked::Ship;
            END;
            ASSERTERROR ERROR('x');
            EXIT;
          END;

  }
  CODE
  {
    BEGIN
    END.
  }
}
`);

  it('parses every supported statement and expression form without errors', () => {
    const r = parseExport(src);
    expect(r.diagnostics).toEqual([]);
    const kinds = new Set<string>();
    const operators = new Set<string>();
    const walk = (n: unknown): void => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(walk);
      const o = n as Record<string, unknown>;
      if (typeof o.kind === 'string') kinds.add(o.kind);
      if (o.kind === 'assign' || o.kind === 'binary' || o.kind === 'unary') operators.add(String(o.operator).toUpperCase());
      for (const [k, v] of Object.entries(o)) if (k !== 'kind') walk(v);
    };
    walk(r.objects[0].sections);
    for (const k of ['compound', 'assign', 'expr', 'if', 'case', 'while', 'repeat', 'for', 'with', 'exit', 'ident', 'literal', 'member', 'call', 'index', 'scope', 'unary', 'binary', 'range', 'set', 'paren']) {
      expect(kinds, k).toContain(k);
    }
    for (const op of [':=', '+=', '-=', '*=', '/=', 'AND', 'OR', 'XOR', 'NOT', 'DIV', 'MOD', 'IN', '<=', '>=', '<>', '=', '-', '+', '*']) expect(operators, op).toContain(op);
  });

  it('binds the same code: WITH members, option access and locals resolve without errors', async () => {
    const a = await analyzeProject({ root: project({ 'COD1.TXT': src }) });
    expect(diag(a, 'error')).toEqual([]);
    const refs = a.files.find((f) => f.file.relativePath === 'Objects/COD1.TXT')!.bind!.references;
    expect(refs.filter((r) => r.target.kind === 'field').map((r) => (r.target.kind === 'field' ? r.target.field.name : ''))).toEqual(['Name', 'Blocked', 'Blocked']);
  });

  it('a syntax error in one trigger does not stop binding elsewhere (LNG-016)', async () => {
    const page = `OBJECT Page 50010 P
{
${OP}  PROPERTIES
  {
    SourceTable=Table50000;
    OnOpenPage=BEGIN
                 IF THEN THEN ;
               END;

    OnAfterGetRecord=BEGIN
                       Nmae := '';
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
    const a = await analyzeProject({ root: project({ 'PAG50010.TXT': page }) });
    expect([...new Set(diag(a, 'error'))]).toEqual(['Objects/PAG50010.TXT:CAL0010']);
    // other objects still bound and navigable
    expect(a.index.all()).toHaveLength(10);
    expect(a.files.find((f) => f.file.relativePath === 'Objects/PAG50000.TXT')!.bind!.references.length).toBeGreaterThan(0);
    // the broken file still binds its other trigger (Nmae is not a field: coverage info, not silently ignored)
    expect(a.diagnostics.find((d) => d.file === 'Objects/PAG50010.TXT' && d.id === 'CAL9001')?.message).toContain('Nmae');
  });
});

describe('S04 scopes, shadowing and quoted identifiers (LNG-004, LNG-005, LNG-006)', () => {
  const table = (code: string) => `OBJECT Table 50020 Shadow
{
${OP}  PROPERTIES
  {
  }
  FIELDS
  {
    { 1   ;   ;Code                ;Code20         }
    { 2   ;   ;Search Name         ;Code50         }
    { 3   ;   ;Amount (LCY)        ;Decimal        }
  }
  KEYS
  {
    {    ;Code                                     ;Clustered=Yes }
  }
  CODE
  {
    VAR
      Total@1000 : Decimal;

${code}

    BEGIN
    END.
  }
}
`;

  const refsOf = (a: Analysis, rel: string) =>
    a.files.find((f) => f.file.relativePath === rel)!.bind!.references.map((r) => {
      const t = r.target;
      return t.kind === 'field' ? `field:${t.field.name}` : t.kind === 'variable' ? `${t.scope}:${t.variable.name}` : `${t.kind}`;
    });

  it('a local variable shadows a field of the implicit record', async () => {
    const a = await analyzeProject({
      root: project({
        'TAB50020.TXT': table(`    PROCEDURE P@1();
    VAR
      Code@1000 : Integer;
    BEGIN
      Code := 1;
    END;`),
      }),
    });
    expect(diag(a, 'error')).toEqual([]);
    expect(refsOf(a, 'Objects/TAB50020.TXT')).toContain('local:Code');
    expect(refsOf(a, 'Objects/TAB50020.TXT')).not.toContain('field:Code');
  });

  it('WITH members shadow locals; parameters shadow globals', async () => {
    const a = await analyzeProject({
      root: project({
        'TAB50020.TXT': table(`    PROCEDURE P@1(Total@1000 : Decimal);
    VAR
      Rec2@1001 : Record 50000;
      Name@1002 : Text[50];
    BEGIN
      Total := 1;
      WITH Rec2 DO
        Name := 'x';
    END;`),
      }),
    });
    expect(diag(a, 'error')).toEqual([]);
    const refs = refsOf(a, 'Objects/TAB50020.TXT');
    expect(refs).toContain('parameter:Total');
    expect(refs).not.toContain('global:Total');
    expect(refs).toContain('field:Name'); // Rec2.Name, not the local Name
    expect(refs).not.toContain('local:Name');
  });

  it('quoted identifiers with spaces and parentheses resolve case-insensitively; quoted names are never built-ins', async () => {
    const a = await analyzeProject({
      root: project({
        'TAB50020.TXT': table(`    PROCEDURE P@1();
    BEGIN
      "search name" := '';
      "Amount (LCY)" := 0;
      SETRANGE("Search Name");
      "FIND";
    END;`),
      }),
    });
    const refs = refsOf(a, 'Objects/TAB50020.TXT');
    expect(refs.filter((r) => r === 'field:Search Name')).toHaveLength(2);
    expect(refs).toContain('field:Amount (LCY)');
    // "FIND" quoted is a name, not the FIND method: undeclared in the table (CAL0116 since 0.3.1)
    expect(a.diagnostics.find((d) => d.file === 'Objects/TAB50020.TXT' && d.id === 'CAL0116')?.message).toContain('FIND');
  });
});

describe('S04 implicit contexts per object type (LNG-005, LNG-011)', () => {
  it('page: Rec/xRec and fields of SourceTable in triggers, procedures and SourceExpr', async () => {
    const page = `OBJECT Page 50011 P
{
${OP}  PROPERTIES
  {
    SourceTable=Table50000;
    OnAfterGetRecord=BEGIN
                       IF Rec.Name <> xRec.Name THEN
                         CurrPage.UPDATE;
                       Rec.Nmae := '';
                     END;

  }
  CONTROLS
  {
    { 1   ;0   ;Container ;
                ContainerType=ContentArea }

    { 2   ;1   ;Field     ;
                SourceExpr="Search Name";
                OnValidate=BEGIN
                             "Search Name" := UPPERCASE("Search Name");
                           END;
                            }

    { 3   ;1   ;Field     ;
                SourceExpr=Helper }

  }
  CODE
  {
    VAR
      Helper@1000 : Text[30];

    LOCAL PROCEDURE Refresh@1();
    BEGIN
      Name := '';
    END;

    BEGIN
    END.
  }
}
`;
    const a = await analyzeProject({ root: project({ 'PAG50011.TXT': page }) });
    expect(diag(a, 'error')).toEqual(['Objects/PAG50011.TXT:CAL0101']); // Rec.Nmae
    const fa = a.files.find((f) => f.file.relativePath === 'Objects/PAG50011.TXT')!;
    const fields = fa.bind!.references.filter((r) => r.target.kind === 'field').map((r) => (r.target.kind === 'field' ? r.target.field.name : ''));
    expect(fields).toEqual(expect.arrayContaining(['Name', 'Search Name']));
    expect(fields.filter((f) => f === 'Search Name')).toHaveLength(3); // SourceExpr + OnValidate (2)
    expect(fa.bind!.references.some((r) => r.target.kind === 'variable' && r.target.variable.name === 'Helper')).toBe(true);
    expect(fa.bind!.coverage.boundProperties).toBe(2);
  });

  it('page without SourceTable has no implicit Rec: Rec is undeclared (CAL0116 warning; 0.3.4: no record can be implicit), no errors', async () => {
    const page = `OBJECT Page 50012 P
{
${OP}  PROPERTIES
  {
    OnOpenPage=BEGIN
                 Rec.Name := '';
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
    const a = await analyzeProject({ root: project({ 'PAG50012.TXT': page }) });
    expect(diag(a, 'error')).toEqual([]);
    expect(diag(a).filter((d) => d.startsWith('Objects/PAG50012'))).toEqual(['Objects/PAG50012.TXT:CAL0116']);
  });

  it('report: data item names are record variables; data item triggers have an implicit record', async () => {
    const report = `OBJECT Report 50011 R
{
${OP}  PROPERTIES
  {
    OnPreReport=BEGIN
                  Cust.SETRANGE("No.", '10000');
                  Cust.Foo := 1;
                END;

  }
  DATASET
  {
    { 1   ;    ;DataItem;Cust                ;
               DataItemTable=Table50000;
               OnAfterGetRecord=BEGIN
                                  IF Name = '' THEN
                                    CurrReport.SKIP;
                                END;
                                 }

    { 2   ;1   ;Column  ;CustName            ;
               SourceExpr=Name }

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
    BEGIN
    END.
  }
}
`;
    const a = await analyzeProject({ root: project({ 'REP50011.TXT': report }) });
    expect(diag(a, 'error')).toEqual(['Objects/REP50011.TXT:CAL0101']); // Cust.Foo
    const fa = a.files.find((f) => f.file.relativePath === 'Objects/REP50011.TXT')!;
    const fields = fa.bind!.references.filter((r) => r.target.kind === 'field').map((r) => (r.target.kind === 'field' ? r.target.field.name : ''));
    expect(fields).toEqual(['No.', 'Name', 'Name']); // SETRANGE argument, trigger, column
  });

  it('classic report: data item defaults to the table name; XMLport: table nodes are records', async () => {
    const classic = `OBJECT Report 50012 C
{
${OP}  PROPERTIES
  {
    OnPostReport=BEGIN
                   MESSAGE("CW Customer".Name);
                 END;

  }
  DATAITEMS
  {
    { PROPERTIES
      {
        DataItemTable=Table50000;
      }
      SECTIONS
      {
      }
       }
  }
  CODE
  {
    BEGIN
    END.
  }
}
`;
    const xml = `OBJECT XMLport 50011 X
{
${OP}  PROPERTIES
  {
  }
  ELEMENTS
  {
    { [{6A5F2E10-0C1B-4D7A-9E44-3C2B1A000011}];  ;Root                ;Element ;Text     }

    { [{6A5F2E10-0C1B-4D7A-9E44-3C2B1A000012}];1 ;Cust                ;Element ;Table   ;
                                                  SourceTable=Table50000;
                                                  Export::OnAfterGetRecord=BEGIN
                                                                             Root := Cust.Name;
                                                                           END;
                                                                            }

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
    const a = await analyzeProject({ root: project({ 'REP50012.TXT': classic, 'XML50011.TXT': xml }, 'NAV2018') });
    expect(diag(a, 'error')).toEqual([]);
    for (const rel of ['Objects/REP50012.TXT', 'Objects/XML50011.TXT']) {
      const fa = a.files.find((f) => f.file.relativePath === rel)!;
      expect(fa.bind!.references.some((r) => r.target.kind === 'field' && r.target.field.name === 'Name'), rel).toBe(true);
    }
  });

  it('object references with TYPE::"Name" resolve or report CAL0102; CODEUNIT.RUN is not an unknown name', async () => {
    const a = await analyzeProject({
      root: project({
        'COD60000.TXT': codeunit(60000, `            CODEUNIT.RUN(CODEUNIT::"CW Customer Mgt.");\n            PAGE.RUNMODAL(PAGE::"CW Customer List");\n            REPORT.RUN(REPORT::"Missing Report");\n            MESSAGE(FORMAT(DATABASE::"CW Customer"));`),
      }),
    });
    expect(diag(a).filter((d) => d.startsWith('Objects/COD60000'))).toEqual(['Objects/COD60000.TXT:CAL0102']);
    expect(a.diagnostics.find((d) => d.id === 'CAL0102')!.message).toContain('Missing Report');
  });
});

describe('S04 dynamic and external types stay unknown (LNG-015)', () => {
  it('RecordRef, FieldRef, Variant and DotNet members produce no errors and are counted', async () => {
    const vars = `            RecRef@1000 : RecordRef;\n            FldRef@1001 : FieldRef;\n            V@1002 : Variant;\n            Dn@1003 : DotNet "'mscorlib'.System.String";`;
    const a = await analyzeProject({
      root: project({
        'COD60001.TXT': codeunit(60001, `            RecRef.OPEN(50000);\n            FldRef := RecRef.FIELD(1);\n            MESSAGE(FORMAT(FldRef.VALUE));\n            V := RecRef;\n            MESSAGE(Dn.ToUpper);\n            RecRef.Whatever.Deeper := 1;`, vars),
      }),
    });
    expect(diag(a, 'error')).toEqual([]);
    expect(a.coverage.missingExternalMetadata).toBeGreaterThanOrEqual(5);
  });
});

describe('S04 reference graph', () => {
  it('finds references of a field across all object types and lists referencing objects', async () => {
    const a = await analyzeProject({ root: S03 });
    const table = a.index.get('Table', 50000)!;
    const name = table.fields.find((f) => f.name === 'Name')!;
    const locs = findReferences(a, { kind: 'field', object: table, field: name });
    const files = [...new Set(locs.map((l) => path.basename(l.uri)))].sort();
    expect(files).toEqual(['COD50000.TXT', 'COD50001.TXT', 'PAG50000.TXT', 'PAG50001.TXT', 'REP50000.TXT', 'TAB50000.TXT']);
    expect(findReferences(a, { kind: 'field', object: table, field: name }, false).length).toBe(locs.length - 1);
    expect(referencingObjects(a, table).map((o) => o.key)).toEqual([
      'Codeunit:50000',
      'Codeunit:50001',
      'Page:50000',
      'Page:50001',
      'Query:50000',
      'Report:50000',
      'XMLport:50000',
    ]);
  });

  it('locals in different triggers with the same name are different symbols', async () => {
    const root = copyFixture(S03);
    editCp850(
      path.join(root, 'Objects/TAB50000.TXT'),
      '    { 3   ;   ;Search Name         ;Code50        ;CaptionML',
      `    { 3   ;   ;Search Name         ;Code50        ;OnValidate=VAR\r\n                                                                x@1000 : Integer;\r\n                                                              BEGIN\r\n                                                                x := 1;\r\n                                                              END;\r\n\r\n                                                   CaptionML`,
    );
    editCp850(
      path.join(root, 'Objects/TAB50000.TXT'),
      '    { 4   ;   ;Straße              ;Text50        ;CaptionML',
      `    { 4   ;   ;Straße              ;Text50        ;OnValidate=VAR\r\n                                                                x@1000 : Integer;\r\n                                                              BEGIN\r\n                                                                x := 2;\r\n                                                              END;\r\n\r\n                                                   CaptionML`,
    );
    const a = await analyzeProject({ root });
    expect(diag(a, 'error')).toEqual([]);
    const xs = a.files.find((f) => f.file.relativePath === 'Objects/TAB50000.TXT')!.bind!.references.filter((r) => r.target.kind === 'variable' && r.target.variable.name === 'x');
    expect(xs).toHaveLength(2);
    expect(findReferences(a, xs[0].target, false)).toHaveLength(1);
  });
});

