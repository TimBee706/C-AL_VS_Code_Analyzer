import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { analyzeProject, pathKey, targetLocation } from '@cal-workbench/core';
import { copyFixture, editCp850, positionOf, readCp850, S01 } from '../../../test-support/fixtures';

/**
 * S01 acceptance (Given/When/Then from the plan §10.2):
 * Given a table with a field and a codeunit with a record variable,
 * When the field access is valid, Then definition navigates to the field and no error is reported.
 * When the field name is invalid, Then a real error with the right position is reported.
 * When the error is fixed, Then the diagnostic disappears.
 */
describe('S01 vertical slice', () => {
  it('valid field access: no errors, reference resolves to the field declaration', async () => {
    const a = await analyzeProject({ root: S01 });
    expect(a.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(a.coverage.objectsIndexed).toBe(3);

    const cuFile = a.files.find((f) => f.file.relativePath === 'Codeunits/COD50000.TXT')!;
    const text = cuFile.file.text;
    const pos = positionOf(text, 'EXIT(Customer.Name)', 'EXIT(Customer.'.length + 1);
    const offset = cuFile.file.lineMap.offsetAt(pos);
    const ref = cuFile.bind!.references.find((r) => r.start <= offset && offset <= r.end)!;
    expect(ref.target.kind).toBe('field');
    const loc = targetLocation(ref.target)!;
    expect(loc.uri.endsWith('Tables/TAB50000.TXT')).toBe(true);
    const tableText = readCp850(path.join(S01, 'Tables/TAB50000.TXT'));
    expect(loc.range.start).toEqual(positionOf(tableText, 'Name                ;Text50'));
  });

  it('quoted field names, field arguments of built-ins and WITH resolve to fields', async () => {
    const a = await analyzeProject({ root: S01 });
    const cuFile = a.files.find((f) => f.file.relativePath === 'Codeunits/COD50000.TXT')!;
    const fieldRefs = cuFile.bind!.references.filter((r) => r.target.kind === 'field').map((r) => cuFile.file.text.slice(r.start, r.end));
    expect(fieldRefs).toEqual(expect.arrayContaining(['"No."', '"Search Name"', 'Blocked', 'Name']));
  });

  it('invalid field: real error at the exact position; fixing it removes the error', async () => {
    const root = copyFixture();
    const cu = path.join(root, 'Codeunits/COD50000.TXT');
    editCp850(cu, 'EXIT(Customer.Name)', 'EXIT(Customer.Nmae)');
    const a = await analyzeProject({ root });
    const errors = a.diagnostics.filter((d) => d.severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ id: 'CAL0101', file: 'Codeunits/COD50000.TXT', confidence: 'certain' });
    const text = readCp850(cu);
    const start = positionOf(text, 'Nmae)');
    expect(errors[0].range).toEqual({ start, end: { line: start.line, character: start.character + 4 } });

    editCp850(cu, 'EXIT(Customer.Nmae)', 'EXIT(Customer.Name)');
    const b = await analyzeProject({ root });
    expect(b.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('is not a hard-coded diagnostic: renaming the field in the table makes the old access invalid', async () => {
    const root = copyFixture();
    editCp850(path.join(root, 'Tables/TAB50000.TXT'), ';Name                ;Text50', ';Full Name           ;Text50');
    const a = await analyzeProject({ root });
    const ids = a.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.file}:${d.id}`);
    expect(ids).toContain('Codeunits/COD50000.TXT:CAL0101');
    expect(ids).toContain('Tables/TAB50000.TXT:CAL0101'); // TESTFIELD(Name) inside the table
  });

  it('unsaved editor overlay is analysed without touching the file on disk (J2)', async () => {
    const cuPath = path.join(S01, 'Codeunits/COD50000.TXT');
    const text = readCp850(cuPath).replace('Cust.MODIFY;', 'Cust.MODIFYY;');
    const a = await analyzeProject({ root: S01, overlays: new Map([[pathKey(cuPath), { text, uri: 'file:///overlay/COD50000.TXT' }]]) });
    const err = a.diagnostics.find((d) => d.severity === 'error')!;
    expect(err.id).toBe('CAL0101');
    expect(err.uri).toBe('file:///overlay/COD50000.TXT');
    expect(readCp850(cuPath)).not.toContain('MODIFYY');
  });

  it('missing table: one warning at the declaration, no cascade of member errors (PKG-009)', async () => {
    const root = copyFixture();
    editCp850(path.join(root, 'Codeunits/COD50000.TXT'), 'Customer@1000 : Record 50000', 'Customer@1000 : Record 18');
    const a = await analyzeProject({ root });
    expect(a.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(a.diagnostics.filter((d) => d.severity === 'warning').map((e) => e.id)).toEqual(['CAL0102']);
    expect(a.coverage.unresolvedStaticReferences).toBe(1);
  });

  it('LOCAL procedures are not callable from other objects', async () => {
    const root = copyFixture();
    editCp850(path.join(root, 'Codeunits/COD50000.TXT'), 'IF Customer.IsBlocked THEN', 'IF Customer.CheckName THEN');
    const a = await analyzeProject({ root });
    expect(a.diagnostics.filter((d) => d.severity === 'error').map((d) => d.id)).toEqual(['CAL0104']);
    expect(a.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.id)).toContain('CAL0114');
  });

  it('duplicate object identities are blocked, not merged (WS-004)', async () => {
    const root = copyFixture();
    const { copyFileSync } = await import('node:fs');
    copyFileSync(path.join(root, 'Tables/TAB50000.TXT'), path.join(root, 'Tables/TAB50000-copy.TXT'));
    const a = await analyzeProject({ root });
    const dup = a.diagnostics.filter((d) => d.id === 'CAL0004');
    expect(dup).toHaveLength(2);
    expect(dup[0].relatedInformation?.[0].message).toMatch(/TAB50000/);
    expect(a.index.get('Table', 50000)).toBeUndefined();
  });

  it('reports honest coverage (complete only for the supported scope)', async () => {
    const a = await analyzeProject({ root: S01 });
    expect(a.coverage).toMatchObject({ filesDiscovered: 3, filesParsed: 3, objectsIndexed: 3, extractionGaps: 0, status: 'complete-for-supported-scope', profileConfirmed: true });
    // S05: page SourceExpr is bound (S04) and option members are validated, so nothing in this slice is unsupported
    expect(a.coverage.unsupportedConstructs).toBe(0);
    // S03: the page has no code, so no CAL9002; its SourceExpr properties are counted instead
    expect(a.files.find((f) => f.file.relativePath === 'Pages/PAG50000.TXT')!.parse!.unanalysedProperties).toBe(2);
  });
});
