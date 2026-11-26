import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject, applyBaseline, createBaseline, DeclarationCache, loadConfig, ruleCatalog } from '@cal-workbench/core';
import { copyFixture, S03, writeCp850 } from '../../../test-support/fixtures';

/**
 * 0.2: false positives found on a large real Navision 4.0 SP3 project (Classic) and the features
 * requested with them (platform objects, encodings, baseline, --files).
 */

const OP = `  OBJECT-PROPERTIES\r\n  {\r\n    Date=25.11.26;\r\n    Time=12:00:00;\r\n  }\r\n`;
const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n');

function project(objects: Record<string, string>, extra: Record<string, unknown> = {}, version = 'NAV40SP3'): string {
  const root = copyFixture(S03);
  for (const [name, text] of Object.entries(objects)) writeCp850(path.join(root, 'Objects', name), crlf(text));
  writeFileSync(
    path.join(root, 'calconfig.json'),
    JSON.stringify({ schemaVersion: 1, target: { version, build: null }, sources: { include: ['Objects/**/*.txt'], encoding: 'cp850' }, analysis: { enabled: false }, ...extra }),
  );
  return root;
}

const codeunit = (id: number, vars: string, body: string, procs = '') => `OBJECT Codeunit ${id} T${id}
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

const own = (a: Awaited<ReturnType<typeof analyzeProject>>, file: string) =>
  a.diagnostics.filter((d) => d.file === `Objects/${file}` && d.severity !== 'info').map((d) => `${d.id}: ${d.message}`);

describe('0.2 false positives from a real Classic project', () => {
  it('parses automation event triggers with negative DISPIDs (EVENT x@1::onreadystatechange@-609)', async () => {
    const root = project({
      'COD60010.TXT': codeunit(
        60010,
        '      XmlHttp@1000 : Automation "{F5078F18-C551-11D3-89B9-0000F81FE221} 3.0:{F5078F35-C551-11D3-89B9-0000F81FE221}:\'Microsoft XML, v3.0\'.XMLHTTP30" WITHEVENTS;',
        '            ;',
        `    EVENT XmlHttp@1000::onreadystatechange@-609();
    BEGIN
    END;
`,
      ),
    });
    const a = await analyzeProject({ root });
    expect(own(a, 'COD60010.TXT')).toEqual([]);
  });

  it('system tables are known: record variables, TableRelation and DATABASE:: produce no CAL0102', async () => {
    const root = project({
      'COD60011.TXT': codeunit(
        60011,
        '      Obj@1000 : Record 2000000001;\r\n      Fld@1001 : Record 2000000041;\r\n      Ses@1002 : Record Session;',
        '            Obj.SETRANGE(Type,Obj.Type::Table);\r\n            IF Fld.FINDFIRST THEN;\r\n            i := DATABASE::"Windows Language";',
      ).replace('VAR\n', 'VAR\n      i@1003 : Integer;\n'),
    });
    const a = await analyzeProject({ root });
    expect(own(a, 'COD60011.TXT')).toEqual([]);
  });

  it('objects outside the export are a warning (CAL0102) that can be lowered or disabled in the ruleset', async () => {
    const root = project({ 'COD60012.TXT': codeunit(60012, '      Rec@1000 : Record 18;', '            Rec.FIND;') });
    let a = await analyzeProject({ root });
    expect(a.diagnostics.filter((d) => d.file === 'Objects/COD60012.TXT').map((d) => `${d.id}/${d.severity}`)).toEqual(['CAL0102/warning']);
    writeFileSync(path.join(root, 'cal.ruleset.json'), JSON.stringify({ rules: [{ id: 'CAL0102', action: 'None' }] }));
    const cfg = JSON.parse(readFileSync(path.join(root, 'calconfig.json'), 'utf8'));
    cfg.analysis.ruleset = 'cal.ruleset.json';
    writeFileSync(path.join(root, 'calconfig.json'), JSON.stringify(cfg));
    const loaded = loadConfig(root);
    expect(loaded.ruleset?.problems).toEqual([]);
    expect(ruleCatalog(loaded.config.analysis, loaded.ruleset).find((r) => r.id === 'CAL0102')!.configurable).toBe('any');
    a = await analyzeProject({ root });
    expect(a.diagnostics.filter((d) => d.file === 'Objects/COD60012.TXT')).toEqual([]);
  });

  it('platform.objects declares objects that exist in the database; platform.functions adds system functions', async () => {
    const root = project(
      { 'COD60013.TXT': codeunit(60013, '      Rec@1000 : Record 18;\r\n      F@1001 : Form 801;', '            Rec.FIND;\r\n            F.RUN;\r\n            MYSYSFUNC(1);') },
      { platform: { objects: [{ type: 'Table', ids: '1..49999' }, { type: 'Form', id: 801 }], functions: ['MYSYSFUNC'] } },
    );
    const a = await analyzeProject({ root });
    expect(a.diagnostics.filter((d) => d.file === 'Objects/COD60013.TXT').map((d) => d.id)).toEqual([]);
  });

  it('inside WITH, a LOCAL procedure of the record does not hide the own procedure of the same name', async () => {
    // TAB50000 has LOCAL PROCEDURE CheckName; the codeunit has its own CheckName
    const root = project({
      'COD60014.TXT': codeunit(
        60014,
        '      Cust@1000 : Record 50000;',
        '            WITH Cust DO\r\n              CheckName;',
        `    PROCEDURE CheckName@1();
    BEGIN
    END;
