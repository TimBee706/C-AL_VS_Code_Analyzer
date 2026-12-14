import type {
  Expression,
  Identifier,
  ProcedureDecl,
  Span,
  Statement,
  TriggerBody,
  TypeRef,
  VariableDecl,
} from '../cal-parser/ast';
import type { ObjectNode, ObjectType, PropertyNode } from '../export-parser/model';
import { unanalysedPropertyKey } from '../export-parser/elements';
import type { SourceFile } from '../source-model/source-file';
import type { Range } from '../source-model/line-map';
import type { CalDiagnostic } from '../analyzers/diagnostics';
import { objectRefsOf } from '../symbols/object-refs';
import { parseTableRelation, RelName } from './table-relation';
import { parseStandaloneExpression } from '../cal-parser/parser';
import { helpUriFor } from '../analyzers/diagnostics';
import {
  CODEUNIT_METHODS,
  GLOBAL_FUNCTION_ARITY,
  GLOBAL_FUNCTIONS,
  OBJECT_NAMESPACES,
  OBJECT_VARIABLE_METHODS,
  QUERY_COLUMN_METHODS,
  RECORD_METHOD_ARITY,
  SIMPLE_TYPE_METHODS,
  GLOBAL_FUNCTION_RESULT,
  RECORD_METHOD_RESULT,
  TYPES_WITHOUT_METHODS,
  RECORD_FIELD_ARGUMENTS,
  RECORD_METHODS,
  SYSTEM_OPTION_TYPES,
} from '../platform-model/builtins';
import { SYSTEM_TABLE_MIN_ID } from '../platform-model/system-objects';
import { localisedSystemOptions, systemTableSymbol } from '../platform-model/system-table-fields';
import type { FieldSymbol, ObjectSymbol, ProcedureSymbol, TypeInfo, VariableSymbol } from '../symbols/model';
import { objectKey } from '../symbols/model';
import { formatType, typeInfoFromField, typeInfoFromRef, variableSymbol } from '../symbols/extract';
import type { ProjectIndex } from '../symbols/index-store';

export type SymbolTarget =
  | { kind: 'field'; object: ObjectSymbol; field: FieldSymbol }
  | { kind: 'variable'; variable: VariableSymbol; scope: 'local' | 'parameter' | 'global' | 'return' | 'implicit' }
  | { kind: 'procedure'; object: ObjectSymbol; procedure: ProcedureSymbol }
  | { kind: 'object'; object: ObjectSymbol }
  | { kind: 'builtin'; name: string; receiver?: string };

export interface Reference {
  start: number;
  end: number;
  range: Range;
  target: SymbolTarget;
}

export interface BindCoverage {
  unresolvedNames: number;
  unsupportedConstructs: number;
  missingExternalMetadata: number;
  unresolvedStaticReferences: number;
  /** Expression properties (SourceExpr) that were parsed and bound (subtracted from the parser count). */
  boundProperties: number;
  /** Bound expression properties by breakdown key of the parser (B12). */
  boundDetail: Record<string, number>;
  /** Counts per counter and construct, e.g. `unsupportedConstructs: methods of DIALOG` (0.3.9, B12). */
  breakdown: Record<string, number>;
}

/** A procedure or trigger body with the names visible in it (S08: completion, signature help). */
export interface CodeScope {
  /** Offsets of the whole procedure/trigger (declarations and body). */
  start: number;
  end: number;
  /** Locals, parameters, return variable and implicit variables (Rec, CurrPage, data items, ...). */
  variables: VariableSymbol[];
  /** Record whose fields are visible unqualified (table, SourceTable, data item). */
  implicitRecord?: Extract<TypeInfo, { kind: 'record' }>;
  procedure?: string;
}

export interface BindResult {
  references: Reference[];
  diagnostics: CalDiagnostic[];
  coverage: BindCoverage;
  scopes: CodeScope[];
}

interface RecordCtx {
  type: Extract<TypeInfo, { kind: 'record' }>;
  table?: ObjectSymbol;
  /** found & complete | not in project | present but not fully extracted */
  status: 'found' | 'missing' | 'partial';
}

interface Scope {
  locals: Map<string, VariableSymbol>;
  parameters: Map<string, VariableSymbol>;
  returnVar?: VariableSymbol;
  implicit: Map<string, VariableSymbol>;
  implicitRecord?: RecordCtx;
  withStack: RecordCtx[];
  /** Set inside procedures: whether the procedure declares a return value (S05). */
  procedure?: { name: string; hasReturn: boolean };
}

interface Typed {
  type: TypeInfo;
  target?: SymbolTarget;
  /** Receiver context when the expression names a record built-in method. */
  recordMethod?: { ctx: RecordCtx; name: string };
  /** The expression calls a procedure that returns no value (name of the procedure). */
  noValue?: string;
  /** The expression is a member that does not exist on its record (already reported). */
  unknownMember?: boolean;
  /** A method of a query variable whose first argument is a column name (Qry.SETRANGE(Code, ...)). */
  queryColumnMethod?: { query?: ObjectSymbol };
}

const UNKNOWN: TypeInfo = { kind: 'unknown' };
const COMPARISON_OPERATORS = new Set(['=', '<>', '<', '>', '<=', '>=']);
const DATE_TIME = new Set(['date', 'time', 'datetime']);
/** Kind of a value for the type checks of B7; undefined where conversions are possible or unknown. */
function typeCategory(t: TypeInfo): string | undefined {
  if (t.kind === 'record') return 'record';
  if (t.kind !== 'simple') return undefined;
  switch (t.name.toUpperCase()) {
    case 'TEXT':
    case 'CODE':
    case 'STRING':
      return 'text';
    case 'INTEGER':
    case 'DECIMAL':
    case 'BIGINTEGER':
      return 'number';
    case 'BOOLEAN':
      return 'boolean';
    case 'DATE':
      return 'date';
    case 'TIME':
      return 'time';
    case 'DATETIME':
      return 'datetime';
    default:
      return undefined;
  }
}
/**
 * Object types whose code scopes can be complete, so that an unknown name is undeclared (CAL0116).
 * Forms, pages and reports were added in 0.3.2 and removed again in 0.3.3: their implicit names
 * (matrix records, request form records, trigger parameters) are not modelled well enough yet,
 * so unknown names there stay CAL9001 info until the model is confirmed (Timo's gate rule).
 */
const SAFE_SCOPE_TYPES = new Set(['Table', 'Codeunit']);

/** Implicit parameters of client triggers (name, type), by trigger name (0.3.2). */
const TRIGGER_PARAMETERS = new Map<string, [string, string][]>([
  ['ONNEXTRECORD', [['Steps', 'INTEGER']]],
  ['ONFINDRECORD', [['Which', 'TEXT']]],
  ['ONLOOKUP', [['Text', 'TEXT']]],
  ['ONFORMAT', [['Text', 'TEXT']]],
  ['ONAFTERINPUT', [['Text', 'TEXT']]],
  ['ONINPUTCHANGE', [['Text', 'TEXT']]],
  ['ONINSERTRECORD', [['BelowxRec', 'BOOLEAN']]],
  ['ONNEWRECORD', [['BelowxRec', 'BOOLEAN']]],
  ['ONQUERYCLOSEPAGE', [['CloseAction', 'ACTION']]],
  ['ONQUERYCLOSEFORM', [['CloseAction', 'ACTION']]],
  // control add-in events of page fields (NAV 2013+), 0.3.5
  ['ONCONTROLADDIN', [['Index', 'INTEGER'], ['Data', 'TEXT']]],
]);

/** System option type of FORM.RUNMODAL / PAGE.RUNMODAL results (`ACTION::LookupOK`). */
const ACTION_TYPE: TypeInfo = { kind: 'option', members: ['OK', 'Cancel', 'LookupOK', 'LookupCancel', 'Yes', 'No', 'RunObject', 'RunSystem'] };
/** Simple types that can never be indexed (Text/Code allow character access). */
const NON_INDEXABLE = new Set(['INTEGER', 'BIGINTEGER', 'DECIMAL', 'BOOLEAN', 'DATE', 'TIME', 'DATETIME', 'OPTION', 'GUID']);

/**
 * Member names looked up in objects while a file is bound (0.3.10, B2): a stored result stays
 * valid when another object changes only in fields or procedures this file never looked up.
 * `*` stands for "all members".
 */
let memberNames: Set<string> | undefined;
export function trackMemberNames(names: Set<string> | undefined): void {
  memberNames = names;
}

/** Member map that records the names it is asked for. */
class TrackedMap<V> extends Map<string, V> {
  override get(k: string): V | undefined {
    memberNames?.add(k);
    return super.get(k);
  }
  override has(k: string): boolean {
    memberNames?.add(k);
    return super.has(k);
  }
}

const lookupCache = new WeakMap<ObjectSymbol, { fields: Map<string, FieldSymbol>; procedures: Map<string, ProcedureSymbol>; globals: Map<string, VariableSymbol> }>();

function lookups(o: ObjectSymbol) {
  let l = lookupCache.get(o);
  if (!l) {
    l = {
      fields: new TrackedMap(o.fields.map((f) => [f.name.toUpperCase(), f])),
      procedures: new TrackedMap(o.procedures.map((p) => [p.name.toUpperCase(), p])),
      globals: new Map(o.globals.map((g) => [g.name.toUpperCase(), g])),
    };
    lookupCache.set(o, l);
  }
  return l;
}

/**
 * Binds names in the code of all object types (S01: Table/Codeunit; S04: Page, Report, XMLport,
 * Query, Form, Dataport with their implicit contexts; ADR-0004). Unknown receivers propagate as
 * `unknown` without follow-up errors (PKG-009, LNG-016).
 */
export class Binder {
  private readonly references: Reference[] = [];
  private readonly scopes: CodeScope[] = [];
  private readonly diagnostics: CalDiagnostic[] = [];
  private readonly coverage: BindCoverage = { unresolvedNames: 0, unsupportedConstructs: 0, missingExternalMetadata: 0, unresolvedStaticReferences: 0, boundProperties: 0, breakdown: {}, boundDetail: {} };

  /** Counts a coverage gap with the construct behind it (labels name platform constructs only). */
  private gap(counter: 'unresolvedNames' | 'unsupportedConstructs' | 'missingExternalMetadata' | 'unresolvedStaticReferences', construct: string): void {
    this.coverage[counter]++;
    const key = `${counter}: ${construct}`;
    this.coverage.breakdown[key] = (this.coverage.breakdown[key] ?? 0) + 1;
  }
  private readonly self: ObjectSymbol;

  constructor(
    private readonly file: SourceFile,
    private readonly node: ObjectNode,
    self: ObjectSymbol,
    private readonly index: ProjectIndex,
  ) {
    this.self = self;
  }

  // ---- reporting ------------------------------------------------------------------------

  private range(span: Span): Range {
    return this.file.lineMap.rangeOf(span.start, span.end);
  }

  private report(id: string, severity: CalDiagnostic['severity'], category: CalDiagnostic['category'], message: string, span: Span, confidence: CalDiagnostic['confidence'] = 'certain'): void {
    this.diagnostics.push({
      id,
      category,
      severity,
      message,
      uri: this.file.uri,
      file: this.file.relativePath,
      range: this.range(span),
      confidence,
      helpUri: helpUriFor(id),
    });
  }

