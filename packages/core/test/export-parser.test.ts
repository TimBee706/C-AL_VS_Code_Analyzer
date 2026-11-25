import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { parseExport } from '@cal-workbench/core';
import { readCp850, S01 } from '../../../test-support/fixtures';

const table = readCp850(path.join(S01, 'Tables/TAB50000.TXT'));
const codeunit = readCp850(path.join(S01, 'Codeunits/COD50000.TXT'));
const page = readCp850(path.join(S01, 'Pages/PAG50000.TXT'));

describe('export parser on the synthetic S01 table (LNG-001, LNG-002)', () => {
  const r = parseExport(table);
  const obj = r.objects[0];

  it('reads identity from content, not from the file name (WS-002)', () => {
    expect(r.diagnostics).toEqual([]);
    expect(r.objects).toHaveLength(1);
    expect([obj.type, obj.id, obj.name]).toEqual(['Table', 50000, 'CW Customer']);
    expect(table.slice(obj.nameSpan.start, obj.nameSpan.end)).toBe('CW Customer');
  });

  it('extracts all sections in order', () => {
    expect(obj.sections.map((s) => s.name)).toEqual(['OBJECT-PROPERTIES', 'PROPERTIES', 'FIELDS', 'KEYS', 'FIELDGROUPS', 'CODE']);
  });

  it('extracts fields with exact name spans, types, multi-line properties and triggers', () => {
    const fields = obj.sections.find((s) => s.kind === 'fields')!.fields!;
    expect(fields.map((f) => [f.id, f.name, f.dataType])).toEqual([
      [1, 'No.', 'Code20'],
      [2, 'Name', 'Text50'],
      [3, 'Search Name', 'Code50'],
      [4, 'Straße', 'Text50'],
      [5, 'Blocked', 'Option'],
      [6, 'Balance (LCY)', 'Decimal'],
    ]);
    for (const f of fields) expect(table.slice(f.nameSpan.start, f.nameSpan.end)).toBe(f.name);
    expect(fields[0].length).toBe(20);
    expect(fields[0].properties.map((p) => p.name)).toEqual(['CaptionML', 'NotBlank']);
    expect(fields[0].properties[0].value).toContain('ENU=No.');
    expect(fields[1].properties[0].trigger?.body?.statements.length).toBe(1);
    expect(fields[4].optionMembers).toEqual([' ', 'Ship', 'Invoice', 'All']);
  });

  it('extracts keys and the CODE section', () => {
    const keys = obj.sections.find((s) => s.kind === 'keys')!.keys!;
    expect(keys.map((k) => k.fields)).toEqual([['No.'], ['Search Name']]);
    const code = obj.sections.find((s) => s.kind === 'code')!.code!;
    expect(code.variables.map((v) => v.name.name)).toEqual(['Text000']);
    expect(code.procedures.map((p) => [p.name.name, p.local])).toEqual([
      ['IsBlocked', false],
      ['CheckName', true],
    ]);
  });

  it('parses the codeunit including the OnRun trigger property', () => {
    const c = parseExport(codeunit);
    expect(c.diagnostics).toEqual([]);
    const props = c.objects[0].sections.find((s) => s.name === 'PROPERTIES')!.properties!;
    expect(props.map((p) => p.name)).toEqual(['TableNo', 'OnRun']);
    expect(props[1].trigger).toBeDefined();
  });

  it('interprets page controls as declarations and counts unbound expressions (S03, LNG-011)', () => {
    const p = parseExport(page);
    expect(p.diagnostics).toEqual([]);
    const controls = p.objects[0].sections.find((s) => s.name === 'CONTROLS')!;
    expect(controls.semanticSupport).toBe('declarations');
    expect(controls.rows).toHaveLength(4);
    expect(controls.rows![2].properties[0]).toMatchObject({ name: 'SourceExpr', value: '"No."' });
    expect(p.objects[0].elements.map((e) => [e.id, e.indent, e.elementType])).toEqual([
      ['1', 0, 'Container'],
      ['2', 1, 'Group'],
      ['3', 2, 'Field'],
      ['4', 2, 'Field'],
    ]);
    expect(p.structuralOnlySections).toBe(0);
    expect(p.unanalysedProperties).toBe(2); // two SourceExpr
  });
});

describe('export parser edge cases', () => {
  it('reports more than one object per file and indexes none (WS-003)', () => {
    const two = `${table}\r\n${codeunit}`;
    const r = parseExport(two);
    expect(r.objects).toHaveLength(2);
    expect(r.diagnostics.map((d) => d.id)).toEqual(['CAL0002']);
  });

  it('warns about files without an object header (WS-003)', () => {
    const r = parseExport('Just some notes\r\n');
    expect(r.objects).toHaveLength(0);
    expect(r.diagnostics[0]).toMatchObject({ id: 'CAL0003', severity: 'warning' });
  });

  it('treats RDLDATA as an embedded payload region, not C/AL (LNG-013)', () => {
    const report = [
      'OBJECT Report 50000 Payload',
      '{',
      '  PROPERTIES',
      '  {',
      '  }',
      '  RDLDATA',
      '  {',
      '    <?xml version="1.0"?><Report>{ not code BEGIN</Report>',
      '    END_OF_RDLDATA',
      '  }',
      '}',
      '',
    ].join('\r\n');
    const r = parseExport(report);
    expect(r.diagnostics).toEqual([]);
    expect(r.objects[0].sections.map((s) => [s.name, s.kind])).toEqual([
      ['PROPERTIES', 'properties'],
      ['RDLDATA', 'payload'],
    ]);
    expect(r.payloadSections).toBe(1);
  });

  it('reports a syntax error in trigger code with its position and keeps parsing', () => {
    const broken = table.replace('ERROR(Text000);', 'ERROR(Text000;');
    const r = parseExport(broken);
    expect(r.objects).toHaveLength(1);
    const err = r.diagnostics.find((d) => d.id === 'CAL0010')!;
    expect(err).toBeDefined();
    expect(broken.slice(err.start, err.end)).toBe(';');
    // later sections are still extracted
    expect(r.objects[0].sections.map((s) => s.name)).toContain('CODE');
  });
});
