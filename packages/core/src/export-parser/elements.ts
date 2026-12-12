import type { Span } from '../cal-parser/ast';
import type { ElementKind, ElementNode, ObjectNode, ObjectType, PropertyNode, RowNode, SectionNode } from './model';

/**
 * Interprets the generic rows of CONTROLS, DATASET, DATAITEMS, ELEMENTS, MENUNODES, ... per object
 * type into typed elements (S03, LNG-001, LNG-012). A section is only upgraded to `declarations`
 * when every row matches the expected layout; otherwise it stays `structural-only` and is counted
 * as an analysis boundary. Nothing is guessed.
 */

/** Properties whose value is an expression, filter or relation that is not bound in this release. */
export const EXPRESSION_PROPERTIES = new Set([
  'SOURCEEXPR',
  'SOURCEFIELD',
  'CALCFORMULA',
  'TABLERELATION',
  'DATAITEMLINK',
  'DATAITEMTABLEVIEW',
  'DATAITEMLINKREFERENCE',
  'SOURCETABLEVIEW',
  'RUNPAGELINK',
  'RUNPAGEVIEW',
  'SUBPAGELINK',
  'SUBPAGEVIEW',
  'LINKFIELDS',
  'LINKTABLE',
  'COLUMNFILTER',
  'DATASOURCE',
]);

type Layout = 'page' | 'form' | 'dataset' | 'xmlport' | 'menu' | 'labels' | 'menuItems';

interface Ctx {
  obj: ObjectNode;
  out: ElementNode[];
}

const columnSpans = (row: RowNode): Span[] => (row as RowNode & { columnSpans?: Span[] }).columnSpans ?? [];
const prop = (props: PropertyNode[], name: string): PropertyNode | undefined => props.find((p) => p.name.toUpperCase() === name.toUpperCase());
const isInt = (s: string | undefined): boolean => s !== undefined && /^\d+$/.test(s);
const isGuid = (s: string | undefined): boolean => s !== undefined && /^\[\{[0-9A-Fa-f-]{36}\}\]$/.test(s);
const isWord = (s: string | undefined): boolean => s !== undefined && /^[A-Za-z][A-Za-z0-9]*$/.test(s);

function named(el: Omit<ElementNode, 'name' | 'nameSpan'>, props: PropertyNode[], fallback?: { name: string; span: Span }): ElementNode {
  const n = prop(props, 'Name');
  if (n) return { ...el, name: n.value, nameSpan: n.valueSpan };
  if (fallback && fallback.name) return { ...el, name: fallback.name, nameSpan: fallback.span };
  return el;
}