`,
      ),
      'COD60015.TXT': codeunit(60015, '      Cust@1000 : Record 50000;', '            WITH Cust DO\r\n              CheckName;'),
    });
    const a = await analyzeProject({ root });
    expect(own(a, 'COD60014.TXT')).toEqual([]);
    expect(own(a, 'COD60015.TXT').map((m) => m.slice(0, 7))).toEqual(['CAL0104']);
  });

  it('a variable named like a record method wins inside WITH (no arity error)', async () => {
    const root = project({
      'COD60016.TXT': codeunit(60016, '      Cust@1000 : Record 50000;\r\n      FieldName@1001 : Text[30];', "            WITH Cust DO\r\n              FieldName := 'x';"),
    });
    const a = await analyzeProject({ root });
    expect(own(a, 'COD60016.TXT')).toEqual([]);
  });

  it('field-name arguments of a system-table record are not resolved in the own table (Field.SETRANGE(FieldName, ...))', async () => {
    // TAB711/TAB7903: inside table code, FieldName used to bind to the implicit FIELDNAME method (CAL0105).
    const root = project({
      'TAB60017.TXT': `OBJECT Table 60017 T60017
{
${OP}  PROPERTIES
  {
  }
  FIELDS
  {
    { 1   ;   ;Code                ;Code20        }
  }
  KEYS
  {
    {    ;Code                                    ;Clustered=Yes }
  }
  CODE
  {

    PROCEDURE Check@1(RelTableNo@1000 : Integer);
    VAR
      Field@1001 : Record 2000000041;
    BEGIN
      IF (Field.TableName = '') OR (Field.FieldName = '') THEN
        EXIT;
      Field.SETRANGE(TableName,Field.TableName);
      Field.SETRANGE(FieldName,Field.FieldName);
      Field.SETRANGE(TableNo,RelTableNo);
      Field.SETRANGE(FieldName,'Description');
      Field.SETRANGE(Type,Field.Type::Text);
      Field.SETRANGE();
    END;

    BEGIN
    END.
  }
}
`,
    });
    const a = await analyzeProject({ root });
    const found = a.diagnostics.filter((d) => d.file === 'Objects/TAB60017.TXT').map((d) => `${d.id}: ${d.message}`);
    // Only the deliberately wrong SETRANGE() without arguments is reported.
    expect(found).toEqual([expect.stringMatching(/^CAL0105: .*SETRANGE/)]);
  });
});

describe('0.2 encodings', () => {
  const table = (fieldName: string) => `OBJECT Table 60020 T60020
{
${OP}  PROPERTIES
  {
  }
  FIELDS
  {
    { 1   ;   ;${fieldName}         ;Code20        }
  }
  KEYS
  {
    {    ;${fieldName}                            ;Clustered=Yes }
  }
  CODE
  {

    BEGIN
    END.
  }
}
`;
  const user = codeunit(60021, '      R@1000 : Record 60020;', '            R."Ursprüngliche Art-Nummer" := \'\';');

  it('a UTF-8 file is analysed as UTF-8 (names match) and reported with CAL0008', async () => {
    const root = project({ 'COD60021.TXT': user });
    writeFileSync(path.join(root, 'Objects', 'TAB60020.TXT'), Buffer.from(crlf(table('Ursprüngliche Art-Nummer')), 'utf8'));
    const a = await analyzeProject({ root });
    expect(own(a, 'COD60021.TXT')).toEqual([]);
    expect(a.diagnostics.filter((d) => d.file === 'Objects/TAB60020.TXT').map((d) => d.id)).toEqual(['CAL0008']);
  });

  it('sources.encoding cp1252 decodes ANSI exports', async () => {
    const root = project({}, { sources: { include: ['Objects/**/*.txt'], encoding: 'cp1252' } });
    writeFileSync(path.join(root, 'Objects', 'TAB60020.TXT'), iconv.encode(crlf(table('Ursprüngliche Art-Nummer')), 'cp1252'));
    writeFileSync(path.join(root, 'Objects', 'COD60021.TXT'), iconv.encode(crlf(user), 'cp1252'));
    const a = await analyzeProject({ root });
    expect(a.loaded.problems).toEqual([]);
    expect(a.index.get('Table', 60020)!.fields[0].name).toBe('Ursprüngliche Art-Nummer');
    expect(own(a, 'COD60021.TXT')).toEqual([]);
  });
});

describe('0.2 baseline and incremental check', () => {
  it('a baseline suppresses known findings but reports new ones', async () => {
    const root = project({ 'COD60030.TXT': codeunit(60030, '      Rec@1000 : Record 18;', '            Rec.FIND;') });
    const first = await analyzeProject({ root });
    const base = createBaseline(first.diagnostics);
    expect(base.entries.some((e) => e.id === 'CAL0102')).toBe(true);
    writeFileSync(path.join(root, 'cal.baseline.json'), JSON.stringify(base));
    const cfg = JSON.parse(readFileSync(path.join(root, 'calconfig.json'), 'utf8'));
    cfg.analysis.baseline = 'cal.baseline.json';
    writeFileSync(path.join(root, 'calconfig.json'), JSON.stringify(cfg));
    writeCp850(path.join(root, 'Objects', 'COD60031.TXT'), crlf(codeunit(60031, '      Rec@1000 : Record 27;', '            Rec.FIND;')));
    const second = await analyzeProject({ root });
    expect(second.coverage.suppressedByBaseline).toBe(base.entries.reduce((n, e) => n + e.count, 0));
    expect(second.diagnostics.filter((d) => d.id === 'CAL0102').map((d) => d.file)).toEqual(['Objects/COD60031.TXT']);
    expect(applyBaseline(first.diagnostics, []).suppressed).toBe(0);
  });

  it('--files checks only the given files and resolves the rest from the declaration cache', async () => {
    const root = project({ 'COD60040.TXT': codeunit(60040, '      Cust@1000 : Record 50000;', '            Cust.NoSuchMember;') });
    const cache = DeclarationCache.load(root, '.calbuild', 'cp850');
    const full = await analyzeProject({ root, declarationCache: cache });
    expect(cache.save()).toBe(true);
    const only = path.join(root, 'Objects', 'COD60040.TXT');
    const cache2 = DeclarationCache.load(root, '.calbuild', 'cp850');
    const part = await analyzeProject({ root, only: [only], declarationCache: cache2 });
    expect(cache2.hits).toBe(full.coverage.filesDiscovered); // the checked file reuses its last result too
    expect(part.coverage.filesChecked).toBe(1);
    expect(part.diagnostics.every((d) => d.file === 'Objects/COD60040.TXT')).toBe(true);
    expect(part.diagnostics.map((d) => d.id)).toEqual(full.diagnostics.filter((d) => d.file === 'Objects/COD60040.TXT').map((d) => d.id));
    expect(part.diagnostics.map((d) => d.id)).toContain('CAL0101');
  });
});
