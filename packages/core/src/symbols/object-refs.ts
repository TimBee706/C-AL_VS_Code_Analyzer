import type { Span } from '../cal-parser/ast';
import { normalizeObjectType, ObjectType, PropertyNode } from '../export-parser/model';

/** A static object reference written in a property value (S03). */
export interface StaticObjectRef {
  type: ObjectType;
  id?: number;
  name?: string;
  property: string;
  span: Span;
}

/** Properties that hold `<Type><Id>` (or `<Type> <Id>`) references; value = expected type when implicit. */
const TYPED_REF_PROPERTIES: Record<string, ObjectType | undefined> = {
  SOURCETABLE: 'Table',
  DATAITEMTABLE: 'Table',
  RUNOBJECT: undefined,
  PAGEPARTID: 'Page',
  LOOKUPPAGEID: 'Page',
  DRILLDOWNPAGEID: 'Page',
  LOOKUPFORMID: 'Form',
  DRILLDOWNFORMID: 'Form',
  CARDPAGEID: 'Page',
};

const REF = /^([A-Za-z]+)\s*(\d+)$/;

function parseRef(value: string, expected: ObjectType | undefined): { type: ObjectType; id: number } | undefined {
  const m = REF.exec(value.trim());
  if (!m) return undefined;
  const type = normalizeObjectType(m[1]);
  if (!type || (expected && type !== expected)) return undefined;
  return { type, id: Number(m[2]) };
}

/**
 * Static object references in one property list. Only unambiguous forms are returned; anything else
 * (expressions, filters) is left to the analysis boundary counters.
 */
export function objectRefsOf(properties: PropertyNode[], ownerType: ObjectType): StaticObjectRef[] {
  const refs: StaticObjectRef[] = [];
  const byName = new Map(properties.map((p) => [p.name.toUpperCase(), p]));
  for (const p of properties) {
    if (p.trigger || p.section) continue;
    const key = p.name.toUpperCase();
    if (key in TYPED_REF_PROPERTIES) {
      const expected = TYPED_REF_PROPERTIES[key];
      const r = parseRef(p.value, expected);
      if (r) refs.push({ ...r, property: p.name, span: p.valueSpan });
      else if (key === 'CARDPAGEID' && p.value.trim()) refs.push({ type: 'Page', name: p.value.trim(), property: p.name, span: p.valueSpan });
    } else if (key === 'TABLENO' && (ownerType === 'Codeunit' || ownerType === 'Report' || ownerType === 'XMLport') && /^\d+$/.test(p.value.trim())) {
      refs.push({ type: 'Table', id: Number(p.value), property: p.name, span: p.valueSpan });
    } else if (key === 'RUNOBJECTID' && /^\d+$/.test(p.value.trim())) {
      // MenuSuite: RunObjectType=Page; RunObjectID=21
      const t = byName.get('RUNOBJECTTYPE');
      const type = t ? normalizeObjectType(t.value.trim()) : undefined;
      if (type) refs.push({ type, id: Number(p.value), property: p.name, span: p.valueSpan });
    }
  }
  return refs;
}