  private addRef(span: Span, target: SymbolTarget): void {
    if ((target.kind === 'field' || target.kind === 'object') && target.object.uri === '') return; // built-in system table
    this.references.push({ start: span.start, end: span.end, range: this.range(span), target });
  }

  // ---- entry ----------------------------------------------------------------------------

  bind(): BindResult {
    this.checkDuplicates();
    this.bindStaticObjectRefs();
    this.objectImplicits = this.buildObjectImplicits();
    const objectRecord = this.objectRecordCtx();
    const globals = lookups(this.self).globals;

    for (const section of this.node.sections) {
      if (section.semanticSupport === 'structural-only') {
        this.gap('unsupportedConstructs', `section ${section.name} (structure only)`);
        this.report('CAL9002', 'info', 'coverage', `Section ${section.name} is preserved but not analysed semantically in this release.`, section.nameSpan);
        continue;
      }
      if (section.kind === 'code' && section.code) {
        const code = section.code;
        for (const v of code.variables) this.checkDeclaredType(v.type);
        // procedures of a report whose request page has a SourceTable: that record is the implicit one
        // (a NAV 2018 standard report uses its fields unqualified in global procedures; 0.3.10, B11)
        const procRecord = objectRecord ?? (this.node.type === 'Report' ? this.requestRecordCtx() : undefined);
        for (const p of code.procedures) this.bindProcedure(p, procRecord, globals);
      }
      if (section.kind === 'properties' && section.name === 'PROPERTIES') {
        for (const prop of section.properties ?? []) this.bindTriggerProperty(prop, objectRecord, globals);
      }
      if (section.kind === 'nested') {
        // REQUESTPAGE / REQUESTFORM properties (OnOpenPage, OnInit, ...): the record of the request
        // page's SourceTable, if any (0.3.9, B11)
        const requestRecord = this.requestRecordCtx();
        for (const inner of section.sections ?? []) {
          if (inner.kind === 'properties') for (const prop of inner.properties ?? []) this.bindTriggerProperty(prop, requestRecord, globals);
        }
      }
      if (section.kind === 'fields') {
        for (const f of section.fields ?? []) {
          for (const prop of f.properties) {
            if (prop.name.toUpperCase() === 'TABLERELATION' && !prop.trigger) this.bindTableRelation(prop, true);
            else if (prop.name.toUpperCase() === 'CALCFORMULA' && !prop.trigger) this.bindCalcFormula(prop);
            else this.bindTriggerProperty(prop, objectRecord, globals);
          }
        }
      }
      if (section.kind === 'keys') {
        for (const k of section.keys ?? []) for (const prop of k.properties) this.bindTriggerProperty(prop, objectRecord, globals);
      }
    }

    // controls, actions, data items, columns, ... (S04: element contexts)
    this.node.elements.forEach((el, i) => {
      const ctx = this.elementRecordCtx(i, objectRecord);
      for (const prop of el.properties) {
        if (prop.trigger) this.bindTriggerProperty(prop, ctx, globals);
        else if (prop.name.toUpperCase() === 'SOURCEEXPR') this.bindSourceExpr(prop, ctx, globals);
        else if (prop.name.toUpperCase() === 'TABLERELATION') this.bindTableRelation(prop, false);
      }
    });
    return this.result();
  }

  /** Implicit variables of the object type (Rec/xRec, CurrPage, CurrReport, data item records, ...). */
  private objectImplicits = new Map<string, VariableSymbol>();
  /** A data item's variable name is unknown (its table is outside the export): typo checks are off. */
  private implicitsIncomplete = false;
  /** The call argument being bound, when it is an index expression (a row of an array may be passed). */
  private rowArgument?: Expression;
  /** > 0 while binding arguments of an unknown method: undeclared names are not reported. */
  private quietNames = 0;
  /**
   * Names already reported as missing members (CAL0101) in the current procedure or trigger: the
   * same name unqualified (`Cmp2."Missing Fld" := "Missing Fld"`) is not reported again (0.3.6).
   */
  private missingMembers = new Set<string>();
  /** The left side of `X::Member` being resolved (message of CAL0116). */
  private scopeLeft?: Expression;

  private implicitVar(name: string, type: TypeInfo, typeText: string, location = this.self.location): VariableSymbol {
    return { symbolId: `${this.self.symbolId}/implicit:${name}`, name, typeText, type, location };
  }

  private buildObjectImplicits(): Map<string, VariableSymbol> {
    const m = new Map<string, VariableSymbol>();
    const add = (v: VariableSymbol) => m.set(v.name.toUpperCase(), v);
    const t = this.node.type;
    const sourceTable = this.sourceTableId();
    // Codeunit with TableNo: Rec and its fields are visible in OnRun and in every procedure (0.3.3, COD90 FIELDCAPTION).
    const tableNo = this.codeunitTableNo();
    if (tableNo !== undefined) add(this.implicitVar('Rec', { kind: 'record', tableId: tableNo }, `Record ${tableNo}`));
    if ((t === 'Page' || t === 'Form') && sourceTable !== undefined) {
      add(this.implicitVar('Rec', { kind: 'record', tableId: sourceTable }, `Record ${sourceTable}`));
      add(this.implicitVar('xRec', { kind: 'record', tableId: sourceTable }, `Record ${sourceTable}`));
    }
    // Client/runtime objects whose members are not modelled yet: unknown members, no errors.
    const runtime: Partial<Record<string, string[]>> = {
      Page: ['CurrPage'],
      Form: ['CurrForm'],
      Report: ['CurrReport', 'RequestOptionsPage', 'RequestOptionsForm'],
      XMLport: ['currXMLport'],
      Query: ['CurrQuery'],
      Dataport: ['CurrDataport', 'CurrFile'],
    };
    for (const name of runtime[t] ?? []) add(this.implicitVar(name, { kind: 'simple', name: name.toUpperCase() }, name));
    // query columns and filters are values in the query's own code (0.3.6)
    if (t === 'Query') {
      for (const el of this.node.elements) {
        if (el.kind === 'dataItem' || !el.name?.trim()) continue;
        const loc = el.nameSpan ? { uri: this.file.uri, range: this.range(el.nameSpan) } : this.self.location;
        if (!m.has(el.name.toUpperCase())) add(this.implicitVar(el.name, UNKNOWN, 'Query column', loc));
      }
    }
    // data items / XMLport table nodes are record variables of the object
    for (const el of this.node.elements) {
      const name = this.dataItemVariableName(el);
      if (!name) {
        if (el.kind === 'dataItem' && t !== 'Query') this.implicitsIncomplete = true;
        continue;
      }
      const ref = objectRefsOf(el.properties, t)[0];
      const loc = el.nameSpan ? { uri: this.file.uri, range: this.range(el.nameSpan) } : this.self.location;
      if (ref?.type === 'Table' && ref.id !== undefined) {
        add(this.implicitVar(name, { kind: 'record', tableId: ref.id }, `Record ${ref.id}`, loc));
        // XMLport table node without VariableName: C/SIDE names the record variable after the table
        // (0.3.9, B10); the node name stays usable as before
        if (el.kind === 'xmlNode' && !el.properties.some((p) => p.name.toUpperCase() === 'VARIABLENAME')) {
          const tableName = this.index.get('Table', ref.id)?.name ?? systemTableSymbol(ref.id, undefined)?.name;
          if (tableName && !m.has(tableName.toUpperCase())) add(this.implicitVar(tableName, { kind: 'record', tableId: ref.id }, `Record ${ref.id}`, loc));
        }
      }
      else if (t === 'XMLport' && /^(Element|Attribute) Text$/i.test(el.elementType)) add(this.implicitVar(name, { kind: 'simple', name: 'TEXT' }, 'Text', loc));
    }
    return m;
  }

  private codeunitTableNo(): number | undefined {
    if (this.node.type !== 'Codeunit') return undefined;
    const tableNo = Number(/\d+/.exec(String(this.self.properties['TableNo'] ?? ''))?.[0]);
    return Number.isInteger(tableNo) && tableNo > 0 ? tableNo : undefined;
  }

  private sourceTableId(): number | undefined {
    const ref = objectRefsOf(
      this.node.sections.filter((s) => s.kind === 'properties' && s.name === 'PROPERTIES').flatMap((s) => s.properties ?? []),
      this.node.type,
    ).find((r) => r.property.toUpperCase() === 'SOURCETABLE');
    return ref?.id;
  }

  /** Name under which a data item (or XMLport node) is addressable in code. */
  private dataItemVariableName(el: ObjectNode['elements'][number]): string | undefined {
    if (el.kind === 'dataItem') {
      if (this.node.type === 'Query') return undefined; // query data items are not variables
      // NAME= (RDLC/page datasets), DataItemVarName= (classic reports and dataports, N2)
      const explicit = el.properties.find((p) => p.name.toUpperCase() === 'NAME' || p.name.toUpperCase() === 'DATAITEMVARNAME');
      if (explicit) return explicit.value;
      // NAV 2013+ writes the name column empty when the data item is named like its table (0.3.5)
      if (el.section === 'DATASET' && el.name?.trim()) return el.name;
      // classic data items default to the name of their table
      const ref = objectRefsOf(el.properties, this.node.type)[0];
      const table = ref?.id !== undefined ? this.index.get('Table', ref.id) : undefined;
      // Data items on system tables (Integer, Date, ...) are named after the system table (E04c, 0.3.2)
      return table?.name ?? (ref?.id !== undefined ? systemTableSymbol(ref.id, undefined)?.name : undefined);
    }
    // VariableName= renames the record or text variable of an XMLport node (0.3.5)
    if (el.kind === 'xmlNode') return el.properties.find((p) => p.name.toUpperCase() === 'VARIABLENAME')?.value || el.name;
    return undefined;
  }

  /** Record context of the object's own triggers and procedures. */
  private objectRecordCtx(): RecordCtx | undefined {
    if (this.node.type === 'Table') return { type: { kind: 'record', tableId: this.node.id }, table: this.self, status: this.self.extraction === 'complete' ? 'found' : 'partial' };
    if (this.node.type === 'Page' || this.node.type === 'Form') {
      const id = this.sourceTableId();
      return id !== undefined ? this.recordCtx({ kind: 'record', tableId: id }) : undefined;
    }
    const tableNo = this.codeunitTableNo();
    if (tableNo !== undefined) return this.recordCtx({ kind: 'record', tableId: tableNo });
    return undefined;
  }

  private requestRecord?: RecordCtx | null;

  /** Record of a report's request page with its own SourceTable (B11). */
  private requestRecordCtx(): RecordCtx | undefined {
    if (this.requestRecord === undefined) {
      this.requestRecord = null;
      for (const section of this.node.sections) {
        if (section.kind !== 'nested') continue;
        const props = (section.sections ?? []).filter((s) => s.kind === 'properties').flatMap((s) => s.properties ?? []);
        const ref = objectRefsOf(props, this.node.type).find((r) => r.property.toUpperCase() === 'SOURCETABLE');
        if (ref?.id !== undefined) {
          this.requestRecord = this.recordCtx({ kind: 'record', tableId: ref.id });
          break;
        }
      }
    }
    return this.requestRecord ?? undefined;
  }