/** Turn one row into an element for the layout, or undefined when the row does not match. */
function rowElement(row: RowNode, layout: Layout, kind: ElementKind, section: string): ElementNode | undefined {
  const c = row.columns;
  const spans = columnSpans(row);
  const base = { section, properties: row.properties, start: row.start, end: row.end };
  switch (layout) {
    case 'page': {
      // { Id ; Indent ; Type ; Properties }
      if (!isInt(c[0]) || !(c[1] === '' || isInt(c[1])) || !isWord(c[2])) return undefined;
      return named({ ...base, kind, id: c[0], indent: c[1] ? Number(c[1]) : 0, elementType: c[2] }, row.properties);
    }
    case 'form': {
      // { Id ; Type ; PosX ; PosY ; Width ; Height ; Properties } (classic forms / sections)
      if (!isInt(c[0]) || !isWord(c[1])) return undefined;
      return named({ ...base, kind, id: c[0], elementType: c[1] }, row.properties);
    }
    case 'dataset': {
      // { Id ; Indent ; Type ; Name ; Properties } (report DATASET, query ELEMENTS)
      if (!isInt(c[0]) || !(c[1] === '' || isInt(c[1])) || !isWord(c[2])) return undefined;
      const t = c[2].toUpperCase();
      const k: ElementKind = t === 'DATAITEM' ? 'dataItem' : t === 'COLUMN' ? 'column' : kind;
      return { ...base, kind: k, id: c[0], indent: c[1] ? Number(c[1]) : 0, elementType: c[2], name: c[3] || undefined, nameSpan: c[3] ? spans[3] : undefined };
    }
    case 'xmlport': {
      // { [{GUID}] ; Indent ; NodeName ; NodeType ; SourceType ; Properties }
      if (!isGuid(c[0]) || !(c[1] === '' || isInt(c[1])) || !c[2] || !isWord(c[3]) || !isWord(c[4])) return undefined;
      return { ...base, kind, id: c[0], indent: c[1] ? Number(c[1]) : 0, elementType: `${c[3]} ${c[4]}`, name: c[2], nameSpan: spans[2] };
    }
    case 'menu': {
      // { NodeType ; [{GUID}] ; Properties } — the root row has an empty node type
      if (!(c[0] === '' || isWord(c[0])) || !isGuid(c[1])) return undefined;
      return named({ ...base, kind, id: c[1], elementType: c[0] || 'Root' }, row.properties);
    }
    case 'menuItems': {
      // Classic form menu items: { ID=48; CaptionML=...; OnPush=... } (NAV 4.0, 0.3.3). C/SIDE writes
      // no positional columns; the row scanner reads the leading `ID=48` as a column.
      const idProp = row.properties.find((p) => p.name.toUpperCase() === 'ID')?.value;
      const id = /^ID\s*=\s*(\d+)$/i.exec(c[0] ?? '')?.[1] ?? idProp ?? (isInt(c[0]) ? c[0] : undefined);
      if (!id) return undefined;
      const type = row.properties.find((p) => p.name.toUpperCase() === 'MENUITEMTYPE')?.value;
      const word = c.slice(1).find((v) => isWord(v));
      return named({ ...base, kind, id, elementType: type ?? word ?? 'MenuItem' }, row.properties);
    }
    case 'labels': {
      // { Id ; Name ; Properties }
      if (!isInt(c[0])) return undefined;
      const i = c.findIndex((v, idx) => idx > 0 && v !== '');
      if (i < 0) return undefined;
      return { ...base, kind, id: c[0], elementType: 'Label', name: c[i], nameSpan: spans[i] };
    }
  }
}

/** Interpret all rows of a section; upgrades it to `declarations` on success. */
function interpretRows(ctx: Ctx, section: SectionNode, layout: Layout, kind: ElementKind, pathName: string): boolean {
  const rows = section.rows ?? [];
  const elements: ElementNode[] = [];
  for (const row of rows) {
    const el = rowElement(row, layout, kind, pathName);
    if (!el) return false;
    elements.push(el);
  }
  section.semanticSupport = 'declarations';
  for (let i = 0; i < rows.length; i++) {
    ctx.out.push(elements[i]);
    // Page/Form: embedded action lists inside controls
    for (const p of rows[i].properties) interpretEmbedded(ctx, p);
  }
  return true;
}

/** ActionList=ACTIONS { ... } and MenuItems=MENUITEMS { ... } property blocks. */
function interpretEmbedded(ctx: Ctx, p: PropertyNode): void {
  if (!p.section) return;
  // Classic form menu items: { Id ; MenuItem ; Properties } like form controls (0.3.1, L-Form);
  // their OnPush triggers are bound with the form's record context.
  const layout: Layout = p.section.name === 'MENUITEMS' ? 'menuItems' : 'page';
  interpretRows(ctx, p.section, layout, 'action', p.section.name);
}

/** REQUESTPAGE / REQUESTFORM: { PROPERTIES { } CONTROLS { } } */
function interpretRequest(ctx: Ctx, section: SectionNode, layout: Layout): boolean {
  if (section.kind !== 'nested') return false;
  let ok = true;
  for (const inner of section.sections ?? []) {
    if (inner.kind === 'properties') {
      inner.semanticSupport = 'declarations';
      for (const p of inner.properties ?? []) interpretEmbedded(ctx, p);
      continue;
    }
    if (inner.name === 'CONTROLS' && inner.kind === 'rows') ok = interpretRows(ctx, inner, layout, 'requestControl', `${section.name}/CONTROLS`) && ok;
    else ok = false;
  }
  if (ok) section.semanticSupport = 'declarations';
  return ok;
}

