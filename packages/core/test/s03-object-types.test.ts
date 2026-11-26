import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  analyzeProject,
  createSymbolPackages,
  parseExport,
  PackageLockedError,
  PROFILES,
  readManifest,
  readSymbolPackage,
} from '@cal-workbench/core';
import { copyFixture, editCp850, readCp850, S03, S03_CLASSIC } from '../../../test-support/fixtures';

type Analysis = Awaited<ReturnType<typeof analyzeProject>>;
const errorsOf = (a: Analysis) => a.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.file}:${d.id}`);
const idsOf = (a: Analysis, id: string) => a.diagnostics.filter((d) => d.id === id).map((d) => d.file);
const obj = (a: Analysis, key: string) => a.index.all().find((o) => o.key === key)!;

function withProfile(dir: string, version: string): string {
  const root = copyFixture(dir);
  const cfgPath = path.join(root, 'calconfig.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  cfg.target.version = version;
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  return root;
}

describe('S03 object types, NAV 2013+ layout (LNG-001, LNG-012)', () => {
  it('parses every object type without errors and extracts declarations completely', async () => {
    const a = await analyzeProject({ root: S03 });
    expect(errorsOf(a)).toEqual([]);
    expect(a.diagnostics.filter((d) => d.severity === 'warning')).toEqual([]);
    expect(a.index.all().map((o) => `${o.key}:${o.extraction}`).sort()).toEqual([
      'Codeunit:50000:complete',
      'Codeunit:50001:complete',
      'MenuSuite:1090:complete',
      'Page:50000:complete',
      'Page:50001:complete',
      'Query:50000:complete',
      'Report:50000:complete',
      'Table:50000:complete',
      'XMLport:50000:complete',
    ]);
    expect(a.coverage.extractionGaps).toBe(0);
    expect(a.coverage.unresolvedStaticReferences).toBe(0);
  });

  it('models page controls, embedded actions and parts with their object references', async () => {
    const a = await analyzeProject({ root: S03 });
    const page = obj(a, 'Page:50001');
    expect(page.properties.SourceTable).toBe('Table50000');
    const actions = page.elements.filter((e) => e.kind === 'action');
    expect(actions.map((e) => [e.id, e.indent, e.elementType, e.name])).toEqual([
      ['1900000003', 0, 'ActionContainer', undefined],
      ['10', 1, 'Action', 'CustomerReport'],
      ['11', 1, 'Action', 'UpdateSearchNames'],
    ]);
    expect(actions[1].objectRef).toEqual({ type: 'Report', id: 50000, name: undefined });
    const part = page.elements.find((e) => e.elementType === 'Part')!;
    expect(part.objectRef).toMatchObject({ type: 'Page', id: 50000 });
    const refs = a.files.find((f) => f.file.relativePath === 'Objects/PAG50001.TXT')!.bind!.references.filter((r) => r.target.kind === 'object');
    // SourceTable, CardPageID (by name), RunObject, PagePartID; S04: CODEUNIT::"CW Customer Mgt." in OnAction
    expect(refs.map((r) => (r.target.kind === 'object' ? r.target.object.key : '')).sort()).toEqual(['Codeunit:50000', 'Page:50000', 'Page:50000', 'Report:50000', 'Table:50000']);
  });

  it('models report data items, columns, request page and labels; RDLDATA stays a payload (LNG-013)', async () => {
    const a = await analyzeProject({ root: S03 });
    const rep = obj(a, 'Report:50000');
    expect(rep.elements.map((e) => `${e.kind}:${e.name ?? e.elementType}`)).toEqual([
      'dataItem:Customer',
      'column:No_Customer',
      'column:Name_Customer',
      'column:Balance_Customer',
      'requestControl:Container',
      'requestControl:Group',
      'requestControl:ShowBlocked',
      'label:ReportTitleLbl',
    ]);
    expect(rep.elements[0].objectRef).toMatchObject({ type: 'Table', id: 50000 });
    const fa = a.files.find((f) => f.file.relativePath === 'Objects/REP50000.TXT')!;
    expect(fa.parse!.payloadSections).toBe(1);
    expect(fa.diagnostics.filter((d) => d.id === 'CAL0010')).toEqual([]);
  });

  it('models XMLport nodes, query elements and MenuSuite nodes', async () => {
    const a = await analyzeProject({ root: S03 });
    expect(obj(a, 'XMLport:50000').elements.map((e) => `${e.indent}:${e.name}:${e.elementType}`)).toEqual([
      '0:Customers:Element Text',
      '1:Customer:Element Table',
      '2:No:Element Field',
      '2:Name:Attribute Field',
    ]);
    expect(obj(a, 'XMLport:50000').elements[1].objectRef).toMatchObject({ type: 'Table', id: 50000 });
    expect(obj(a, 'Query:50000').elements.map((e) => `${e.kind}:${e.name ?? ''}`)).toEqual(['dataItem:', 'column:No', 'column:Balance_LCY', 'queryElement:Blocked']);
    const menu = obj(a, 'MenuSuite:1090').elements;
    expect(menu.map((e) => `${e.elementType}:${e.name ?? ''}`)).toEqual(['Root:', 'MenuGroup:CW', 'MenuItem:Customers']);
    expect(menu[2].objectRef).toEqual({ type: 'Page', id: 50001, name: undefined });
  });

  it('counts every unbound expression property separately (LNG-011)', async () => {
    const a = await analyzeProject({ root: S03 });
    const page = a.files.find((f) => f.file.relativePath === 'Objects/PAG50000.TXT')!;
    expect(page.parse!.unanalysedProperties).toBe(3); // three SourceExpr
    const xml = a.files.find((f) => f.file.relativePath === 'Objects/XML50000.TXT')!;
    expect(xml.parse!.unanalysedProperties).toBe(2); // two SourceField
    expect(a.coverage.status).toBe('partial');
  });

  it('reports a missing referenced object exactly at the property value, without cascades', async () => {
    const root = copyFixture(S03);
    editCp850(path.join(root, 'Objects/PAG50001.TXT'), 'RunObject=Report 50000', 'RunObject=Report 50099');
    const a = await analyzeProject({ root });
    expect(a.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    const d = a.diagnostics.filter((x) => x.severity === 'warning');
    expect(d.map((x) => `${x.file}:${x.id}`)).toEqual(['Objects/PAG50001.TXT:CAL0102']);
    const line = readCp850(path.join(root, 'Objects/PAG50001.TXT')).split('\r\n')[d[0].range.start.line];
    expect(line.slice(d[0].range.start.character, d[0].range.end.character)).toBe('Report 50099');
  });
});

describe('S03 NAV 2009 classic objects (§3.1)', () => {
  it('parses forms, classic reports with sections and dataports structurally', async () => {
    const a = await analyzeProject({ root: S03_CLASSIC });
    expect(errorsOf(a)).toEqual([]);
    const form = obj(a, 'Form:50000');
    expect(form.elements.map((e) => `${e.id}:${e.elementType}`)).toEqual(['1:TableBox', '2:TextBox', '3:TextBox', '4:CommandButton']);
    expect(form.elements[3].objectRef).toMatchObject({ type: 'Report', id: 50000 });
    expect(form.extractionNotes.join()).toContain('classic-client semantics are not modelled');
    const rep = obj(a, 'Report:50000');
    expect(rep.elements.map((e) => `${e.kind}:${e.elementType}`)).toEqual([
      'dataItem:DataItem',
      'reportSection:Header',
      'control:Label',
      'control:Label',
      'reportSection:Body',
      'control:TextBox',
      'control:TextBox',
      'requestControl:CheckBox',
    ]);
    const dp = obj(a, 'Dataport:50000');
    expect(dp.elements.map((e) => `${e.kind}:${e.name}`)).toEqual(['dataItem:Table50000', 'column:"No."', 'column:Name']);
    // table relations to forms resolve (LookupFormID)
    const tableRefs = a.files.find((f) => f.file.relativePath === 'Objects/TAB50000.TXT')!.bind!.references.filter((r) => r.target.kind === 'object');
    expect(tableRefs).toHaveLength(2);
  });
});

describe('S03 unknown regions and malformed rows (LNG-002)', () => {
  const page = (controls: string, extra = '') =>
    `OBJECT Page 1 P\r\n{\r\n  PROPERTIES\r\n  {\r\n  }\r\n  CONTROLS\r\n  {\r\n${controls}  }\r\n${extra}  CODE\r\n  {\r\n    BEGIN\r\n    END.\r\n  }\r\n}\r\n`;

  it('keeps an unknown section, counts it and marks the object partial', async () => {
    const r = parseExport(page('', '  FUTURESECTION\r\n  {\r\n    { 1 ;Something ;Foo=Bar }\r\n  }\r\n'));
    expect(r.diagnostics).toEqual([]);
    const s = r.objects[0].sections.find((x) => x.name === 'FUTURESECTION')!;
    expect(s.semanticSupport).toBe('structural-only');
    expect(s.rows![0].properties[0]).toMatchObject({ name: 'Foo', value: 'Bar' });
    expect(r.structuralOnlySections).toBe(1);
  });

  it('leaves a section structural when a row does not match the expected layout', () => {
    const r = parseExport(page('    { 1   ;0   ;Container ;ContainerType=ContentArea }\r\n    { X ;Weird }\r\n'));
    const s = r.objects[0].sections.find((x) => x.name === 'CONTROLS')!;
    expect(s.semanticSupport).toBe('structural-only');
    expect(r.objects[0].elements).toEqual([]);
    expect(r.structuralOnlySections).toBe(1);
  });

  it('does not split rows at brackets inside GUID columns', () => {
    const text = `OBJECT MenuSuite 1 M\r\n{\r\n  MENUNODES\r\n  {\r\n    { MenuItem ;[{6A5F2E10-0C1B-4D7A-9E44-3C2B1A000102}] ;Name=X }\r\n  }\r\n}\r\n`;
    const r = parseExport(text);
    expect(r.diagnostics).toEqual([]);
    expect(r.objects[0].elements[0]).toMatchObject({ elementType: 'MenuItem', id: '[{6A5F2E10-0C1B-4D7A-9E44-3C2B1A000102}]', name: 'X' });
  });
});

describe('S03 target profiles (LNG-012, LNG-014)', () => {
  it('every profile has structural fixture coverage without errors', async () => {
    for (const p of PROFILES) {
      if (p.generation < 2009) continue; // Classic-only profiles: see the next test
      const root = withProfile(p.generation === 2009 ? S03_CLASSIC : S03, p.id);
      const a = await analyzeProject({ root });
      expect(errorsOf(a), p.id).toEqual([]);
      expect(idsOf(a, 'CAL0011'), p.id).toEqual([]);
      // object-types set contains [EventSubscriber]/[Integration]: only NAV 2016+ have events
      expect(idsOf(a, 'CAL0012').length, p.id).toBe(p.generation !== 2009 && !p.events ? 2 : 0);
    }
  });

  it('Classic-only profiles (NAV 4.0, 5.0) flag pages as unavailable and accept forms and dataports', async () => {
    for (const p of PROFILES.filter((x) => x.generation < 2009)) {
      const a = await analyzeProject({ root: withProfile(S03_CLASSIC, p.id) });
      expect(errorsOf(a), p.id).toEqual([]);
      const cal0011 = idsOf(a, 'CAL0011');
      expect(cal0011.length, p.id).toBeGreaterThan(0);
      expect(cal0011.every((f) => /PAG/i.test(f)), p.id).toBe(true);
    }
  });

  it('warns about object types that do not exist in the confirmed profile', async () => {
    const classicIn2018 = await analyzeProject({ root: withProfile(S03_CLASSIC, 'NAV2018') });
    expect(idsOf(classicIn2018, 'CAL0011').sort()).toEqual(['Objects/DAT50000.TXT', 'Objects/FOR50000.TXT']);
    const queryIn2009 = await analyzeProject({ root: withProfile(S03, 'NAV2009R2') });
    expect(idsOf(queryIn2009, 'CAL0011')).toEqual(['Objects/QUE50000.TXT']);
  });

  it('does not apply profile gates in exploration mode (no confirmed profile)', async () => {
    const root = copyFixture(S03_CLASSIC);
    const cfgPath = path.join(root, 'calconfig.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    cfg.target.version = null;
    writeFileSync(cfgPath, JSON.stringify(cfg));
    const a = await analyzeProject({ root });
    expect(idsOf(a, 'CAL0011')).toEqual([]);
    expect(a.coverage.profileConfirmed).toBe(false);
  });
});

describe('S03 symbol packages over all object types (PKG-003, PKG-006)', () => {
  it('stores elements in the package and stays deterministic', async () => {
    const root = copyFixture(S03);
    const first = await createSymbolPackages(root);
    const dir = path.join(root, '.calpackages');
    const pkg = readSymbolPackage(dir, readManifest(dir)!)!;
    const rep = pkg.objects.find((o) => o.key === 'Report:50000')!;
    expect(rep.elements).toHaveLength(8);
    const again = await createSymbolPackages(root);
    expect(again.written.manifest.semanticHash).toBe(first.written.manifest.semanticHash);
  });

  it('concurrent package runs never leave a corrupt state', async () => {
    const root = copyFixture(S03);
    const results = await Promise.allSettled([createSymbolPackages(root), createSymbolPackages(root), createSymbolPackages(root)]);
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(PackageLockedError);
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    const dir = path.join(root, '.calpackages');
    const manifest = readManifest(dir)!;
    expect(readSymbolPackage(dir, manifest)!.objects).toHaveLength(9);
  });

  it('cancelling during binding keeps the previous generation', async () => {
    const root = copyFixture(S03);
    const first = await createSymbolPackages(root);
    editCp850(path.join(root, 'Objects/QUE50000.TXT'), 'CW Customer Balances', 'CW Balances');
    const controller = new AbortController();
    await expect(
      createSymbolPackages(root, { signal: controller.signal, onProgress: (p) => p.phase === 'bind' && controller.abort() }),
    ).rejects.toThrow();
    expect(readManifest(path.join(root, '.calpackages'))!.generation).toBe(first.written.manifest.generation);
  });
});

describe('S03 incremental parsing (PKG-007)', () => {
  it('reuses parses of unchanged content and re-parses changed files only', async () => {
    const { ParseCache } = await import('@cal-workbench/core');
    const root = copyFixture(S03);
    const cache = new ParseCache();
    const first = await analyzeProject({ root, parseCache: cache });
    expect(cache.misses).toBe(9);
    editCp850(path.join(root, 'Objects/QUE50000.TXT'), 'CW Customer Balances', 'CW Balances');
    const second = await analyzeProject({ root, parseCache: cache });
    expect(cache.hits).toBe(8);
    expect(cache.misses).toBe(10);
    expect(cache.size).toBe(9); // the old query parse was dropped
    expect(obj(second, 'Query:50000').name).toBe('CW Balances');
    // same results as an uncached run
    const fresh = await analyzeProject({ root });
    expect(second.snapshotId).toBe(fresh.snapshotId);
    expect(second.diagnostics).toEqual(fresh.diagnostics);
    expect(first.snapshotId).not.toBe(second.snapshotId);
  });
});
