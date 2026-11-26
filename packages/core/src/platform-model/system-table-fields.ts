import type { ObjectSymbol } from '../symbols/model';

/**
 * Fields of the system tables whose layout is stable from Navision 4.0 to NAV 2018 (L2). Each list
 * is the union over all supported versions, so a field that exists in only some versions is never
 * reported as unknown. Option members are modelled only where they are stable across versions
 * (object types, period types, field classes; 0.3.1, L2); other option fields carry no members and
 * their values are not checked. Tables that are not listed here stay an analysis boundary.
 */
/** Object types, union over NAV 4.0–2018, at their ordinal positions. */
const OBJECT_TYPES = ['TableData', 'Table', 'Form', 'Report', 'Dataport', 'Codeunit', 'XMLport', 'MenuSuite', 'Page', 'Query', 'System', 'FieldNumber'];
const OPTIONS: Record<string, string[]> = {
  '2000000001/1': OBJECT_TYPES,
  '2000000038/1': OBJECT_TYPES,
  '2000000058/1': OBJECT_TYPES,
  '2000000007/1': ['Date', 'Week', 'Month', 'Quarter', 'Year'],
  '2000000041/7': ['Normal', 'FlowField', 'FlowFilter'],
};

/**
 * Localised option names seen in real exports (option names of system tables follow the language of
 * the C/SIDE installation: `Calendar."Period Type"::Jahr` in a German database, 0.3.2).
 */
const LOCALISED_OPTIONS: Record<string, string[]> = {
  '2000000007/1': ['Tag', 'Woche', 'Monat', 'Quartal', 'Jahr'],
};

/** Option names accepted besides the modelled English ones for a system table field. */
export function localisedSystemOptions(tableId: number | undefined, fieldId: number): string[] {
  return tableId === undefined ? [] : LOCALISED_OPTIONS[`${tableId}/${fieldId}`] ?? [];
}

const MODELS: { id: number; name: string; fields: [number, string, string][] }[] = [
  {
    id: 2000000001,
    name: 'Object',
    fields: [
      [1, 'Type', 'Option'], [2, 'Company Name', 'Text30'], [3, 'ID', 'Integer'], [4, 'Name', 'Text30'], [5, 'Modified', 'Boolean'],
      [6, 'Compiled', 'Boolean'], [7, 'BLOB Reference', 'BLOB'], [8, 'BLOB Size', 'Integer'], [9, 'DBM Table No.', 'Integer'],
      [10, 'Date', 'Date'], [11, 'Time', 'Time'], [12, 'Version List', 'Text80'], [13, 'Caption', 'Text250'], [14, 'Locked', 'Boolean'],
      [15, 'Locked By', 'Code132'],
    ],
  },
  {
    id: 2000000007,
    name: 'Date',
    fields: [[1, 'Period Type', 'Option'], [2, 'Period Start', 'Date'], [3, 'Period End', 'Date'], [4, 'Period No.', 'Integer'], [5, 'Period Name', 'Text30']],
  },
  { id: 2000000026, name: 'Integer', fields: [[1, 'Number', 'Integer']] },
  {
    id: 2000000038,
    name: 'AllObj',
    fields: [[1, 'Object Type', 'Option'], [3, 'Object ID', 'Integer'], [6, 'Object Name', 'Text30'], [7, 'App Package ID', 'GUID']],
  },
  {
    id: 2000000041,
    name: 'Field',
    fields: [
      [1, 'TableNo', 'Integer'], [2, 'No.', 'Integer'], [3, 'TableName', 'Text30'], [4, 'FieldName', 'Text30'], [5, 'Type', 'Option'],
      [6, 'Len', 'Integer'], [7, 'Class', 'Option'], [8, 'Enabled', 'Boolean'], [9, 'Type Name', 'Text30'], [20, 'Field Caption', 'Text80'],
      [21, 'RelationTableNo', 'Integer'], [22, 'RelationFieldNo', 'Integer'], [23, 'SQLDataType', 'Option'], [24, 'OptionString', 'Text250'],
      [25, 'ObsoleteState', 'Option'], [26, 'ObsoleteReason', 'Text250'], [27, 'DataClassification', 'Option'],
    ],
  },
  {
    id: 2000000058,
    name: 'AllObjWithCaption',
    fields: [[1, 'Object Type', 'Option'], [3, 'Object ID', 'Integer'], [6, 'Object Name', 'Text30'], [7, 'Object Caption', 'Text249'], [8, 'Object Subtype', 'Text30'], [9, 'App Package ID', 'GUID']],
  },
];

const cache = new Map<number, ObjectSymbol>();

/** A synthetic table symbol for a modelled system table, or undefined (not modelled). */
export function systemTableSymbol(id: number | undefined, name: string | undefined): ObjectSymbol | undefined {
  const m = MODELS.find((t) => (id !== undefined ? t.id === id : t.name.toUpperCase() === name?.trim().toUpperCase()));
  if (!m) return undefined;
  let sym = cache.get(m.id);
  if (!sym) {
    const location = { uri: '', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
    sym = {
      key: `Table:${m.id}`,
      symbolId: `system:Table:${m.id}`,
      type: 'Table',
      id: m.id,
      name: m.name,
      uri: '',
      relativePath: '',
      location,
      properties: {},
      fields: m.fields.map(([fid, fname, dataType]) => {
        const t = /^([A-Za-z]+?)(\d+)?$/.exec(dataType);
        return { symbolId: `system:Table:${m.id}/field:${fid}`, id: fid, name: fname, dataType, length: t?.[2] ? Number(t[2]) : undefined, optionMembers: OPTIONS[`${m.id}/${fid}`] ?? [], location };
      }),
      procedures: [],
      globals: [],
      elements: [],
      extraction: 'complete',
      extractionNotes: ['system table (built-in model)'],
    };
    cache.set(m.id, sym);
  }
  return sym;
}