  /** Record context of an element's triggers and SourceExpr. */
  private elementRecordCtx(i: number, objectRecord: RecordCtx | undefined): RecordCtx | undefined {
    const els = this.node.elements;
    const el = els[i];
    const t = this.node.type;
    if (t === 'Page' || t === 'Form') return el.kind === 'requestControl' ? undefined : objectRecord;
    if (t !== 'Report' && t !== 'Dataport') return undefined;
    if (el.kind === 'requestControl') return this.requestRecordCtx();
    if (el.kind === 'label') return undefined;
    // own data item, or the nearest enclosing one before it
    for (let j = i; j >= 0; j--) {
      const d = els[j];
      if (d.kind !== 'dataItem') continue;
      if (j !== i && el.section === 'DATASET' && (d.indent ?? 0) >= (el.indent ?? 0)) continue;
      const ref = objectRefsOf(d.properties, t)[0];
      return ref?.type === 'Table' && ref.id !== undefined ? this.recordCtx({ kind: 'record', tableId: ref.id }) : { type: { kind: 'record' }, status: 'partial' };
    }
    return undefined;
  }

  /** A preserved expression property that was bound after all (subtracted from the parser's count). */
  private bound(prop: PropertyNode): void {
    this.coverage.boundProperties++;
    const k = unanalysedPropertyKey(prop.name, this.node.type);
    this.coverage.boundDetail[k] = (this.coverage.boundDetail[k] ?? 0) + 1;
  }

  /** SourceExpr is a C/AL expression in the element's context (LNG-011). */
  private bindSourceExpr(prop: PropertyNode, ctx: RecordCtx | undefined, globals: Map<string, VariableSymbol>): void {
    if (!prop.value) return;
    const res = parseStandaloneExpression(this.file.text, prop.valueSpan.start, prop.valueSpan.end);
    if (res.errors.length > 0) return; // stays counted as an unanalysed property
    this.bound(prop);
    this.visit(res.node, this.newScope(ctx), globals);
  }

  /**
   * An object reference that does not resolve to an object of the export. System tables and
   * objects declared in `platform.objects` are known to exist and produce no diagnostic. Names
   * matching several objects are an error (CAL0112); objects that are simply not part of the
   * exported files are a configurable warning (CAL0102): the database may well contain them.
   */
  private missingObject(type: ObjectType, id: number | undefined, name: string | undefined, span: Span, context = ''): void {
    // `Form181`, `Table7100`: C/SIDE writes the type and id as the name of objects it cannot name
    const placeholder = id === undefined && name ? new RegExp(`^${type}\\s*(\\d+)$`, 'i').exec(name.trim()) : null;
    if (placeholder) {
      id = Number(placeholder[1]);
      name = undefined;
      if (this.index.get(type, id)) return;
    }
    const external = id !== undefined ? this.index.external.byId(type, id) : name ? this.index.external.byName(type, name) : undefined;
    if (external) {
      this.gap('missingExternalMetadata', 'object outside the export (system table or platform.objects)');
      return;
    }
    this.gap('unresolvedStaticReferences', `${type} not in the export`);
    if (id === 0) {
      // `TableRelation=Table0`: C/SIDE writes this for a relation whose table was deleted (0.3.5)
      this.report('CAL0102', 'warning', 'core', `${type} 0${context} cannot exist: object ids start at 1. The reference points to a deleted or never selected object; remove it or select the intended ${type.toLowerCase()}.`, span);
      return;
    }
    const same = id === undefined && name ? this.index.namesakes(type, name) : [];
    if (same.length > 1) {
      this.report('CAL0112', 'error', 'core', `${type} "${name}"${context} is ambiguous: ${same.length} objects have this name (${same.map((o) => o.id).join(', ')}).`, span);
      return;
    }
    const dups = id !== undefined ? this.index.duplicatesOf(type, id) : undefined;
    if (dups) {
      // The object is in the export more than once (CAL0004): name the cause instead of "not part of the analysed files"
      this.report('CAL0102', 'warning', 'core', `${type} ${id}${context} has a duplicate object id (${dups.map((o) => o.relativePath).join(', ')}) and cannot be resolved until one copy is removed.`, span);
      return;
    }
    this.report(
      'CAL0102',
      'warning',
      'core',
      `${type} ${id ?? `"${name}"`}${context} is not part of the analysed files. If it exists in the database, add it to the export or declare it in calconfig.json (platform.objects).`,
      span,
    );
  }

  /** Resolves `Table7100`-style names (written by C/SIDE for relations to tables without a name). */
  private objectByName(type: ObjectType, name: string): { target?: ObjectSymbol; id?: number } {
    const target = this.index.getByName(type, name);
    if (target) return { target };
    const m = new RegExp(`^${type}(\\d+)$`, 'i').exec(name);
    if (m) return { target: this.index.get(type, Number(m[1])), id: Number(m[1]) };
    return {};
  }

  /** SourceTable, DataItemTable, RunObject, CardPageID, ... in object properties and elements (S03). */
  private bindStaticObjectRefs(): void {
    const lists: PropertyNode[][] = [];
    for (const section of this.node.sections) if (section.kind === 'properties' && section.name === 'PROPERTIES') lists.push(section.properties ?? []);
    for (const el of this.node.elements) lists.push(el.properties);
    for (const props of lists) {
      for (const ref of objectRefsOf(props, this.node.type)) {
        const target = ref.id !== undefined ? this.index.get(ref.type, ref.id) : ref.name ? this.index.getByName(ref.type, ref.name) : undefined;
        if (target) this.addRef(ref.span, { kind: 'object', object: target });
        else this.missingObject(ref.type, ref.id, ref.name, ref.span, ` (${ref.property})`);
      }
    }
  }

  private result(): BindResult {
    return { references: this.references, diagnostics: this.diagnostics, coverage: this.coverage, scopes: this.scopes };
  }

  // ---- declarations ---------------------------------------------------------------------

  private checkDeclaredType(type: TypeRef): void {
    if (type.elementType) this.checkDeclaredType(type.elementType);
    if (!type.objectRef) return;
    const info = typeInfoFromRef(type);
    if (info.kind === 'record' || info.kind === 'object') {
      const objectType = info.kind === 'record' ? 'Table' : info.objectType;
      const id = info.kind === 'record' ? info.tableId : info.id;
      const name = info.kind === 'record' ? info.tableName : info.name;
      const target = id !== undefined ? this.index.get(objectType, id) : name ? this.index.getByName(objectType, name) : undefined;
      if (target) this.addRef(type.objectRef, { kind: 'object', object: target });
      else this.missingObject(objectType, id, name, type.objectRef);
    }
  }

  private newScope(tableCtx: RecordCtx | undefined): Scope {
    this.missingMembers = new Set();
    const implicit = new Map<string, VariableSymbol>(this.objectImplicits);
    if (this.node.type === 'Table') {
      const loc = this.self.location;
      for (const name of ['Rec', 'xRec']) {
        implicit.set(name.toUpperCase(), {
          symbolId: `${this.self.symbolId}/implicit:${name}`,
          name,
          typeText: `Record ${this.node.id}`,
          type: { kind: 'record', tableId: this.node.id },
          location: loc,
        });
      }
      implicit.set('CURRFIELDNO', { symbolId: `${this.self.symbolId}/implicit:CurrFieldNo`, name: 'CurrFieldNo', typeText: 'Integer', type: { kind: 'simple', name: 'INTEGER' }, location: loc });
    }
    return { locals: new Map(), parameters: new Map(), implicit, implicitRecord: tableCtx, withStack: [] };
  }

  private declareLocals(scope: Scope, parentId: string, vars: VariableDecl[]): void {
    for (const v of vars) {
      this.checkDeclaredType(v.type);
      scope.locals.set(v.name.name.toUpperCase(), variableSymbol(this.file, parentId, v));
    }
  }

  private bindProcedure(p: ProcedureDecl, tableCtx: RecordCtx | undefined, globals: Map<string, VariableSymbol>): void {
    const scope = this.newScope(tableCtx);
    const procSym = lookups(this.self).procedures.get(p.name.name.toUpperCase());
    const parentId = procSym?.symbolId ?? `${this.self.symbolId}/proc:${p.name.name.toUpperCase()}`;
    for (const param of p.parameters) {
      this.checkDeclaredType(param.type);
      scope.parameters.set(param.name.name.toUpperCase(), variableSymbol(this.file, parentId, param));
    }
    if (p.returnType) this.checkDeclaredType(p.returnType);
    if (p.returnName) {
      scope.returnVar = {
        symbolId: `${parentId}/return`,
        name: p.returnName.name,
        typeText: p.returnType?.raw ?? '',
        type: p.returnType ? typeInfoFromRef(p.returnType) : UNKNOWN,
        location: { uri: this.file.uri, range: this.range(p.returnName) },
      };
    }
    this.declareLocals(scope, parentId, p.variables);
    scope.procedure = { name: p.name.name, hasReturn: !!p.returnType };
    this.recordScope(p.start, p.end, scope);
    if (procSym) this.addRef(p.name, { kind: 'procedure', object: this.self, procedure: procSym });
    if (p.body) this.bindStatement(p.body, scope, globals);
  }

  private bindTriggerProperty(prop: PropertyNode, tableCtx: RecordCtx | undefined, globals: Map<string, VariableSymbol>): void {
    if (!prop.trigger) return;
    const scope = this.newScope(tableCtx);
    // Implicit parameters of form/page triggers: OnNextRecord(Steps), OnFindRecord(Which), OnLookup(VAR Text), ...
    if (this.node.type === 'Form' || this.node.type === 'Page' || this.node.type === 'Report' || this.node.type === 'Dataport') {
      for (const [name, typeName] of TRIGGER_PARAMETERS.get(prop.name.toUpperCase()) ?? []) {
        const type = typeName === 'ACTION' ? ACTION_TYPE : { kind: 'simple' as const, name: typeName };
        if (!scope.implicit.has(name.toUpperCase())) scope.implicit.set(name.toUpperCase(), this.implicitVar(name, type, typeName === 'ACTION' ? 'Action' : typeName));
      }
    }
    this.bindTrigger(prop.trigger, scope, globals, `${this.self.symbolId}/trigger:${prop.name.toUpperCase()}@${prop.start}`, prop.valueSpan);
  }

  private recordScope(start: number, end: number, scope: Scope): void {
    const variables = [...scope.implicit.values(), ...scope.parameters.values(), ...(scope.returnVar ? [scope.returnVar] : []), ...scope.locals.values()];
    this.scopes.push({ start, end, variables, implicitRecord: scope.implicitRecord?.type, procedure: scope.procedure?.name });
  }

  private bindTrigger(t: TriggerBody, scope: Scope, globals: Map<string, VariableSymbol>, parentId: string, span: Span = t): void {
    this.declareLocals(scope, parentId, t.variables);
    // the property value span stays valid while the code is incomplete (completion while typing)
    this.recordScope(span.start, span.end, scope);
    if (t.body) this.bindStatement(t.body, scope, globals);
  }

  // ---- statements -----------------------------------------------------------------------

