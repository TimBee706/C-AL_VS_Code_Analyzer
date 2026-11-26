import { describe, expect, it } from 'vitest';
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as iconv from 'iconv-lite';
import { analyzeProject, detectUtf8Suspicion, discoverSources, loadConfig, pathKey } from '@cal-workbench/core';
import { copyFixture, editCp850, readCp850, writeCp850 } from '../../../test-support/fixtures';

const errorsOf = (a: Awaited<ReturnType<typeof analyzeProject>>) => a.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.file}:${d.id}`);
/** Errors and warnings: missing objects (CAL0102) are warnings since 0.2. */
const problemsOf = (a: Awaited<ReturnType<typeof analyzeProject>>) => a.diagnostics.filter((d) => d.severity === 'error' || d.severity === 'warning').map((d) => `${d.file}:${d.id}`);

describe('S02 discovery and identity (WS-001..WS-005)', () => {
  it('folder names carry no identity: moving a file keeps the object (WS-001, WS-002)', async () => {
    const root = copyFixture();
    mkdirSync(path.join(root, 'Codeunits/Archive'));
    renameSync(path.join(root, 'Tables/TAB50000.TXT'), path.join(root, 'Codeunits/Archive/whatever.txt'));
    const a = await analyzeProject({ root });
    expect(errorsOf(a)).toEqual([]);
    expect(a.index.get('Table', 50000)?.relativePath).toBe('Codeunits/Archive/whatever.txt');
  });

  it('identity is (type, id): a table and a codeunit with the same id coexist', async () => {
    const a = await analyzeProject({ root: copyFixture() });
    expect(a.index.get('Table', 50000)).toBeDefined();
    expect(a.index.get('Codeunit', 50000)).toBeDefined();
    expect(a.diagnostics.some((d) => d.id === 'CAL0004')).toBe(false);
  });

  it('changing an object id inside the file changes its identity (object rename)', async () => {
    const root = copyFixture();
    editCp850(path.join(root, 'Tables/TAB50000.TXT'), 'OBJECT Table 50000 CW Customer', 'OBJECT Table 50001 CW Customer');
    const a = await analyzeProject({ root });
    expect(a.index.get('Table', 50001)).toBeDefined();
    expect(a.index.get('Table', 50000)).toBeUndefined();
    // codeunit and page still point to 50000: one warning per declaration/property, no member cascade
    expect(errorsOf(a)).toEqual([]);
    expect(problemsOf(a)).toEqual([
      'Codeunits/COD50000.TXT:CAL0102', // TableNo=50000
      'Codeunits/COD50000.TXT:CAL0102',
      'Codeunits/COD50000.TXT:CAL0102',
      'Codeunits/COD50000.TXT:CAL0102',
      'Pages/PAG50000.TXT:CAL0102', // SourceTable=Table50000
    ]);
  });

  it('duplicate identities with different file names and object names are blocked (WS-004)', async () => {
    const root = copyFixture();
    const text = readCp850(path.join(root, 'Tables/TAB50000.TXT')).replace('CW Customer', 'Völlig anderer Name');
    writeCp850(path.join(root, 'Tables/other.txt'), text);
    const a = await analyzeProject({ root });
    expect(a.diagnostics.filter((d) => d.id === 'CAL0004').map((d) => d.file).sort()).toEqual(['Tables/TAB50000.TXT', 'Tables/other.txt']);
  });

  it('deleting a referenced table produces honest errors instead of stale success (WS-012)', async () => {
    const root = copyFixture();
    rmSync(path.join(root, 'Tables/TAB50000.TXT'));
    const a = await analyzeProject({ root });
    expect(a.coverage.filesDiscovered).toBe(2);
    expect(problemsOf(a).every((e) => e === 'Codeunits/COD50000.TXT:CAL0102' || e === 'Pages/PAG50000.TXT:CAL0102')).toBe(true);
    expect(problemsOf(a).length).toBeGreaterThan(0);
  });

  it('respects include/exclude globs case-insensitively and always excludes generated folders (WS-001, WS-005)', () => {
    const root = copyFixture();
    mkdirSync(path.join(root, '.calpackages'));
    writeFileSync(path.join(root, '.calpackages/x.txt'), 'OBJECT Table 1 X');
    mkdirSync(path.join(root, 'Pages/old'));
    writeFileSync(path.join(root, 'Pages/old/PAG1.TXT'), 'OBJECT Page 1 Old');
    const loaded = loadConfig(root);
    loaded.config.sources.exclude.push('Pages/old/**');
    const { files } = discoverSources(root, loaded.config);
    expect(files.map((f) => f.relativePath)).toEqual(['Codeunits/COD50000.TXT', 'Pages/PAG50000.TXT', 'Tables/TAB50000.TXT']);
  });

  it.skipIf(process.platform === 'win32')('does not follow symbolic links, so link loops cannot occur (WS-005)', () => {
    const root = copyFixture();
    symlinkSync(root, path.join(root, 'Tables/loop'), 'dir');
    symlinkSync(path.join(root, 'Tables/TAB50000.TXT'), path.join(root, 'Tables/link.txt'));
    const r = discoverSources(root, loadConfig(root).config);
    expect(r.files).toHaveLength(3);
    expect(r.skippedLinks.sort()).toEqual(['Tables/link.txt', 'Tables/loop']);
  });

  it('keeps nested projects separate (WS-011)', async () => {
    const root = copyFixture();
    const nested = path.join(root, 'Tables/Other');
    cpSync(copyFixture(), nested, { recursive: true });
    const r = discoverSources(root, loadConfig(root).config);
    expect(r.nestedProjects).toEqual(['Tables/Other']);
    const a = await analyzeProject({ root });
    expect(a.diagnostics.some((d) => d.id === 'CAL0004')).toBe(false);
  });
});

describe('S02 source model (WS-006..WS-010)', () => {
  it('handles CRLF, LF and tabs identically and never modifies the source (WS-009)', async () => {
    const crlf = copyFixture();
    const lf = copyFixture();
    for (const rel of ['Tables/TAB50000.TXT', 'Codeunits/COD50000.TXT', 'Pages/PAG50000.TXT']) {
      const text = readCp850(path.join(lf, rel)).replace(/\r\n/g, '\n').replace(/^ {6}/gm, '\t');
      writeCp850(path.join(lf, rel), text);
    }
    const before = readFileSync(path.join(lf, 'Tables/TAB50000.TXT'));
    const mtime = statSync(path.join(lf, 'Tables/TAB50000.TXT')).mtimeMs;
    const a = await analyzeProject({ root: crlf });
    const b = await analyzeProject({ root: lf });
    expect(errorsOf(b)).toEqual([]);
    const sig = (x: typeof a) => x.index.all().map((o) => [o.key, o.fields.map((f) => f.name), o.procedures.map((p) => p.name)]);
    expect(sig(b)).toEqual(sig(a));
    expect(readFileSync(path.join(lf, 'Tables/TAB50000.TXT')).equals(before)).toBe(true);
    expect(statSync(path.join(lf, 'Tables/TAB50000.TXT')).mtimeMs).toBe(mtime);
  });

  it('special characters in field names resolve across files (ß, umlauts)', async () => {
    const root = copyFixture();
    editCp850(path.join(root, 'Codeunits/COD50000.TXT'), 'EXIT(Customer.Name);', 'EXIT(Customer.Straße);');
    const a = await analyzeProject({ root });
    expect(errorsOf(a)).toEqual([]);
    const cu = a.files.find((f) => f.file.relativePath === 'Codeunits/COD50000.TXT')!;
    expect(cu.bind!.references.some((r) => r.target.kind === 'field' && r.target.field.name === 'Straße')).toBe(true);
  });

  it('flags files that look like UTF-8 with a heuristic warning, without changing decoding (WS-007)', async () => {
    const root = copyFixture();
    const file = path.join(root, 'Tables/TAB50000.TXT');
    const text = readCp850(file);
    writeFileSync(file, Buffer.from(text, 'utf8'));
    const a = await analyzeProject({ root });
    const w = a.diagnostics.find((d) => d.id === 'CAL0008')!;
    expect(w).toMatchObject({ severity: 'warning', confidence: 'heuristic', file: 'Tables/TAB50000.TXT' });
    expect(a.diagnostics.find((d) => d.file === 'Tables/TAB50000.TXT' && d.id === 'CAL0008')).toBeDefined();
    // a genuine CP850 file never triggers it
    const clean = await analyzeProject({ root: copyFixture() });
    expect(clean.diagnostics.some((d) => d.id === 'CAL0008')).toBe(false);
    expect(detectUtf8Suspicion(iconv.encode('Straße äöü', 'cp850'))).toBeUndefined();
  });

  it('warns live about characters that cannot be saved as CP850 (WS-010)', async () => {
    const root = copyFixture();
    const cuPath = path.join(root, 'Codeunits/COD50000.TXT');
    const text = readCp850(cuPath).replace("EXIT('');", "EXIT('5 €');");
    const a = await analyzeProject({ root, overlays: new Map([[pathKey(cuPath), { text, uri: 'file:///x' }]]) });
    const w = a.diagnostics.find((d) => d.id === 'CAL0006')!;
    expect(w.severity).toBe('warning');
    expect(w.message).toContain('U+20AC');
    const line = text.split('\r\n')[w.range.start.line];
    expect(line.slice(w.range.start.character, w.range.end.character)).toBe('€');
  });

  it('snapshot ids are stable for equal content and change with any byte (stable snapshots)', async () => {
    const r1 = copyFixture();
    const r2 = copyFixture();
    const a = await analyzeProject({ root: r1 });
    const b = await analyzeProject({ root: r2 });
    expect(a.snapshotId).toBe(b.snapshotId);
    editCp850(path.join(r2, 'Pages/PAG50000.TXT'), 'PageType=Card;', 'PageType=Card; ');
    const c = await analyzeProject({ root: r2 });
    expect(c.snapshotId).not.toBe(a.snapshotId);
  });
});

describe('S02 configuration errors are understandable', () => {
  it('places invalid settings on the offending key in calconfig.json', async () => {
    const root = copyFixture();
    const cfg = path.join(root, 'calconfig.json');
    writeFileSync(cfg, readFileSync(cfg, 'utf8').replace('"NAV2018"', '"NAV2019"').replace('"encoding": "cp850"', '"encodng": "cp850"'));
    const a = await analyzeProject({ root });
    const d = a.diagnostics.filter((x) => x.id === 'CAL0007');
    expect(d.map((x) => x.message)).toEqual(expect.arrayContaining([expect.stringContaining('NAV2019'), expect.stringContaining("Unknown setting 'sources.encodng'")]));
    const text = readFileSync(cfg, 'utf8').split('\n');
    const unknown = d.find((x) => x.message.includes('encodng'))!;
    expect(text[unknown.range.start.line].slice(unknown.range.start.character, unknown.range.end.character)).toBe('"encodng"');
    expect(unknown.file).toBe('calconfig.json');
  });

  it('points to the position of JSON syntax errors', async () => {
    const root = copyFixture();
    writeFileSync(path.join(root, 'calconfig.json'), '{\n  "schemaVersion": 1,\n  "target": { "version": "NAV2018" ,, }\n}\n');
    const a = await analyzeProject({ root });
    const d = a.diagnostics.find((x) => x.id === 'CAL0007')!;
    expect(d.message).toMatch(/not valid JSON/);
    expect(d.range.start.line).toBe(2);
  });
});
