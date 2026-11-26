import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { analyzeProject } from '@cal-workbench/core';
import { copyFixture, S03, writeCp850 } from '../../../test-support/fixtures';

type Analysis = Awaited<ReturnType<typeof analyzeProject>>;

const OP = `  OBJECT-PROPERTIES\r\n  {\r\n    Date=25.11.26;\r\n    Time=12:00:00;\r\n  }\r\n`;
const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n');

/** A temp project containing the S03 objects plus the given objects (CP850, CRLF). */
function project(objects: Record<string, string>, version = 'NAV2018'): string {
  const root = copyFixture(S03);
  for (const [name, text] of Object.entries(objects)) writeCp850(path.join(root, 'Objects', name), crlf(text));
  writeFileSync(
    path.join(root, 'calconfig.json'),
    JSON.stringify({ schemaVersion: 1, target: { version, build: null }, sources: { include: ['Objects/**/*.txt'], encoding: 'cp850' }, analysis: { enabled: false } }), // core rules only
  );
  return root;
}

/** Codeunit 60000 whose CODE section holds `globals` and `procs`; OnRun runs `body`. */
function codeunit(body: string, globals: string, procs = ''): string {
  return `OBJECT Codeunit 60000 T60000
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
${globals}

${procs}
    BEGIN
    END.
  }
}
`;
}

const GLOBALS = `      Cust@1000 : Record 50000;
      Mgt@1001 : Codeunit 50000;
      i@1002 : Integer;
      d@1003 : Decimal;
      t@1004 : Text[5];
      b@1005 : Boolean;
      a@1006 : ARRAY [3] OF Integer;
      opt@1007 : 'Open,Released';
      p@1008 : Page 50000;
      dn@1009 : DotNet "'mscorlib'.System.String";`;

async function analyse(body: string, procs = '', version = 'NAV2018'): Promise<Analysis> {
  return analyzeProject({ root: project({ 'COD60000.TXT': codeunit(body, GLOBALS, procs) }, version) });
}
/** Diagnostics of the test codeunit only, as `ID@line-text`. */
function ids(a: Analysis): string[] {
  return a.diagnostics.filter((d) => d.file === 'Objects/COD60000.TXT').map((d) => d.id);
}

describe('S05 types and semantics (LNG-008..LNG-011)', () => {
  it('accepts a correct codeunit without findings', async () => {
    const a = await analyse(`            i := 1;
            d := i + 1.5;
            t := 'abc';
            b := TRUE;
            a[2] := i;
            t[1] := 'x';
            opt := opt::Released;
            Cust.Blocked := Cust.Blocked::Ship;
            Cust.SETRANGE("No.", 'A', 'B');
            Cust.RESET;
            t := Mgt.GetName('10000');
            Mgt.UpdateSearchName(Cust);
            p.RUNMODAL;
            i := Twice(i);`, `    PROCEDURE Twice@1(x@1000 : Integer) : Integer;
    BEGIN
      EXIT(x * 2);
    END;
`);
    expect(ids(a)).toEqual([]);
  });

  it('CAL0105: wrong argument count for user procedures and record methods', async () => {
    const a = await analyse(`            t := Mgt.GetName;
            Cust.SETRANGE("No.", 'A', 'B', 'C');
            Cust.RESET(1);
            Proc(1, 2);`, `    PROCEDURE Proc@1(x@1000 : Integer);
    BEGIN
    END;
`);
    expect(ids(a).filter((x) => x === 'CAL0105')).toHaveLength(4);
  });

  it('CAL0106: VAR parameter needs a variable', async () => {
    const a = await analyse(`            Mgt.UpdateSearchName(Cust);
            Inc(i);
            Inc(a[1]);
            Inc(i + 1);`, `    PROCEDURE Inc@1(VAR x@1000 : Integer);
    BEGIN
      x += 1;
    END;
`);
    expect(ids(a)).toEqual(['CAL0106']);
  });

  it('CAL0107: unknown option member, for fields and option variables', async () => {
    const a = await analyse(`            Cust.Blocked := Cust.Blocked::Shipped;
            opt := opt::Closed;
            opt := opt::"Released";
            Cust.Blocked := Cust.Blocked::" ";`);
    expect(ids(a)).toEqual(['CAL0107', 'CAL0107']);
  });

  it('CAL0108/CAL0109: incompatible and overlong literals', async () => {
    const a = await analyse(`            i := 'abc';
            b := 1;
            d := 2;
            t := 'much too long';
            t := 'short';`);
    expect(a.diagnostics.filter((d) => d.file === 'Objects/COD60000.TXT').map((d) => `${d.id}:${d.severity}`)).toEqual(['CAL0108:error', 'CAL0108:error', 'CAL0109:warning']);
  });

  it('CAL0110: EXIT with a value in a procedure without return value', async () => {
    const a = await analyse(`            Proc;`, `    PROCEDURE Proc@1();
    BEGIN
      EXIT(1);
    END;

    PROCEDURE Fine@2() : Integer;
    BEGIN
      EXIT(1);
    END;
`);
    expect(ids(a)).toEqual(['CAL0110']);
  });

  it('CAL0111: index dimension mismatch and non-indexable values', async () => {
    const a = await analyse(`            a[1, 2] := 0;
            i[1] := 0;
            Cust[1] := Cust;`);
    expect(ids(a)).toEqual(['CAL0111', 'CAL0111', 'CAL0111']);
  });

  it('does not cascade on unknown types and reports unknown members as coverage (CAL9001)', async () => {
    const a = await analyse(`            dn.Foo(1, 2, 3, 4, 5);
            p.SomethingNew(1);
            i := dn.Length;`);
    const own = a.diagnostics.filter((d) => d.file === 'Objects/COD60000.TXT');
    expect(own.filter((d) => d.severity === 'error' || d.severity === 'warning')).toEqual([]);
    expect(own.map((d) => d.id)).toContain('CAL9001');
  });

  it('treats CurrReport in a codeunit as unknown instead of a report context', async () => {
    const a = await analyse(`            CurrReport.SKIP;`);
    const own = a.diagnostics.filter((d) => d.file === 'Objects/COD60000.TXT');
    expect(own.some((d) => d.severity === 'error')).toBe(false);
    expect(own.map((d) => d.id)).toContain('CAL9001');
  });
});