  private bindStatement(s: Statement | undefined, scope: Scope, globals: Map<string, VariableSymbol>): void {
    if (!s) return;
    const expr = (e: Expression | undefined) => (e ? this.visit(e, scope, globals) : undefined);
    switch (s.kind) {
      case 'compound':
        for (const st of s.statements) this.bindStatement(st, scope, globals);
        break;
      case 'assign': {
        const target = this.visitTarget(s.target, scope, globals);
        const value = expr(s.value);
        if (target && s.operator === ':=') {
          this.checkLiteralAssignment(target, s.value);
          this.checkTypeCompatibility(target.type, value, s.value);
        }
        break;
      }
      case 'expr': {
        // `Proc;` without parentheses is checked as a call with no arguments
        if (s.expression) this.visit(s.expression, scope, globals, true);
        break;
      }
      case 'if':
        expr(s.condition);
        this.bindStatement(s.then, scope, globals);
        this.bindStatement(s.else, scope, globals);
        break;
      case 'case':
        expr(s.expression);
        for (const b of s.branches) {
          for (const v of b.values) expr(v);
          this.bindStatement(b.body, scope, globals);
        }
        for (const st of s.else ?? []) this.bindStatement(st, scope, globals);
        break;
      case 'while':
        expr(s.condition);
        this.bindStatement(s.body, scope, globals);
        break;
      case 'repeat':
        for (const st of s.statements) this.bindStatement(st, scope, globals);
        expr(s.condition);
        break;
      case 'for':
        expr(s.variable);
        expr(s.from);
        expr(s.to);
        this.bindStatement(s.body, scope, globals);
        break;
      case 'foreach':
        expr(s.variable);
        expr(s.collection);
        this.bindStatement(s.body, scope, globals);
        break;
      case 'with': {
        const t = this.visit(s.record, scope, globals);
        if (t.type.kind === 'record') {
          scope.withStack.push(this.recordCtx(t.type));
          this.bindStatement(s.body, scope, globals);
          scope.withStack.pop();
        } else {
          // Unknown WITH receiver: names inside cannot be resolved with certainty.
          scope.withStack.push({ type: { kind: 'record' }, status: 'partial' });
          this.bindStatement(s.body, scope, globals);
          scope.withStack.pop();
        }
        break;
      }
      case 'exit':
        expr(s.value);
        if (s.value && scope.procedure && !scope.procedure.hasReturn) {
          this.report('CAL0110', 'error', 'core', `EXIT with a value in procedure '${scope.procedure.name}', which has no return value.`, s.value);
        }
        break;
      default:
        break;
    }
  }

  // ---- expressions ----------------------------------------------------------------------

  private recordCtx(type: Extract<TypeInfo, { kind: 'record' }>): RecordCtx {
    const table = type.tableId !== undefined ? this.index.get('Table', type.tableId) : type.tableName ? this.index.getByName('Table', type.tableName) : undefined;
    if (!table) {
      // modelled system tables (Object, Field, Date, Integer, AllObj, ...) are checked like project tables (L2)
      const sys = (type.tableId ?? 0) >= SYSTEM_TABLE_MIN_ID || type.tableName ? systemTableSymbol(type.tableId, type.tableName) : undefined;
      if (sys) return { type, table: sys, status: 'found' };
      return { type, status: 'missing' };
    }
    return { type, table, status: table.extraction === 'complete' ? 'found' : 'partial' };
  }

  /** Resolve `name` as a member of a record context. undefined = definitely not a member. */
  private recordMember(ctx: RecordCtx, id: Identifier, implicit = false): Typed | 'unknown' | undefined {
    const upper = id.name.toUpperCase();
    if (ctx.status !== 'found' || !ctx.table) {
      // Fields of tables outside the project (system tables such as 2000000041 "Field", objects
      // declared in platform.objects) are unknown, but built-in record methods still are record
      // methods: their field-name arguments must not be resolved in the caller's scope
      // (Field.SETRANGE(FieldName, ...) inside a table is not a call of the table's FIELDNAME).
      if (!implicit && !id.quoted && RECORD_METHODS.has(upper)) {
        const target: SymbolTarget = { kind: 'builtin', name: upper, receiver: 'Record' };
        this.addRef(id, target);
        return { type: UNKNOWN, target, recordMethod: { ctx, name: upper } };
      }
      return 'unknown';
    }
    const l = lookups(ctx.table);
    const field = l.fields.get(upper);
    if (field) {
      const target: SymbolTarget = { kind: 'field', object: ctx.table, field };
      this.addRef(id, target);
      return { type: typeInfoFromField(field), target };
    }
    const proc = l.procedures.get(upper);
    if (proc) {
      const target: SymbolTarget = { kind: 'procedure', object: ctx.table, procedure: proc };
      this.addRef(id, target);
      if (proc.local && ctx.table !== this.self) {
        // Inside WITH, a LOCAL procedure of another table does not hide an accessible name of
        // the same spelling in an outer scope (own procedure, variable, ...).
        if (implicit && this.hasOuterName(upper)) {
          this.references.pop();
          return undefined;
        }
        this.report('CAL0104', 'error', 'core', `Procedure '${proc.name}' of Table ${ctx.table.id} "${ctx.table.name}" is LOCAL and cannot be called from here.`, id);
      }
      return { type: proc.returnType ?? UNKNOWN, target };
    }
    // Qualified methods may be written quoted: Rec."SECURITYFILTERING"(...) in NAV 2015+ exports (0.3.5)
    if ((!id.quoted || !implicit) && RECORD_METHODS.has(upper)) {
      // Unqualified inside WITH or table code: a variable of the same name wins over a record method,
      // but the record method wins over an own procedure of the same name (WITH Rec DO SETFILTER(...)).
      if (implicit && this.hasOuterName(upper, false)) return undefined;
      const target: SymbolTarget = { kind: 'builtin', name: upper, receiver: 'Record' };
      this.addRef(id, target);
      return { type: UNKNOWN, target, recordMethod: { ctx, name: upper } };
    }
    return undefined;
  }

  /** Scope of the name currently being resolved (for {@link hasOuterName}). */
  private resolving?: { scope: Scope; globals: Map<string, VariableSymbol> };

  /** Whether a variable or an own procedure of this name is visible outside WITH contexts. */
  private hasOuterName(upper: string, procedures = true): boolean {
    const r = this.resolving;
    if (!r) return false;
    const s = r.scope;
    return (
      s.locals.has(upper) ||
      s.parameters.has(upper) ||
      s.returnVar?.name.toUpperCase() === upper ||
      r.globals.has(upper) ||
      s.implicit.has(upper) ||
      (procedures && lookups(this.self).procedures.has(upper))
    );
  }

  /** Whether `upper` names a variable, field or procedure visible in `scope` (records of WITH included). */
  private visibleName(upper: string, scope: Scope, globals: Map<string, VariableSymbol>): boolean {
    if (scope.locals.has(upper) || scope.parameters.has(upper) || scope.returnVar?.name.toUpperCase() === upper) return true;
    if (globals.has(upper) || scope.implicit.has(upper) || lookups(this.self).procedures.has(upper)) return true;
    const ctxs = [...scope.withStack, ...(scope.implicitRecord ? [scope.implicitRecord] : [])];
    return ctxs.some((c) => c.status !== 'found' || !c.table || lookups(c.table).fields.has(upper));
  }

  /** A visible variable or own procedure at edit distance 1 (2 for long names) from `upper`. */
  private similarName(upper: string, scope: Scope, globals: Map<string, VariableSymbol>): string | undefined {
    if (upper.length < 4) return undefined;
    const max = upper.length >= 10 ? 2 : 1;
    const names: string[] = [
      ...[...scope.locals.values()].map((v) => v.name),
      ...[...scope.parameters.values()].map((v) => v.name),
      ...(scope.returnVar ? [scope.returnVar.name] : []),
      ...[...globals.values()].map((v) => v.name),
      ...this.self.procedures.map((p) => p.name),
    ];
    for (const n of names) {
      const u = n.toUpperCase();
      if (Math.abs(u.length - upper.length) <= max && u !== upper && editDistance(u, upper, max) <= max) return n;
    }
    return undefined;
  }

  private resolveName(id: Identifier, scope: Scope, globals: Map<string, VariableSymbol>): Typed {
    const upper = id.name.toUpperCase();
    this.resolving = { scope, globals };
    // 1. WITH contexts, innermost first: record members shadow variables.
    for (let i = scope.withStack.length - 1; i >= 0; i--) {
      const r = this.recordMember(scope.withStack[i], id, true);
      if (r === 'unknown') {
        this.gap('unresolvedNames', 'name inside WITH on a record without metadata');
        return { type: UNKNOWN };
      }
      if (r) return r;
    }
    // 2. locals, parameters, return value
    const local = scope.locals.get(upper);
    if (local) return this.varRef(id, local, 'local');
    const param = scope.parameters.get(upper);
    if (param) return this.varRef(id, param, 'parameter');
    if (scope.returnVar && scope.returnVar.name.toUpperCase() === upper) return this.varRef(id, scope.returnVar, 'return');
    // 3. globals
    const global = globals.get(upper);
    if (global) return this.varRef(id, global, 'global');
    // 4. implicit variables (Rec, xRec, CurrFieldNo)
    const implicit = scope.implicit.get(upper);
    // A field of the current record wins over a data item (record) of the same name: in a data item
    // trigger "Field 4" is the field, not the data item on the table named Field 4 (0.3.11, B21)
    const fieldWins =
      implicit?.type.kind === 'record' && !!scope.implicitRecord?.table && lookups(scope.implicitRecord.table).fields.has(upper) && upper !== 'REC' && upper !== 'XREC';
    if (implicit && !fieldWins) return this.varRef(id, implicit, 'implicit');
    // 5. implicit record of a table (fields, table procedures, record methods). Outside tables an own
    // procedure wins over a method or procedure of the implicit record of the same name (codeunit with
    // TableNo: LOCAL PROCEDURE Reset(VAR ...) vs Rec.RESET, 0.3.4); fields still win.
    const ownFirst =
      this.node.type !== 'Table' &&
      lookups(this.self).procedures.has(upper) &&
      !(scope.implicitRecord?.table && lookups(scope.implicitRecord.table).fields.has(upper));
    if (scope.implicitRecord && !ownFirst) {
      const r = this.recordMember(scope.implicitRecord, id, true);
      if (r === 'unknown') {
        this.gap('unresolvedNames', 'name of an implicit record without metadata');
        return { type: UNKNOWN };
      }
      if (r) return r;
    }
    // 6. own procedures (codeunit)
    const proc = lookups(this.self).procedures.get(upper);
    if (proc) {
      const target: SymbolTarget = { kind: 'procedure', object: this.self, procedure: proc };
      this.addRef(id, target);
      return { type: proc.returnType ?? UNKNOWN, target };
    }
    // 7. object-type namespaces (CODEUNIT.RUN, PAGE.RUNMODAL, ...): members not modelled yet
    if (!id.quoted && OBJECT_NAMESPACES.has(upper) && upper !== 'DATABASE') {
      const target: SymbolTarget = { kind: 'builtin', name: upper };
      this.addRef(id, target);
      return { type: { kind: 'simple', name: upper }, target };
    }
    // 7b. query triggers and procedures: SETFILTER(Column, ...) and the other query methods unqualified (0.3.6)
    if (!id.quoted && this.node.type === 'Query' && OBJECT_VARIABLE_METHODS.Query.has(upper)) {
      const target: SymbolTarget = { kind: 'builtin', name: upper, receiver: 'Query' };
      this.addRef(id, target);
      return { type: UNKNOWN, target, queryColumnMethod: { query: this.self } };
    }
    // 8. system functions
    if (!id.quoted && (GLOBAL_FUNCTIONS.has(upper) || this.index.extraFunctions.has(upper))) {
      const target: SymbolTarget = { kind: 'builtin', name: upper };
      this.addRef(id, target);
      return { type: UNKNOWN, target };
    }
    // A name one typo away from a declared name is almost certainly a typo (L1): an error, not a
    // model gap. Other unknown names stay an analysis boundary until the platform model is `tested`.
    if (this.quietNames > 0) {
      this.gap('unresolvedNames', 'argument of a method on a receiver of unknown type');
      return { type: UNKNOWN };
    }
    const similar = id.quoted || this.implicitsIncomplete || this.scopeLeft === id ? undefined : this.similarName(upper, scope, globals);
    if (similar) {
      this.report('CAL0115', 'warning', 'core', `'${id.name}' is not declared. Did you mean '${similar}'?`, id);
      return { type: UNKNOWN };
    }
    // In a scope whose names are all known (L1, Timo's decision): a table or codeunit, no WITH on
    // a record outside the project or on a modelled system table, not quoted. Only system
    // functions missing from the model can then explain the name; those go to platform.functions.
    if (this.missingMembers.has(upper)) {
      this.gap('unresolvedNames', 'name already reported as missing field (CAL0101)');
      return { type: UNKNOWN };
    }
    if (this.safeScope(scope) || this.absentFromPossibleRecords(upper, scope)) {
      this.report(
        'CAL0116',
        'warning',
        'core',
        `'${id.name}' is not declared as a variable, parameter or procedure of ${this.node.type} ${this.node.id}. ` +
          (this.scopeLeft === id
            ? `If ${id.name} is a system option type (${id.name}::Member) the platform model does not know, add its name to platform.functions in calconfig.json.`
            : 'If it is a system function the platform model does not know, add it to platform.functions in calconfig.json.'),
        id,
      );
      return { type: UNKNOWN };
    }
    this.gap('unresolvedNames', `unresolved name in a ${this.node.type} (CAL9001)`);
    this.report('CAL9001', 'info', 'coverage', `'${id.name}' is not resolved by the current platform model; checks depending on it are skipped.`, id, 'heuristic');
    return { type: UNKNOWN };
  }

