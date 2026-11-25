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
  /** Whether the content is semantically analysed in this release (LNG-011 coverage). */
  semanticSupport: 'supported' | 'structural-only' | 'payload';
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
}