/**
 * Classic DATAITEMS (Forms-era reports and dataports): every row holds nested PROPERTIES and
 * optionally SECTIONS (report) or FIELDS (dataport).
 */
function interpretClassicDataItems(ctx: Ctx, section: SectionNode, objectType: ObjectType): boolean {
  const rows = section.rows ?? [];
  const staged: ElementNode[] = [];
  for (const row of rows) {
    const props = row.nested.find((n) => n.name === 'PROPERTIES' && n.kind === 'properties');
    if (!props || row.columns.some((c) => c !== '')) return false;
    const properties = props.properties ?? [];
    const indent = prop(properties, 'DataItemIndent');
    const table = prop(properties, 'DataItemTable');
    staged.push({
      kind: 'dataItem',
      section: 'DATAITEMS',
      elementType: 'DataItem',
      indent: indent && isInt(indent.value) ? Number(indent.value) : 0,
      properties,
      start: row.start,
      end: row.end,
      ...(prop(properties, 'Name') ? { name: prop(properties, 'Name')!.value, nameSpan: prop(properties, 'Name')!.valueSpan } : table ? { name: table.value, nameSpan: table.valueSpan } : {}),
    });
    props.semanticSupport = 'declarations';
    for (const nested of row.nested) {
      if (nested === props) continue;
      if (objectType === 'Report' && nested.name === 'SECTIONS' && nested.kind === 'rows') {
        if (!interpretClassicSections(ctx, nested, staged)) return false;
      } else if (objectType === 'Dataport' && nested.name === 'FIELDS' && nested.kind === 'rows') {
        for (const f of nested.rows ?? []) {
          // { StartPos ; Width ; SourceExpr ; Properties } — fixed-width/variable dataport fields
          const spans = columnSpans(f);
          const exprIdx = f.columns.length >= 3 ? 2 : -1;
          if (exprIdx < 0 || !f.columns[exprIdx]) return false;
          staged.push({ kind: 'column', section: 'DATAITEMS/FIELDS', elementType: 'DataportField', name: f.columns[exprIdx], nameSpan: spans[exprIdx], properties: f.properties, start: f.start, end: f.end });
        }
        nested.semanticSupport = 'declarations';
      } else return false;
    }
  }
  section.semanticSupport = 'declarations';
  ctx.out.push(...staged);
  return true;
}

function interpretClassicSections(ctx: Ctx, sections: SectionNode, staged: ElementNode[]): boolean {
  for (const row of sections.rows ?? []) {
    const props = row.nested.find((n) => n.name === 'PROPERTIES' && n.kind === 'properties');
    if (!props) return false;
    const properties = props.properties ?? [];
    const type = prop(properties, 'SectionType');
    staged.push({ kind: 'reportSection', section: 'DATAITEMS/SECTIONS', elementType: type?.value ?? 'Section', properties, start: row.start, end: row.end });
    props.semanticSupport = 'declarations';
    for (const nested of row.nested) {
      if (nested === props) continue;
      if (nested.name !== 'CONTROLS' || nested.kind !== 'rows') return false;
      const sub: Ctx = { obj: ctx.obj, out: [] };
      if (!interpretRows(sub, nested, 'form', 'control', 'DATAITEMS/SECTIONS/CONTROLS')) return false;
      staged.push(...sub.out);
    }
  }
  sections.semanticSupport = 'declarations';
  return true;
}