  /** Tables whose records may be implicit somewhere in a form, page or report (undefined: not applicable). */
  private possibleTables?: RecordCtx[] | null;

  private possibleRecords(): RecordCtx[] | undefined {
    if (this.possibleTables !== undefined) return this.possibleTables ?? undefined;
    const t = this.node.type;
    let result: RecordCtx[] | null = null;
    if (t === 'Form' || t === 'Page' || t === 'Report') {
      const ids = new Set<number>();
      const source = this.sourceTableId();
      if (source !== undefined) ids.add(source);
      if (t === 'Report') {
        for (const el of this.node.elements) {
          if (el.kind !== 'dataItem') continue;
          const ref = objectRefsOf(el.properties, t)[0];
          if (ref?.type === 'Table' && ref.id !== undefined) ids.add(ref.id);
        }
        // request form/page with its own SourceTable
        for (const section of this.node.sections) {
          if (section.kind !== 'nested') continue;
          const props = (section.sections ?? []).filter((s) => s.kind === 'properties').flatMap((s) => s.properties ?? []);
          const ref = objectRefsOf(props, t).find((r) => r.property.toUpperCase() === 'SOURCETABLE');
          if (ref?.id !== undefined) ids.add(ref.id);
        }
      }
      result = [...ids].map((id) => this.recordCtx({ kind: 'record', tableId: id }));
    }
    this.possibleTables = result;
    return result ?? undefined;
  }

  /**
   * Forms, pages and reports (0.3.4, Timo's decision): an unresolved name is undeclared (CAL0116) when
   * it is certainly no field or procedure of any record that may be implicit there (source table,
   * data items, request form table), all of them are tables of the project, and it is no record method.
   */
  private absentFromPossibleRecords(upper: string, scope: Scope): boolean {
    const records = this.possibleRecords();
    if (!records) return false;
    if (this.implicitsIncomplete || this.self.extraction !== 'complete') return false;
    if (RECORD_METHODS.has(upper)) return false;
    const known = (c: RecordCtx) => c.status === 'found' && !!c.table && c.table.uri !== '';
    const all = [...records, ...(scope.implicitRecord ? [scope.implicitRecord] : []), ...scope.withStack];
    if (!all.every(known)) return false;
    return all.every((c) => {
      const l = lookups(c.table!);
      return !l.fields.has(upper) && !l.procedures.has(upper);
    });
  }

  /** Whether every name visible in `scope` is known, so an unresolved name is undeclared (CAL0116). */
  private safeScope(scope: Scope): boolean {
    // Tables and codeunits only (0.3.3): in forms, pages and reports CAL9001 stays until their
    // implicit names are modelled. Data item names must all be known.
    if (!SAFE_SCOPE_TYPES.has(this.node.type)) return false;
    if (this.implicitsIncomplete) return false;
    if (this.self.extraction !== 'complete') return false;
    const known = (c: RecordCtx) => c.status === 'found' && !!c.table && c.table.uri !== '';
    if (scope.implicitRecord && !known(scope.implicitRecord)) return false;
    return scope.withStack.every(known);
  }

  /**
   * `Attachment.HASVALUE` in a data item `Attachment` on a table with a BLOB field `Attachment`: the
   * record variable has no member of that name, the field of the implicit record does (REP5181, 0.3.3).
   * Only used when the variable reading would be an error, so no correct code changes meaning.
   */
  private fieldShadowingVariable(id: Identifier, member: Identifier, scope: Scope, globals: Map<string, VariableSymbol>): Typed | undefined {
    const ir = scope.implicitRecord;
    if (!ir?.table || ir.status !== 'found' || scope.withStack.length > 0) return undefined;
    const upper = id.name.toUpperCase();
    const field = lookups(ir.table).fields.get(upper);
    if (!field) return undefined;
    const v = scope.locals.get(upper) ?? scope.parameters.get(upper) ?? globals.get(upper) ?? scope.implicit.get(upper);
    if (!v || v.type.kind !== 'record') return undefined;
    const ctx = this.recordCtx(v.type);
    if (ctx.status !== 'found' || !ctx.table) return undefined;
    const m = member.name.toUpperCase();
    const l = lookups(ctx.table);
    if (l.fields.has(m) || l.procedures.has(m) || (!member.quoted && RECORD_METHODS.has(m))) return undefined;
    const target: SymbolTarget = { kind: 'field', object: ir.table, field };
    this.addRef(id, target);
    return { type: typeInfoFromField(field), target };
  }

  private varRef(id: Identifier, v: VariableSymbol, scope: Extract<SymbolTarget, { kind: 'variable' }>['scope']): Typed {
    const target: SymbolTarget = { kind: 'variable', variable: v, scope };
    this.addRef(id, target);
    return { type: v.type, target };
  }

  private memberOf(receiver: Typed, member: Identifier, receiverSpan: Span): Typed {
    const t = receiver.type;
    if (t.kind === 'record') {
      const ctx = this.recordCtx(t);
      const r = this.recordMember(ctx, member);
      if (r === 'unknown') return { type: UNKNOWN };
      if (r) return r;
      this.report(
        'CAL0101',
        'error',
        'core',
        `'${member.name}' is not a field, procedure or method of Table ${ctx.table!.id} "${ctx.table!.name}".`,
        member,
      );
      this.missingMembers.add(member.name.toUpperCase());
      // Arguments of an unknown method (SETCURRENTKEYS(Field)) may be field names of the record:
      // they are not reported as undeclared names (0.3.2).
      return { type: UNKNOWN, unknownMember: true };
    }
    if (t.kind === 'object') {
      if (t.objectType !== 'Codeunit') return this.objectVariableMember(t, member);
      const cu = t.id !== undefined ? this.index.get('Codeunit', t.id) : t.name ? this.index.getByName('Codeunit', t.name) : undefined;
      if (!cu || cu.extraction !== 'complete') return { type: UNKNOWN };
      const upper = member.name.toUpperCase();
      const proc = lookups(cu).procedures.get(upper);
      if (proc) {
        const target: SymbolTarget = { kind: 'procedure', object: cu, procedure: proc };
        this.addRef(member, target);
        if (proc.local) this.report('CAL0104', 'error', 'core', `Procedure '${proc.name}' of Codeunit ${cu.id} "${cu.name}" is LOCAL and cannot be called from here.`, member);
        return { type: proc.returnType ?? UNKNOWN, target };
      }
      if (!member.quoted && CODEUNIT_METHODS.has(upper)) {
        const target: SymbolTarget = { kind: 'builtin', name: upper, receiver: 'Codeunit' };
        this.addRef(member, target);
        return { type: UNKNOWN, target };
      }
      this.report('CAL0103', 'error', 'core', `'${member.name}' is not a procedure of Codeunit ${cu.id} "${cu.name}".`, member);
      return { type: UNKNOWN };
    }
    if (t.kind === 'external') {
      this.gap('missingExternalMetadata', `members of ${t.name.toUpperCase()}`);
      return { type: UNKNOWN };
    }
    if (t.kind === 'simple') {
      // Methods of Dialog, File, BigText, InStream and OutStream are known by name (0.3.9, B12);
      // other complex types (TestPage, Notification, ...) are not modelled yet.
      if (!member.quoted && SIMPLE_TYPE_METHODS.get(t.name)?.has(member.name.toUpperCase())) {
        const target: SymbolTarget = { kind: 'builtin', name: member.name.toUpperCase(), receiver: t.name };
        this.addRef(member, target);
        return { type: UNKNOWN, target };
      }
      if (TYPES_WITHOUT_METHODS.has(t.name.toUpperCase())) {
        this.report('CAL0120', 'warning', 'core', `'${member.name}' cannot be called on a value of type ${formatType(t)}; this type has no methods.`, member);
        return { type: UNKNOWN, unknownMember: true };
      }
      this.gap('unsupportedConstructs', `methods of ${t.name}`);
    }
    void receiverSpan;
    return { type: UNKNOWN };
  }

  /**
   * Binds an expression. A procedure or record method named without parentheses is a call with no
   * arguments (C/AL has no function references), so its arity is checked here (LNG-008).
   */
  private visit(e: Expression, scope: Scope, globals: Map<string, VariableSymbol>, statement = false): Typed {
    const t = this.visitValue(e, scope, globals);
    if (t.noValue && !statement) {
      // L5: `IF Proc THEN`, `x := Proc;` with a procedure that has no return value
      // `IF NOT TryCreateX THEN` on a procedure without [TryFunction] (0.3.6: two cases in a NAV 2018 export)
      const tryHint = /^Try(?![a-z])/.test(t.noValue) ? ` Its name suggests a [TryFunction]: check whether the attribute is missing in the export or in the original object.` : '';
      this.report('CAL0114', 'warning', 'core', `Procedure '${t.noValue}' has no return value and cannot be used in an expression.${tryHint}`, e);
    }
    // a system function used without parentheses is a call without arguments (`IF STRLEN = 0`, B6)
    if (e.kind === 'ident' && t.target?.kind === 'builtin' && !t.target.receiver) {
      const arity = GLOBAL_FUNCTION_ARITY.get(t.target.name);
      if (arity && arity[0] > 0) this.checkArity(arity[0], arity[1], 0, t.target.name, e);
    }
    return t;
  }

