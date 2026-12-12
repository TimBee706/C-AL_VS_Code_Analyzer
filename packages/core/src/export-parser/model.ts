import type { CodeSection, Span, TriggerBody } from '../cal-parser/ast';

/** Object types of the C/AL text export (LNG-012). */
export type ObjectType =
  | 'Table'
  | 'Codeunit'
  | 'Page'
  | 'Form'
  | 'Report'
  | 'XMLport'
  | 'MenuSuite'
  | 'Dataport'
  | 'Query';

export const OBJECT_TYPES: readonly ObjectType[] = ['Table', 'Codeunit', 'Page', 'Form', 'Report', 'XMLport', 'MenuSuite', 'Dataport', 'Query'];

export function normalizeObjectType(raw: string): ObjectType | undefined {
  const lower = raw.toLowerCase();
  return OBJECT_TYPES.find((t) => t.toLowerCase() === lower);
}

/** `Name=Value` entry of a PROPERTIES block or a row. */
export interface PropertyNode extends Span {
  name: string;
  nameSpan: Span;
  /** Raw value text (for code properties: the trigger source). */
  value: string;
  valueSpan: Span;
  /** Present when the value is C/AL code (trigger). */
  trigger?: TriggerBody;
  /** Present when the value is an embedded row block, e.g. `ActionList=ACTIONS { ... }`. */
  section?: SectionNode;
}

export interface FieldNode extends Span {
  id: number;
  idSpan: Span;
  enabled: string;
  name: string;
  nameSpan: Span;
  /** As written, e.g. Code20, Option, Decimal. */
  dataType: string;
  dataTypeSpan: Span;
  /** Upper-case base type (CODE, TEXT, OPTION, ...). */
  baseType: string;
  length?: number;
  properties: PropertyNode[];
  optionMembers?: string[];
  fieldClass?: string;
}

export interface KeyNode extends Span {
  enabled: string;
  fields: string[];
  fieldsSpan: Span;
  properties: PropertyNode[];
}

/** Generic row inside a section we do not model yet (CONTROLS, DATAITEMS, ELEMENTS, ...). */
export interface RowNode extends Span {
  columns: string[];
  properties: PropertyNode[];
  nested: SectionNode[];
}

export type SectionKind = 'properties' | 'fields' | 'keys' | 'code' | 'payload' | 'rows' | 'nested';

export interface SectionNode extends Span {
  /** Keyword as written, e.g. OBJECT-PROPERTIES, FIELDS, CONTROLS. */
  name: string;
  nameSpan: Span;
  kind: SectionKind;
  properties?: PropertyNode[];
  fields?: FieldNode[];
  keys?: KeyNode[];
  rows?: RowNode[];
  code?: CodeSection;
  sections?: SectionNode[];
  /**
   * Processing depth of the section (LNG-011 coverage):
   * - `supported`: declarations and code are analysed.
   * - `declarations`: rows were interpreted as typed elements (controls, data items, ...) and their
   *   object references are checked; expression properties inside them are not bound yet.
   * - `structural-only`: preserved as rows/properties without interpretation.
   * - `payload`: embedded non-C/AL region (layouts).
   */
  semanticSupport: 'supported' | 'declarations' | 'structural-only' | 'payload';
}

/** What an interpreted row represents (S03, LNG-012). */
export type ElementKind = 'control' | 'action' | 'dataItem' | 'column' | 'xmlNode' | 'queryElement' | 'menuNode' | 'label' | 'reportSection' | 'requestControl';

/** A row of CONTROLS, DATASET, DATAITEMS, ELEMENTS, MENUNODES, ... interpreted by object type. */
export interface ElementNode extends Span {
  kind: ElementKind;
  /** Section path the element was declared in, e.g. `CONTROLS`, `REQUESTPAGE/CONTROLS`, `ACTIONS`. */
  section: string;
  /** Type column as written, e.g. Field, Group, DataItem, Column, Element, MenuItem, TextBox. */
  elementType: string;
  /** Control/element id as written (number or GUID); absent for classic data items. */
  id?: string;
  indent?: number;
  name?: string;
  nameSpan?: Span;
  properties: PropertyNode[];
}

export interface ObjectNode extends Span {
  type: ObjectType;
  rawType: string;
  typeSpan: Span;
  id: number;
  idSpan: Span;
  name: string;
  nameSpan: Span;
  sections: SectionNode[];
  /** Interpreted rows of all `declarations` sections, in source order. */
  elements: ElementNode[];
}

export interface ParseDiagnostic extends Span {
  id: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
  category: 'core' | 'coverage';
}

export interface ExportParseResult {
  objects: ObjectNode[];
  diagnostics: ParseDiagnostic[];
  /** Number of regions preserved without semantic analysis. */
  structuralOnlySections: number;
  payloadSections: number;
  /**
   * Expression-valued properties (SourceExpr, CalcFormula, TableRelation, ...) that are preserved
   * but not bound in this release. Each one is counted separately (LNG-011).
   */
  unanalysedProperties: number;
  /** The three counters above by section or property name and object type (0.3.10, B12). */
  structuralDetail: Record<string, number>;
}