function interpretSection(ctx: Ctx, section: SectionNode): void {
  const t = ctx.obj.type;
  const name = section.name;
  if (section.kind === 'properties') {
    for (const p of section.properties ?? []) interpretEmbedded(ctx, p);
    return;
  }
  if (section.kind === 'rows' && (section.rows ?? []).length === 0 && section.semanticSupport === 'structural-only') {
    section.semanticSupport = 'declarations'; // empty: nothing left unanalysed
    return;
  }
  if (section.kind !== 'rows' && section.kind !== 'nested') return;
  switch (`${t}:${name}`) {
    case 'Page:CONTROLS':
      interpretRows(ctx, section, 'page', 'control', name);
      return;
    case 'Form:CONTROLS':
      interpretRows(ctx, section, 'form', 'control', name);
      return;
    case 'Report:DATASET':
      interpretRows(ctx, section, 'dataset', 'column', name);
      return;
    case 'Query:ELEMENTS':
      interpretRows(ctx, section, 'dataset', 'queryElement', name);
      return;
    case 'XMLport:ELEMENTS':
      interpretRows(ctx, section, 'xmlport', 'xmlNode', name);
      return;
    case 'MenuSuite:MENUNODES':
      interpretRows(ctx, section, 'menu', 'menuNode', name);
      return;
    case 'Report:LABELS':
      interpretRows(ctx, section, 'labels', 'label', name);
      return;
    case 'Report:REQUESTPAGE':
    case 'XMLport:REQUESTPAGE':
      interpretRequest(ctx, section, 'page');
      return;
    case 'Report:REQUESTFORM':
    case 'Dataport:REQUESTFORM':
      interpretRequest(ctx, section, 'form');
      return;
    case 'Report:DATAITEMS':
    case 'Dataport:DATAITEMS':
      if (section.kind === 'rows') interpretClassicDataItems(ctx, section, t);
      return;
  }
}

function countUnanalysed(props: PropertyNode[], detail?: Record<string, number>, type = ''): number {
  let n = 0;
  for (const p of props) {
    // embedded ACTIONS blocks are counted through their own elements
    if (!p.section && EXPRESSION_PROPERTIES.has(p.name.toUpperCase())) {
      n++;
      if (detail) {
        const k = unanalysedPropertyKey(p.name, type);
        detail[k] = (detail[k] ?? 0) + 1;
      }
    }
  }
  return n;
}

export interface InterpretResult {
  structuralOnlySections: number;
  unanalysedProperties: number;
  detail: Record<string, number>;
}

/** Coverage breakdown key of an expression property that is preserved but not bound (B12). */
export function unanalysedPropertyKey(name: string, objectType: string): string {
  return `property ${name.toUpperCase()} not analysed (${objectType})`;
}

/** Fill `obj.elements` and return the coverage counters of the object. */
export function interpretObject(obj: ObjectNode): InterpretResult {
  const ctx: Ctx = { obj, out: [] };
  for (const section of obj.sections) interpretSection(ctx, section);
  obj.elements = ctx.out;

  let structuralOnly = 0;
  const detail: Record<string, number> = {};
  const visit = (s: SectionNode) => {
    if (s.semanticSupport === 'structural-only') {
      structuralOnly++;
      const k = `section ${s.name} kept structurally (${obj.type})`;
      detail[k] = (detail[k] ?? 0) + 1;
      return; // nested content of an uninterpreted region is part of the same boundary
    }
    for (const inner of s.sections ?? []) visit(inner);
    for (const r of s.rows ?? []) {
      for (const n of r.nested) visit(n);
      for (const p of r.properties) if (p.section) visit(p.section);
    }
    for (const p of s.properties ?? []) if (p.section) visit(p.section);
  };
  for (const s of obj.sections) visit(s);

  let unanalysed = 0;
  for (const s of obj.sections) {
    if (s.kind === 'properties' && s.name === 'PROPERTIES') unanalysed += countUnanalysed(s.properties ?? [], detail, obj.type);
    if (s.kind === 'fields') for (const f of s.fields ?? []) unanalysed += countUnanalysed(f.properties, detail, obj.type);
  }
  for (const el of obj.elements) unanalysed += countUnanalysed(el.properties, detail, obj.type);
  return { structuralOnlySections: structuralOnly, unanalysedProperties: unanalysed, detail };
}