  /**
   * The target of `:=`. A procedure as target (`Progressbar.BarSize := 50` on a codeunit with
   * PROCEDURE BarSize(NewValue)) is a call with one argument (N4); other arities get one coverage note.
   */
  private visitTarget(e: Expression, scope: Scope, globals: Map<string, VariableSymbol>): Typed | undefined {
    if (e.kind !== 'ident' && e.kind !== 'member') return this.visit(e, scope, globals);
    const t = this.visitExpression(e, scope, globals);
    if (t.target?.kind === 'procedure') {
      const p = t.target.procedure;
      // C/SIDE compiles `Cu.Proc := value` as a call with one argument (confirmed on NAV 4.0, 0.3.3):
      // the value is checked against the parameter like an assignment.
      if (p.parameters.length === 1 && !p.parameters[0].byRef) return { type: p.parameters[0].type };
      const why =
        p.parameters.length === 1 ? `its only parameter '${p.parameters[0].name}' is VAR` : `it has ${p.parameters.length} parameters`;
      this.report('CAL9001', 'info', 'coverage', `Assignment to procedure '${p.name}': ${why}. C/SIDE compiles \`X.Proc := value\` as a call only for a procedure with exactly one value parameter; checks of this statement are skipped.`, e, 'heuristic');
      return undefined;
    }
    return t;
  }

  private visitValue(e: Expression, scope: Scope, globals: Map<string, VariableSymbol>): Typed {
    const t = this.visitExpression(e, scope, globals);
    if (e.kind === 'ident' || e.kind === 'member') {
      if (t.target?.kind === 'procedure') {
        const n = t.target.procedure.parameters.length;
        if (n > 0 && e.kind === 'ident') {
          const fallback = this.builtinFallback(e, t.target.procedure, 0, this.resolving?.scope);
          if (fallback) return fallback;
        }
        this.checkArity(n, n, 0, `procedure '${t.target.procedure.name}'`, e);
        const p = t.target.procedure;
        return { type: p.returnType ?? UNKNOWN, target: t.target, noValue: p.returnType || p.returnTypeText ? undefined : p.name };
      }
      // On a table outside the project, `Rec.FieldName` without parentheses may be a field.
      if (t.recordMethod && t.recordMethod.ctx.status === 'found') {
        const arity = RECORD_METHOD_ARITY.get(t.recordMethod.name);
        if (arity) this.checkArity(arity[0], arity[1], 0, t.recordMethod.name, e);
        const result = RECORD_METHOD_RESULT.get(t.recordMethod.name);
        if (result) return { ...t, type: { kind: 'simple', name: result } };
      }
      // TODAY, STRLEN without parentheses: the result of the system function (B7)
      if (e.kind === 'ident' && t.target?.kind === 'builtin' && !t.target.receiver) {
        const result = GLOBAL_FUNCTION_RESULT.get(t.target.name);
        if (result) return { ...t, type: { kind: 'simple', name: result } };
      }
    }
    return t;
  }

  private visitExpression(e: Expression, scope: Scope, globals: Map<string, VariableSymbol>): Typed {
    switch (e.kind) {
      case 'ident':
        return this.resolveName(e, scope, globals);
      case 'literal':
        return { type: { kind: 'simple', name: e.literalType.toUpperCase() } };
      case 'member': {
        if (e.object.kind === 'ident') {
          const field = this.fieldShadowingVariable(e.object, e.member, scope, globals);
          if (field) return this.memberOf(field, e.member, e.object);
        }
        const recv = this.visit(e.object, scope, globals);
        return this.memberOf(recv, e.member, e.object);
      }
      case 'call': {
        const callee = this.visitExpression(e.callee, scope, globals);
        const fieldArgs = callee.recordMethod ? RECORD_FIELD_ARGUMENTS.get(callee.recordMethod.name) : undefined;
        const argTypes: (Typed | undefined)[] = [];
        // Arguments of a method on a receiver of unknown type (CurrForm.Ctrl.MatrixRec.SETFILTER("Period Start"))
        // may be fields of a record the model cannot see: no undeclared-name findings (0.3.3).
        // Rec."SECURITYFILTERING"("SECURITYFILTERING"): C/SIDE writes the option value quoted (0.3.6)
        const quietArgs =
          callee.unknownMember ||
          callee.recordMethod?.name === 'SECURITYFILTERING' ||
          (e.callee.kind === 'member' && !callee.target && !callee.recordMethod && callee.type.kind === 'unknown');
        e.args.forEach((arg, i) => {
          const isFieldArg = fieldArgs && (fieldArgs === 'all' || fieldArgs.includes(i));
          if (isFieldArg && arg.kind === 'ident' && callee.recordMethod) {
            this.fieldArgument(callee.recordMethod.ctx, arg, callee.recordMethod.name);
            argTypes.push(undefined);
          } else if (i === 0 && callee.queryColumnMethod && arg.kind === 'ident') {
            // Qry.SETRANGE(Code, ...): a column of the query, not a variable of the caller (0.3.5)
            argTypes.push(undefined);
          } else {
            this.rowArgument = arg.kind === 'index' ? arg : undefined;
            if (quietArgs) this.quietNames++;
            argTypes.push(this.visit(arg, scope, globals));
            if (quietArgs) this.quietNames--;
            this.rowArgument = undefined;
          }
        });
        if (callee.target?.kind === 'procedure' && this.arityMismatch(callee.target.procedure, e.args.length)) {
          const fallback = this.builtinFallback(e.callee, callee.target.procedure, e.args.length, scope);
          if (fallback) return fallback;
        }
        if (callee.target?.kind === 'procedure') {
          const params = callee.target.procedure.parameters;
          // after a wrong argument count the remaining arguments are not checked position by position (0.3.5)
          if (!this.checkArity(params.length, params.length, e.args.length, `procedure '${callee.target.procedure.name}'`, e.callee)) {
            const p = callee.target.procedure;
            return { type: p.returnType ?? UNKNOWN, noValue: p.returnType || p.returnTypeText ? undefined : p.name };
          }
          params.forEach((param, i) => {
            const arg = e.args[i];
            if (param.byRef && arg && !this.isAssignable(arg, argTypes[i])) {
              this.report('CAL0106', 'error', 'core', `Parameter '${param.name}' of '${callee.target!.kind === 'procedure' ? callee.target!.procedure.name : ''}' is VAR; pass a variable, field or array element, not an expression.`, arg);
            }
            // L5: a literal of an incompatible type passed by value (Integer parameter, 'txt' argument)
            if (arg && !param.byRef) this.checkLiteralAssignment({ type: param.type }, arg, `parameter '${param.name}'`);
            if (arg) this.checkTypeCompatibility(param.type, argTypes[i], arg, `parameter '${param.name}'`);
          });
          const p = callee.target.procedure;
          return { type: p.returnType ?? UNKNOWN, noValue: p.returnType || p.returnTypeText ? undefined : p.name };
        }
        if (callee.recordMethod) {
          const arity = RECORD_METHOD_ARITY.get(callee.recordMethod.name);
          if (arity) this.checkArity(arity[0], arity[1], e.args.length, callee.recordMethod.name, e.callee);
          const result = callee.recordMethod.ctx.status === 'found' ? RECORD_METHOD_RESULT.get(callee.recordMethod.name) : undefined;
          if (result) return { type: { kind: 'simple', name: result } };
        } else if (e.callee.kind === 'ident' && callee.target?.kind === 'builtin' && !callee.target.receiver) {
          // system functions (B6, 0.3.9): before, only checked when an own procedure hid the name
          const arity = GLOBAL_FUNCTION_ARITY.get(callee.target.name);
          if (arity) this.checkArity(arity[0], arity[1], e.args.length, callee.target.name, e.callee);
          const result = GLOBAL_FUNCTION_RESULT.get(callee.target.name);
          if (result) return { type: { kind: 'simple', name: result } };
        }
        return { type: UNKNOWN };
      }
      case 'index': {
        // A[i][j] is the same as A[i,j]: flatten the chain and consume the dimensions group by group.
        const groups: Expression[][] = [];
        let base: Expression = e;
        while (base.kind === 'index') {
          groups.unshift(base.indices);
          base = base.object;
        }
        const obj = this.visit(base, scope, globals);
        for (const g of groups) for (const i of g) this.visit(i, scope, globals);
        let type = obj.type;
        let g = 0;
        if (type.kind === 'array' && type.dimensions.length > 0) {
          const dims = type.dimensions.length;
          let used = 0;
          while (g < groups.length && used < dims) used += groups[g++].length;
          // CustAddr[ColumnNo] on ARRAY [3,8]: one row, passed as an argument to an ARRAY [8] parameter (A2)
          if (used < dims && g === groups.length && this.rowArgument === e) return { type: { ...type, dimensions: type.dimensions.slice(used) } };
          if (used !== dims) {
            this.report('CAL0111', 'error', 'core', `Array has ${dims} dimension(s) but ${used} index(es) are given.`, e);
            return { type: UNKNOWN };
          }
          type = type.element;
        } else if (type.kind === 'array') {
          g = 1;
          type = type.element;
        }
        for (; g < groups.length; g++) {
          if (type.kind === 'record' || (type.kind === 'simple' && NON_INDEXABLE.has(type.name)) || type.kind === 'array') {
            this.report('CAL0111', 'error', 'core', `A value of type ${formatType(type)} cannot be indexed.`, e);
            return { type: UNKNOWN };
          }
          if (type.kind === 'simple' && (type.name === 'TEXT' || type.name === 'CODE')) type = { kind: 'simple', name: 'CHAR' };
          else return { type: UNKNOWN };
        }
        return { type };
      }
      case 'scope': {
        // CODEUNIT::"Sales-Post", DATABASE::Customer, PAGE::"Customer Card": static object references
        const left = e.left;
        const ns = left.kind === 'ident' && !left.quoted ? OBJECT_NAMESPACES.get(left.name.toUpperCase()) : undefined;
        if (ns && left.kind === 'ident') {
          this.addRef(left, { kind: 'builtin', name: left.name.toUpperCase() });
          const target = /^\d+$/.test(e.member.name) ? this.index.get(ns, Number(e.member.name)) : this.index.getByName(ns, e.member.name);
          if (target) this.addRef(e.member, { kind: 'object', object: target });
          else this.missingObject(ns, /^\d+$/.test(e.member.name) ? Number(e.member.name) : undefined, e.member.name, e.member);
          return { type: { kind: 'simple', name: 'INTEGER' } };
        }
        // ACTION::OK, ACTION::LookupOK: the system option type of FORM/PAGE.RUNMODAL results (N1a).
        // A variable or field named Action (WITH, implicit record) still wins.
        if (left.kind === 'ident' && !left.quoted && left.name.toUpperCase() === 'ACTION' && !this.visibleName('ACTION', scope, globals)) {
          this.addRef(left, { kind: 'builtin', name: 'ACTION' });
          return { type: ACTION_TYPE };
        }
        // CLIENTTYPE::Phone, TEXTENCODING::UTF8, ...: system option types (0.3.5); a visible name still wins
        if (left.kind === 'ident' && !left.quoted && SYSTEM_OPTION_TYPES.has(left.name.toUpperCase()) && !this.visibleName(left.name.toUpperCase(), scope, globals)) {
          this.addRef(left, { kind: 'builtin', name: left.name.toUpperCase() });
          return { type: { kind: 'simple', name: left.name.toUpperCase() } };
        }
        // Option member access (Type::Item, "Table".Field::Member)
        this.scopeLeft = e.left;
        const lt = this.visit(e.left, scope, globals);
        this.scopeLeft = undefined;
        if (lt.type.kind === 'option' && lt.type.members.length > 0) {
          const want = e.member.name.trim().toUpperCase();
          const sys = lt.target?.kind === 'field' && lt.target.object.uri === '' ? lt.target : undefined;
          // `Type::"3"`: C/SIDE writes option values without a name (blank members, values beyond the
          // OptionString) as their ordinal (A9, 0.3.2). System tables differ between versions: any ordinal.
          // A member named like a number (`"Rounding Factor"::"1000"` with None,1,1000,1000000) is a name first (0.3.4).
          const namedMember = lt.type.members.some((m) => m.trim().toUpperCase() === want);
          if (/^\d+$/.test(want) && !sys && !namedMember) {
            const n = Number(want);
            // Beyond the OptionString: C/SIDE stores the ordinal, but no named option has it (Timo's decision, 0.3.3).
            if (n >= lt.type.members.length) {
              this.report('CAL0118', 'warning', 'core', `Option ordinal ${n} is beyond the OptionString of ${formatType(lt.type)} (${lt.type.members.length} values, 0..${lt.type.members.length - 1}).`, e.member);
              return { type: lt.type };
            }
            if ((lt.type.members[n]?.trim() ?? '') === '') return { type: lt.type };
          }
          if (/^\d+$/.test(want) && sys) return { type: lt.type };
          const names = [...lt.type.members, ...(sys ? localisedSystemOptions(sys.object.id, sys.field.id) : [])];
          if (!names.some((m) => m.trim().toUpperCase() === want)) {
            if (sys) {
              // System tables are not in the export and their option names depend on the language of
              // the installation: a warning, not an error (0.3.2).
              this.report('CAL0117', 'warning', 'core', `'${e.member.name}' is not a known option of ${sys.object.name}."${sys.field.name}" (${lt.type.members.join(',')}); option names of system tables depend on the language of the installation.`, e.member);
            } else this.report('CAL0107', 'error', 'core', `'${e.member.name}' is not an option of ${formatType(lt.type)}.`, e.member);
          }
          return { type: lt.type };
        }
        this.gap('unsupportedConstructs', 'X::Member on a value of unknown type');
        return { type: UNKNOWN };
      }
      case 'unary':
        this.visit(e.operand, scope, globals);
        return { type: UNKNOWN };
      case 'binary': {
        // Left-deep operator chains (`a + b + c ...`) are walked iteratively: a generated line with
        // thousands of operands must not overflow the stack (S10 fuzzing).
        const rights: Expression[] = [];
        let left: Expression = e;
        while (left.kind === 'binary') {
          rights.push(left.right);
          left = left.left;
        }
        const lt = this.visit(left, scope, globals);
        const rts: Typed[] = [];
        for (let i = rights.length - 1; i >= 0; i--) rts.push(this.visit(rights[i], scope, globals));
        // `Rec.Code = TRUE`: a comparison of a Boolean or a record with a value of another kind (B7)
        if (rights.length === 1 && COMPARISON_OPERATORS.has(e.operator)) {
          this.checkComparison(lt, rts[0], e);
          return { type: { kind: 'simple', name: 'BOOLEAN' } };
        }
        return { type: UNKNOWN };
      }
      case 'paren':
        return this.visit(e.expression, scope, globals);
      case 'set':
        for (const el of e.elements) this.visit(el, scope, globals);
        return { type: UNKNOWN };
      case 'range':
        if (e.from) this.visit(e.from, scope, globals);
        if (e.to) this.visit(e.to, scope, globals);
        return { type: UNKNOWN };
      default:
        return { type: UNKNOWN };
    }
  }

