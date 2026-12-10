import type { Range } from '../source-model/line-map';
import type { ElementKind, ObjectType } from '../export-parser/model';

/** Semantic type information used by binder and hover. */
export type TypeInfo =
  | { kind: 'record'; tableId?: number; tableName?: string; temporary?: boolean }
  | { kind: 'object'; objectType: ObjectType; id?: number; name?: string }
  | { kind: 'external'; name: string; detail?: string }
  | { kind: 'option'; members: string[] }
  | { kind: 'array'; dimensions: number[]; element: TypeInfo }
  | { kind: 'simple'; name: string; length?: number }
  | { kind: 'unknown'; reason?: string };

export interface Location {
  uri: string;
  range: Range;
}

export interface FieldSymbol {
  symbolId: string;
  id: number;
  name: string;
  dataType: string;
  length?: number;
  optionMembers?: string[];
  fieldClass?: string;
  location: Location;
}

export interface VariableSymbol {
  symbolId: string;
  name: string;
  exportId?: number;
  typeText: string;
  type: TypeInfo;
  byRef?: boolean;
  location: Location;
}

export interface ProcedureSymbol {
  symbolId: string;
  name: string;
  exportId?: number;
  local: boolean;
  kind: 'procedure' | 'event';
  parameters: VariableSymbol[];
  returnTypeText?: string;
  returnType?: TypeInfo;
  attributes: string[];
  location: Location;
}

/** Control, action, data item, column, XMLport node, query element, menu node or label (S03). */
export interface ElementSymbol {
  symbolId: string;
  kind: ElementKind;
  elementType: string;
  id?: string;
  indent?: number;
  name?: string;
  /** Section path, e.g. CONTROLS, DATASET, REQUESTPAGE/CONTROLS. */
  section: string;
  /** Static object reference of the element (DataItemTable, SourceTable, RunObject, ...). */
  objectRef?: { type: ObjectType; id?: number; name?: string };
  /** Query columns and filters: DataSource and Method (Sum, Count, ...) for columns without a name (0.3.9, B9). */
  dataSource?: string;
  method?: string;
  location: Location;
}

export type ExtractionStatus = 'complete' | 'partial';

export interface ObjectSymbol {
  /** Identity key `<Type>:<Id>` (WS-002). */
  key: string;
  symbolId: string;
  type: ObjectType;
  id: number;
  name: string;
  uri: string;
  relativePath: string;
  location: Location;
  /** Relevant object properties (e.g. TableNo, SourceTable). */
  properties: Record<string, string>;
  fields: FieldSymbol[];
  procedures: ProcedureSymbol[];
  globals: VariableSymbol[];
  elements: ElementSymbol[];
  extraction: ExtractionStatus;
  /** Why extraction is partial (sections not modelled, syntax errors in declarations, ...). */
  extractionNotes: string[];
}

export function objectKey(type: ObjectType, id: number): string {
  return `${type}:${id}`;
}