describe('S05 TableRelation (LNG-009)', () => {
  const table = (rel: string) => `OBJECT Table 60001 T60001
{
${OP}  PROPERTIES
  {
  }
  FIELDS
  {
    { 1   ;   ;Customer No.        ;Code20        ;TableRelation=${rel} }
  }
  KEYS
  {
    {    ;Customer No.                            ;Clustered=Yes }
  }
  CODE
  {

    BEGIN
    END.
  }
}
`;
  const run = async (rel: string) =>
    (await analyzeProject({ root: project({ 'TAB60001.TXT': table(rel) }) })).diagnostics.filter((d) => d.file === 'Objects/TAB60001.TXT').map((d) => d.id);

  it('binds simple relations', async () => {
    expect(await run('"CW Customer"')).toEqual([]);
    expect(await run('"CW Customer"."No."')).toEqual([]);
  });
  it('reports missing tables and fields', async () => {
    expect(await run('"No Such Table"')).toEqual(['CAL0102']);
    expect(await run('"CW Customer"."No Such Field"')).toEqual(['CAL0101']);
  });
  it('checks conditional relations: condition fields of the own table and every target', async () => {
    // T60001 has no field Type; table Item is not part of the project
    expect((await run('IF (Type=CONST(Item)) Item ELSE "CW Customer"')).sort()).toEqual(['CAL0101', 'CAL0102']);
    expect(await run('IF ("Customer No."=CONST(X)) "CW Customer" ELSE "CW Customer"."No."')).toEqual([]);
  });

  it('checks WHERE filters against the related table and FIELD() against the own table (0.2 false positives)', async () => {
    expect(await run('"CW Customer"."No." WHERE (Name=FIELD(Customer No.))')).toEqual([]);
    expect(await run('"CW Customer".No. WHERE (Name=CONST(A),No.=FILTER(<>\'\'))')).toEqual([]);
    expect(await run('"CW Customer"."No." WHERE (Nope=CONST(1))')).toEqual(['CAL0101']);
    expect(await run('"CW Customer"."No." WHERE (Name=FIELD(Nope))')).toEqual(['CAL0101']);
    expect(await run('"CW Customer"."No." WHERE (Name=UPPERLIMIT(FIELD(Customer No.)))')).toEqual([]);
  });

  it('knows system tables and C/SIDE placeholder names like Table7100', async () => {
    expect(await run('Object')).toEqual([]);
    expect(await run('"Windows Language"')).toEqual([]);
    expect(await run('Field.No. WHERE (TableNo=CONST(18))')).toEqual([]);
    expect(await run('Table50000')).toEqual([]);
    expect(await run('Table7100')).toEqual(['CAL0102']);
  });

  it('leaves relations it cannot parse unbound instead of guessing', async () => {
    expect(await run('"CW Customer" WHERE Name=CONST(A)')).toEqual([]);
  });
});

describe('S05 profile gates for data types and attributes (LNG-014, CAL0013)', () => {
  const gated = (vars: string, attr = '') => `OBJECT Codeunit 60002 T60002
{
${OP}  PROPERTIES
  {
  }
  CODE
  {
    VAR
${vars}

    ${attr}
    PROCEDURE Proc@1();
    BEGIN
    END;

    BEGIN
    END.
  }
}
`;
  const run = async (version: string, vars: string, attr = '') =>
    (await analyzeProject({ root: project({ 'COD60002.TXT': gated(vars, attr) }, version) })).diagnostics
      .filter((d) => d.file === 'Objects/COD60002.TXT')
      .map((d) => d.id);

  it('Query variables need NAV 2013', async () => {
    expect(await run('NAV2009R2', '      q@1000 : Query 50000;')).toContain('CAL0013');
    expect(await run('NAV2013', '      q@1000 : Query 50000;')).not.toContain('CAL0013');
  });
  it('Form and Dataport variables were removed in NAV 2013', async () => {
    expect(await run('NAV2018', '      f@1000 : Form 50000;')).toContain('CAL0013');
    expect(await run('NAV2009R2', '      f@1000 : Form 50000;')).not.toContain('CAL0013');
  });
  it('DotNet needs NAV 2009 R2; Notification needs NAV 2017', async () => {
    expect(await run('NAV2009SP1', `      s@1000 : DotNet "'mscorlib'.System.String";`)).toContain('CAL0013');
    expect(await run('NAV2009R2', `      s@1000 : DotNet "'mscorlib'.System.String";`)).not.toContain('CAL0013');
    expect(await run('NAV2016', '      n@1000 : Notification;')).toContain('CAL0013');
    expect(await run('NAV2017', '      n@1000 : Notification;')).not.toContain('CAL0013');
  });
  it('[TryFunction] needs NAV 2016', async () => {
    expect(await run('NAV2015', '      i@1000 : Integer;', '[TryFunction]')).toContain('CAL0013');
    expect(await run('NAV2016', '      i@1000 : Integer;', '[TryFunction]')).not.toContain('CAL0013');
  });
  it('checks array element types', async () => {
    expect(await run('NAV2009R2', '      q@1000 : ARRAY [2] OF Query 50000;')).toContain('CAL0013');
  });
});