  // ---- S05 semantic checks ---------------------------------------------------------------

  private checkArity(min: number, max: number, given: number, what: string, span: Span): boolean {
    if (given >= min && given <= max) return true;
    const expected = min === max ? `${min}` : max === Infinity ? `at least ${min}` : `${min}–${max}`;
    this.report('CAL0105', 'error', 'core', `${what} expects ${expected} argument(s), ${given} given.`, span);
    return false;
  }

  private arityMismatch(p: ProcedureSymbol, given: number): boolean {
    return p.parameters.length !== given;
  }

  /**
   * An own procedure named like a system function or a method of the implicit record, called with
   * another number of arguments: C/SIDE calls the system function or the record method then
   * (`LOCAL PROCEDURE Clear()` and `CLEAR(Txt)`; a page procedure `AutofillQty()` calling
   * `AutofillQty(x)` of its source table), 0.3.5. Only unqualified calls of own procedures.
   */
  private builtinFallback(callee: Expression, p: ProcedureSymbol, given: number, scope: Scope | undefined): Typed | undefined {
    if (callee.kind !== 'ident' || callee.quoted || !scope) return undefined;
    if (!this.self.procedures.includes(p)) return undefined;
    const upper = callee.name.toUpperCase();
    const ctxs = [...scope.withStack, ...(scope.implicitRecord ? [scope.implicitRecord] : [])];
    // the reference to the own procedure was added before the arguments were bound
    const dropOwnRef = () => {
      for (let i = this.references.length - 1; i >= 0; i--) {
        const r = this.references[i];
        if (r.start === callee.start && r.end === callee.end) {
          this.references.splice(i, 1);
          return;
        }
      }
    };
    for (const ctx of ctxs) {
      if (ctx.status !== 'found' || !ctx.table || ctx.table === this.self) continue;
      const proc = lookups(ctx.table).procedures.get(upper);
      if (proc && proc.parameters.length === given && !proc.local) {
        dropOwnRef();
        const target: SymbolTarget = { kind: 'procedure', object: ctx.table, procedure: proc };
        this.addRef(callee, target);
        return { type: proc.returnType ?? UNKNOWN, target, noValue: proc.returnType || proc.returnTypeText ? undefined : proc.name };
      }
      const methodArity = RECORD_METHOD_ARITY.get(upper);
      if (RECORD_METHODS.has(upper) && (!methodArity || (given >= methodArity[0] && given <= methodArity[1]))) {
        dropOwnRef();
        const target: SymbolTarget = { kind: 'builtin', name: upper, receiver: 'Record' };
        this.addRef(callee, target);
        return { type: UNKNOWN, target };
      }
    }
    // the system function only when its argument count fits (Clear(Txt, 1, 2) fits neither, 0.3.6)
    const arity = GLOBAL_FUNCTION_ARITY.get(upper);
    if (arity && (given < arity[0] || given > arity[1])) return undefined;
    if (GLOBAL_FUNCTIONS.has(upper) || this.index.extraFunctions.has(upper)) {
      dropOwnRef();
      const target: SymbolTarget = { kind: 'builtin', name: upper };
      this.addRef(callee, target);
      return { type: UNKNOWN, target };
    }
    return undefined;
  }

  /** VAR arguments must be variables, fields or array elements (LNG-008). Unknown targets pass. */
  private isAssignable(arg: Expression, typed: Typed | undefined): boolean {
    const e = arg.kind === 'paren' ? arg.expression : arg;
    if (e.kind === 'index') return true;
    if (e.kind === 'ident' || e.kind === 'member') {
      const k = typed?.target?.kind;
      return k === undefined || k === 'variable' || k === 'field';
    }
    return e.kind === 'errorExpr';
  }

  /**
   * Values of clearly incompatible kinds (0.3.10, B7, CAL0119): record and non-record, records of
   * different tables, Boolean and text/number/date/time, text and number/date/time, ... Types the
   * model does not know (options, Char, Variant, DotNet, results of most functions) are not checked;
   * literals assigned to simple types stay CAL0108.
   */
  private checkTypeCompatibility(target: TypeInfo, value: Typed | undefined, expr: Expression, to?: string): void {
    if (!value) return;
    const isLiteral = expr.kind === 'literal' || (expr.kind === 'unary' && expr.operand.kind === 'literal');
    if (isLiteral && target.kind === 'simple') return;
    const a = typeCategory(target);
    const b = typeCategory(value.type);
    if (!a || !b) return;
    const what = `${to ? `passed to ${to} of type` : 'assigned to'} ${formatType(target)}`;
    // records: certain (CAL0119, warning)
    if (a === 'record' || b === 'record') {
      let bad = a !== b;
      if (!bad && target.kind === 'record' && value.type.kind === 'record') {
        bad = target.tableId !== undefined && value.type.tableId !== undefined && target.tableId !== value.type.tableId;
      }
      if (bad) this.report('CAL0119', 'warning', 'core', `A value of type ${formatType(value.type)} cannot be ${what}.`, expr);
      return;
    }
    // simple types: C/SIDE converts more than documented (Integer to Code compiles in a productive
    // NAV 2018 object, B22 of the 0.3.10 run). Values assigned to Text/Code are not checked; the other
    // pairs are an unconfirmed info (CAL0122) until checked against C/SIDE.
    if (a === b || a === 'text') return;
    if (DATE_TIME.has(a) && DATE_TIME.has(b) && (a === 'datetime' || b === 'datetime')) return;
    this.report('CAL0122', 'info', 'core', `A value of type ${formatType(value.type)} is probably not ${what} (unconfirmed conversion rule).`, expr, 'heuristic');
  }

  /** `Rec.Code = TRUE`, `Flag <> 'x'`, `Rec = 1`: only Boolean and record comparisons (B7). */
  private checkComparison(left: Typed, right: Typed, e: Expression): void {
    const a = typeCategory(left.type);
    const b = typeCategory(right.type);
    if (!a || !b || a === b) return;
    if (a === 'record' || b === 'record') {
      this.report('CAL0119', 'warning', 'core', `A value of type ${formatType(left.type)} cannot be compared with a value of type ${formatType(right.type)}.`, e);
      return;
    }
    if (a !== 'boolean' && b !== 'boolean') return;
    this.report('CAL0122', 'info', 'core', `A value of type ${formatType(left.type)} is probably not comparable with a value of type ${formatType(right.type)} (unconfirmed conversion rule).`, e, 'heuristic');
  }

  /** Literal assigned to an incompatible simple type, or a text literal longer than the target. */
  private checkLiteralAssignment(target: Typed, value: Expression, to?: string): void {
    const lit = value.kind === 'literal' ? value : value.kind === 'unary' && value.operand.kind === 'literal' ? value.operand : undefined;
    if (!lit || target.type.kind !== 'simple') return;
    const t = target.type.name;
    const lt = lit.literalType;
    const numeric = lt === 'integer' || lt === 'decimal' || lt === 'biginteger';
    const allowed: Record<string, boolean | undefined> = {
      INTEGER: numeric,
      BIGINTEGER: numeric,
      DECIMAL: numeric,
      TEXT: lt === 'string',
      CODE: lt === 'string',
      BOOLEAN: lt === 'boolean',
      DATE: lt === 'date',
      TIME: lt === 'time',
    };
    const ok = allowed[t];
    if (ok === false) {
      this.report('CAL0108', 'error', 'core', `${/^[aeiou]/.test(lt) ? 'An' : 'A'} ${lt} value cannot be ${to ? `passed to ${to} of type` : 'assigned to'} ${formatType(target.type)}.`, value);
      return;
    }
    if ((t === 'TEXT' || t === 'CODE') && lt === 'string' && target.type.length !== undefined) {
      const len = lit.raw.slice(1, -1).replace(/''/g, "'").length;
      if (len > target.type.length) {
        this.report('CAL0109', 'warning', 'core', `Text of length ${len} does not fit into ${formatType(target.type)}; this overflows at runtime.`, value);
      }
    }
  }

  /** Members of Page/Report/XMLport/Query/Form/Dataport variables. */
  private objectVariableMember(t: Extract<TypeInfo, { kind: 'object' }>, member: Identifier): Typed {
    const obj = t.id !== undefined ? this.index.get(t.objectType, t.id) : t.name ? this.index.getByName(t.objectType, t.name) : undefined;
    const upper = member.name.toUpperCase();
    if (obj && obj.extraction === 'complete') {
      const proc = lookups(obj).procedures.get(upper);
      if (proc) {
        const target: SymbolTarget = { kind: 'procedure', object: obj, procedure: proc };
        this.addRef(member, target);
        if (proc.local) this.report('CAL0104', 'error', 'core', `Procedure '${proc.name}' of ${obj.type} ${obj.id} "${obj.name}" is LOCAL and cannot be called from here.`, member);
        return { type: proc.returnType ?? UNKNOWN, target };
      }
    }
    const methods = (OBJECT_VARIABLE_METHODS as Record<string, ReadonlySet<string>>)[t.objectType];
    if (!member.quoted && methods?.has(upper)) {
      const target: SymbolTarget = { kind: 'builtin', name: upper, receiver: t.objectType };
      this.addRef(member, target);
      if (t.objectType === 'Query' && QUERY_COLUMN_METHODS.has(upper)) return { type: UNKNOWN, target, queryColumnMethod: { query: obj } };
      return { type: UNKNOWN, target };
    }
    // Qry.Code after Qry.READ: the value of a column (0.3.5)
    const column = t.objectType === 'Query' && obj ? this.queryColumn(obj, member.name) : false;
    if (column === 'ambiguous') {
      this.report('CAL0121', 'warning', 'core', `'${member.name}' matches more than one unnamed column of Query ${obj!.id} "${obj!.name}" (names derived from DataSource); give the columns a name.`, member);
      return { type: UNKNOWN };
    }
    if (column) return { type: UNKNOWN };
    // all columns of the query are known: an unknown member is a mistake, not a boundary (0.3.10, B20)
    if (t.objectType === 'Query' && obj && obj.extraction === 'complete' && !member.quoted) {
      this.report('CAL0121', 'warning', 'core', `'${member.name}' is neither a column nor a procedure of Query ${obj.id} "${obj.name}", nor a Query method.`, member);
      return { type: UNKNOWN, unknownMember: true };
    }
    // The method lists are not exhaustive: an unknown member is a boundary, not an error.
    this.gap('unresolvedNames', `unknown member of a ${t.objectType} variable (CAL9001)`);
    this.report('CAL9001', 'info', 'coverage', `'${member.name}' is neither a procedure of ${t.objectType} ${t.id ?? t.name ?? '?'} nor a modelled ${t.objectType} method; checks depending on it are skipped.`, member, 'heuristic');
    return { type: UNKNOWN };
  }

  /**
   * TableRelation values: `Table[.Field] [WHERE (...)]`, also as `IF (...) ... ELSE ...` chains
   * (S05, extended in 0.2). Target tables and fields are checked; filter fields are checked
   * against the related table, `FIELD(x)` and IF conditions against the own table when the
   * relation belongs to a table field. Values the parser does not understand stay an analysis
   * boundary without diagnostics.
   */
  /** L3: the same field number, field name, variable or procedure declared twice (CAL0113). */
  private checkDuplicates(): void {
    const dup = <T>(items: T[], key: (t: T) => string | undefined, report: (t: T, first: T) => void) => {
      const seen = new Map<string, T>();
      for (const it of items) {
        const k = key(it);
        if (k === undefined) continue;
        const first = seen.get(k);
        if (first) report(it, first);
        else seen.set(k, it);
      }
    };
    const kind = this.node.type;
    for (const section of this.node.sections) {
      if (section.kind === 'fields') {
        const fields = section.fields ?? [];
        dup(fields, (f) => String(f.id), (f) => this.report('CAL0113', 'warning', 'core', `Field number ${f.id} is used twice in ${kind} ${this.node.id}.`, f.idSpan));
        dup(fields, (f) => f.name.trim().toUpperCase() || undefined, (f) => this.report('CAL0113', 'warning', 'core', `Field name '${f.name}' is used twice in ${kind} ${this.node.id}.`, f.nameSpan));
      }
      if (section.kind === 'code' && section.code) {
        const code = section.code;
        dup(code.variables, (v) => v.name.name.toUpperCase() || undefined, (v) => this.report('CAL0113', 'warning', 'core', `Global variable '${v.name.name}' is declared twice.`, v.name));
        dup(
          code.procedures.filter((p) => p.kind === 'procedure'),
          (p) => p.name.name.toUpperCase() || undefined,
          (p) => this.report('CAL0113', 'warning', 'core', `Procedure '${p.name.name}' is declared twice.`, p.name),
        );
        for (const p of code.procedures) {
          const names: { name: Identifier }[] = [...p.parameters, ...p.variables];
          if (p.returnName) names.push({ name: p.returnName });
          dup(names, (v) => v.name.name.toUpperCase() || undefined, (v) => this.report('CAL0113', 'warning', 'core', `'${v.name.name}' is declared twice in procedure '${p.name.name}' (parameters, local variables and return value share one scope).`, v.name));
        }
      }
    }
  }

  /** CalcFormula=Sum("Table".Field WHERE (Filter=FIELD(Own))): same grammar inside the aggregate (L4). */
  private bindCalcFormula(prop: PropertyNode): void {
    const raw = this.file.text.slice(prop.valueSpan.start, prop.valueSpan.end);
    const m = /^(\s*-?\s*(?:Sum|Average|Exist|Count|Min|Max|Lookup)\s*\()([\s\S]*)\)\s*$/i.exec(raw);
    if (!m) return; // analysis boundary
    this.bindTableRelation(prop, true, 'CalcFormula', m[2], prop.valueSpan.start + m[1].length);
  }

  private bindTableRelation(prop: PropertyNode, ownTableField: boolean, label = 'TableRelation', text?: string, offset?: number): void {
    const base = offset ?? prop.valueSpan.start;
    const raw = text ?? this.file.text.slice(prop.valueSpan.start, prop.valueSpan.end);
    const targets = parseTableRelation(raw);
    if (!targets) return; // analysis boundary
    this.bound(prop);
    const span = (n: RelName) => ({ start: base + n.start, end: base + n.end });
    const own = ownTableField && this.self.extraction === 'complete' ? this.self : undefined;
    const checkField = (table: ObjectSymbol, n: RelName, what: string) => {
      // exact source text first (`Contact  No.` with two blanks, TAB5085), then with whitespace normalised
      // on both sides (names wrapped over lines by C/SIDE), 0.3.4
      const exact = raw.slice(n.start, n.end).replace(/^"|"$/g, '').trim().toUpperCase();
      const l = lookups(table);
      const field =
        l.fields.get(exact) ??
        l.fields.get(n.name.toUpperCase()) ??
        (memberNames?.add('*'), table.fields.find((f) => f.name.replace(/\s+/g, ' ').trim().toUpperCase() === n.name.toUpperCase()));
      if (field) this.addRef(span(n), { kind: 'field', object: table, field });
      // the message quotes the source text (`Contact  No.` with two blanks), the lookup is whitespace-normalised
      else this.report('CAL0101', 'error', 'core', `'${raw.slice(n.start, n.end).replace(/^"|"$/g, '')}' is not a field of Table ${table.id} "${table.name}" (${what}).`, span(n));
    };
    for (const t of targets) {
      if (own) for (const c of t.conditions) checkField(own, c.field, `${label} condition`);
      if (own) for (const w of t.where) if (w.sourceField) checkField(own, w.sourceField, `${label} FIELD filter`);
      const isNumber = /^\d+$/.test(t.table.name);
      const { target, id } = isNumber ? { target: this.index.get('Table', Number(t.table.name)), id: Number(t.table.name) } : this.objectByName('Table', t.table.name);
      if (!target) {
        this.missingObject('Table', id, id === undefined ? t.table.name : undefined, span(t.table), ` (${label})`);
        continue;
      }
      this.addRef(span(t.table), { kind: 'object', object: target });
      if (target.extraction !== 'complete') continue;
      if (t.field) checkField(target, t.field, label);
      for (const w of t.where) checkField(target, w.field, `${label} filter`);
    }
  }

  /** Column, filter or data item of a query by name (case-insensitive). */
  private queryColumn(query: ObjectSymbol, name: string): boolean | 'ambiguous' {
    const upper = name.toUpperCase();
    // A column without a name is addressed by a name derived from its DataSource (and Method):
    // spaces and special characters become '_' ("Field 4" -> Field_4, Sum of "Amount (LCY)" ->
    // Sum_Amount_LCY). The exact rule is not documented, so letters and digits are compared (B9).
    const alnum = (x: string) => x.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
    const key = alnum(name);
    if (query.elements.some((el) => el.name?.toUpperCase() === upper)) return true;
    const derived = query.elements.filter((el) => !el.name?.trim() && !!el.dataSource && (alnum(el.dataSource) === key || (!!el.method && alnum(el.method + el.dataSource) === key)));
    // two unnamed columns that differ only in special characters ("Field 4", "Field-4"): which one
    // is meant cannot be told from the names (0.3.11, B20)
    if (derived.length > 1) return 'ambiguous';
    return derived.length === 1;
  }

  /** Field-name argument of SETRANGE/TESTFIELD/... (LNG-009). */
  private fieldArgument(ctx: RecordCtx, arg: Identifier, method: string): void {
    if (ctx.status !== 'found' || !ctx.table) return;
    const field = lookups(ctx.table).fields.get(arg.name.toUpperCase());
    if (field) {
      this.addRef(arg, { kind: 'field', object: ctx.table, field });
      return;
    }
    this.report('CAL0101', 'error', 'core', `'${arg.name}' is not a field of Table ${ctx.table.id} "${ctx.table.name}" (argument of ${method}).`, arg);
  }
}

/** Optimal string alignment distance, cut off above `max`. */
function editDistance(a: string, b: string, max: number): number {
  const prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
    prev2.splice(0, prev2.length, ...prev);
    prev = cur;
  }
  return prev[b.length];
}

export function describeTarget(t: SymbolTarget): string {
  switch (t.kind) {
    case 'field':
      return `Field ${t.field.id} "${t.field.name}" : ${t.field.dataType} — Table ${t.object.id} "${t.object.name}"`;
    case 'variable':
      return `${t.scope} variable ${t.variable.name} : ${t.variable.typeText || formatType(t.variable.type)}`;
    case 'procedure': {
      const params = t.procedure.parameters.map((p) => `${p.byRef ? 'VAR ' : ''}${p.name} : ${p.typeText}`).join('; ');
      const ret = t.procedure.returnTypeText ? ` : ${t.procedure.returnTypeText}` : '';
      return `${t.procedure.local ? 'LOCAL ' : ''}PROCEDURE ${t.procedure.name}(${params})${ret} — ${t.object.type} ${t.object.id} "${t.object.name}"`;
    }
    case 'object':
      return `${t.object.type} ${t.object.id} "${t.object.name}"`;
    case 'builtin':
      return `${t.receiver ? `${t.receiver}.` : ''}${t.name} (built-in; signature not modelled yet)`;
  }
}

export function targetLocation(t: SymbolTarget) {
  switch (t.kind) {
    case 'field':
      return t.field.location;
    case 'variable':
      return t.variable.location;
    case 'procedure':
      return t.procedure.location;
    case 'object':
      return t.object.location;
    default:
      return undefined;
  }
}
