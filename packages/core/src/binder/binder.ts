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
import type { ObjectNode, PropertyNode } from '../export-parser/model';
import type { SourceFile } from '../source-model/source-file';
import type { Range } from '../source-model/line-map';
import type { CalDiagnostic } from '../analyzers/diagnostics';
import { objectRefsOf } from '../symbols/object-refs';
import { helpUriFor } from '../analyzers/diagnostics';
import {
  CODEUNIT_METHODS,
  GLOBAL_FUNCTIONS,
  RECORD_FIELD_ARGUMENTS,
  RECORD_METHODS,
} from '../platform-model/builtins';
import type { FieldSymbol, ObjectSymbol, ProcedureSymbol, TypeInfo, VariableSymbol } from '../symbols/model';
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
}

export interface BindResult {
  references: Reference[];
  diagnostics: CalDiagnostic[];
  coverage: BindCoverage;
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
}

interface Typed {
  type: TypeInfo;
  target?: SymbolTarget;
  /** Receiver context when the expression names a record built-in method. */
  recordMethod?: { ctx: RecordCtx; name: string };
}

const UNKNOWN: TypeInfo = { kind: 'unknown' };

const lookupCache = new WeakMap<ObjectSymbol, { fields: Map<string, FieldSymbol>; procedures: Map<string, ProcedureSymbol>; globals: Map<string, VariableSymbol> }>();

function lookups(o: ObjectSymbol) {
  let l = lookupCache.get(o);
  if (!l) {
    l = {
      fields: new Map(o.fields.map((f) => [f.name.toUpperCase(), f])),
      procedures: new Map(o.procedures.map((p) => [p.name.toUpperCase(), p])),
      globals: new Map(o.globals.map((g) => [g.name.toUpperCase(), g])),
    };
    lookupCache.set(o, l);
  }
  return l;
}

/**
 * Binds names in Table and Codeunit code (S01 scope; ADR-0005). Unknown receivers propagate as
 * `unknown` without follow-up errors (PKG-009, LNG-016).
 */
export class Binder {
  private readonly references: Reference[] = [];
  private readonly diagnostics: CalDiagnostic[] = [];
  private readonly coverage: BindCoverage = { unresolvedNames: 0, unsupportedConstructs: 0, missingExternalMetadata: 0, unresolvedStaticReferences: 0 };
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
    this.references.push({ start: span.start, end: span.end, range: this.range(span), target });
  }

  // ---- entry ----------------------------------------------------------------------------

  bind(): BindResult {
    this.bindStaticObjectRefs();
    if (this.node.type !== 'Table' && this.node.type !== 'Codeunit') {
      // Declarations and object references are checked; trigger/procedure bodies are not bound yet (S04).
      for (const section of this.node.sections) {
        if (section.kind !== 'code' || !section.code) continue;
        for (const v of section.code.variables) this.checkDeclaredType(v.type);
        for (const p of section.code.procedures) {
          for (const param of p.parameters) this.checkDeclaredType(param.type);
          if (p.returnType) this.checkDeclaredType(p.returnType);
          for (const v of p.variables) this.checkDeclaredType(v.type);
        }
      }
      if (!this.hasCode()) return this.result();
      this.coverage.unsupportedConstructs++;
      this.report(
        'CAL9002',
        'info',
        'coverage',
        `${this.node.type} code (triggers and procedures) is not bound or type-checked in this release; declarations and object references are.`,
        this.node.nameSpan,
      );
      return this.result();
    }
    const tableCtx: RecordCtx | undefined =
      this.node.type === 'Table' ? { type: { kind: 'record', tableId: this.node.id }, table: this.self, status: this.self.extraction === 'complete' ? 'found' : 'partial' } : undefined;
    const globals = lookups(this.self).globals;

    for (const section of this.node.sections) {
      if (section.semanticSupport === 'structural-only') {
        this.coverage.unsupportedConstructs++;
        this.report('CAL9002', 'info', 'coverage', `Section ${section.name} is preserved but not analysed semantically in this release.`, section.nameSpan);
        continue;
      }
      if (section.kind === 'code' && section.code) {
        const code = section.code;
        for (const v of code.variables) this.checkDeclaredType(v.type);
        for (const p of code.procedures) this.bindProcedure(p, tableCtx, globals);
      }
      if (section.kind === 'properties') {
        for (const prop of section.properties ?? []) this.bindTriggerProperty(prop, tableCtx, globals);
      }
      if (section.kind === 'fields') {
        for (const f of section.fields ?? []) for (const prop of f.properties) this.bindTriggerProperty(prop, tableCtx, globals);
      }
      if (section.kind === 'keys') {
        for (const k of section.keys ?? []) for (const prop of k.properties) this.bindTriggerProperty(prop, tableCtx, globals);
      }
    }
    return this.result();
  }

  /** Whether the object has trigger or procedure code (the documentation trigger does not count). */
  private hasCode(): boolean {
    const props = (list: PropertyNode[] | undefined): boolean => (list ?? []).some((p) => !!p.trigger);
    for (const section of this.node.sections) {
      if (section.code && section.code.procedures.length > 0) return true;
      if (props(section.properties)) return true;
      for (const f of section.fields ?? []) if (props(f.properties)) return true;
    }
    return this.node.elements.some((el) => props(el.properties));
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
        else {
          this.coverage.unresolvedStaticReferences++;
          this.report('CAL0102', 'error', 'core', `${ref.type} ${ref.id ?? `"${ref.name}"`} (${ref.property}) is not part of the project.`, ref.span);
        }
      }
    }
  }

  private result(): BindResult {
    return { references: this.references, diagnostics: this.diagnostics, coverage: this.coverage };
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
      else {
        this.coverage.unresolvedStaticReferences++;
        this.report('CAL0102', 'error', 'core', `${objectType} ${id ?? `"${name}"`} is not part of the project.`, type.objectRef);
      }
    }
  }

  private newScope(tableCtx: RecordCtx | undefined): Scope {
    const implicit = new Map<string, VariableSymbol>();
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
    if (procSym) this.addRef(p.name, { kind: 'procedure', object: this.self, procedure: procSym });
    if (p.body) this.bindStatement(p.body, scope, globals);
  }

  private bindTriggerProperty(prop: PropertyNode, tableCtx: RecordCtx | undefined, globals: Map<string, VariableSymbol>): void {
    if (!prop.trigger) return;
    const scope = this.newScope(tableCtx);
    // Codeunit OnRun with TableNo: implicit Rec parameter.
    if (this.node.type === 'Codeunit' && prop.name.toUpperCase() === 'ONRUN') {
      const tableNo = Number(this.self.properties['TableNo']);
      if (Number.isInteger(tableNo) && tableNo > 0) {
        scope.implicit.set('REC', {
          symbolId: `${this.self.symbolId}/implicit:Rec`,
          name: 'Rec',
          typeText: `Record ${tableNo}`,
          type: { kind: 'record', tableId: tableNo },
          location: this.self.location,
        });
      }
    }
    this.bindTrigger(prop.trigger, scope, globals, `${this.self.symbolId}/trigger:${prop.name.toUpperCase()}`);
  }

  private bindTrigger(t: TriggerBody, scope: Scope, globals: Map<string, VariableSymbol>, parentId: string): void {
    this.declareLocals(scope, parentId, t.variables);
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
      case 'assign':
        expr(s.target);
        expr(s.value);
        break;
      case 'expr':
        expr(s.expression);
        break;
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
        break;
      default:
        break;
    }
  }

  // ---- expressions ----------------------------------------------------------------------

  private recordCtx(type: Extract<TypeInfo, { kind: 'record' }>): RecordCtx {
    const table = type.tableId !== undefined ? this.index.get('Table', type.tableId) : type.tableName ? this.index.getByName('Table', type.tableName) : undefined;
    if (!table) return { type, status: 'missing' };
    return { type, table, status: table.extraction === 'complete' ? 'found' : 'partial' };
  }

  /** Resolve `name` as a member of a record context. undefined = definitely not a member. */
  private recordMember(ctx: RecordCtx, id: Identifier): Typed | 'unknown' | undefined {
    if (ctx.status !== 'found' || !ctx.table) {
      return 'unknown';
    }
    const upper = id.name.toUpperCase();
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
        this.report('CAL0104', 'error', 'core', `Procedure '${proc.name}' of Table ${ctx.table.id} "${ctx.table.name}" is LOCAL and cannot be called from here.`, id);
      }
      return { type: proc.returnType ?? UNKNOWN, target };
    }
    if (!id.quoted && RECORD_METHODS.has(upper)) {
      const target: SymbolTarget = { kind: 'builtin', name: upper, receiver: 'Record' };
      this.addRef(id, target);
      return { type: UNKNOWN, target, recordMethod: { ctx, name: upper } };
    }
    return undefined;
  }

  private resolveName(id: Identifier, scope: Scope, globals: Map<string, VariableSymbol>): Typed {
    const upper = id.name.toUpperCase();
    // 1. WITH contexts, innermost first: record members shadow variables.
    for (let i = scope.withStack.length - 1; i >= 0; i--) {
      const r = this.recordMember(scope.withStack[i], id);
      if (r === 'unknown') {
        this.coverage.unresolvedNames++;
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
    if (implicit) return this.varRef(id, implicit, 'implicit');
    // 5. implicit record of a table (fields, table procedures, record methods)
    if (scope.implicitRecord) {
      const r = this.recordMember(scope.implicitRecord, id);
      if (r === 'unknown') {
        this.coverage.unresolvedNames++;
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
    // 7. system functions
    if (!id.quoted && GLOBAL_FUNCTIONS.has(upper)) {
      const target: SymbolTarget = { kind: 'builtin', name: upper };
      this.addRef(id, target);
      return { type: UNKNOWN, target };
    }
    // Unknown simple names are an analysis boundary until the platform model is `tested`.
    this.coverage.unresolvedNames++;
    this.report('CAL9001', 'info', 'coverage', `'${id.name}' is not resolved by the current platform model; checks depending on it are skipped.`, id, 'heuristic');
    return { type: UNKNOWN };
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
      return { type: UNKNOWN };
    }
    if (t.kind === 'object') {
      if (t.objectType !== 'Codeunit') {
        this.coverage.unsupportedConstructs++;
        return { type: UNKNOWN };
      }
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
      this.coverage.missingExternalMetadata++;
      return { type: UNKNOWN };
    }
    if (t.kind === 'simple') {
      // Methods of complex simple types (BigText, File, InStream, ...) are not modelled yet.
      this.coverage.unsupportedConstructs++;
    }
    void receiverSpan;
    return { type: UNKNOWN };
  }

  private visit(e: Expression, scope: Scope, globals: Map<string, VariableSymbol>): Typed {
    switch (e.kind) {
      case 'ident':
        return this.resolveName(e, scope, globals);
      case 'literal':
        return { type: { kind: 'simple', name: e.literalType.toUpperCase() } };
      case 'member': {
        const recv = this.visit(e.object, scope, globals);
        return this.memberOf(recv, e.member, e.object);
      }
      case 'call': {
        const callee = this.visit(e.callee, scope, globals);
        const fieldArgs = callee.recordMethod ? RECORD_FIELD_ARGUMENTS.get(callee.recordMethod.name) : undefined;
        e.args.forEach((arg, i) => {
          const isFieldArg = fieldArgs && (fieldArgs === 'all' || fieldArgs.includes(i));
          if (isFieldArg && arg.kind === 'ident' && callee.recordMethod) {
            this.fieldArgument(callee.recordMethod.ctx, arg, callee.recordMethod.name);
          } else this.visit(arg, scope, globals);
        });
        if (callee.target?.kind === 'procedure') return { type: callee.target.procedure.returnType ?? UNKNOWN };
        return { type: UNKNOWN };
      }
      case 'index': {
        const obj = this.visit(e.object, scope, globals);
        for (const i of e.indices) this.visit(i, scope, globals);
        if (obj.type.kind === 'array') return { type: obj.type.element };
        return { type: UNKNOWN };
      }
      case 'scope':
        // Option member access (Type::Item, "Table".Field::Member): validated in S05.
        this.coverage.unsupportedConstructs++;
        return { type: UNKNOWN };
      case 'unary':
        this.visit(e.operand, scope, globals);
        return { type: UNKNOWN };
      case 'binary':
        this.visit(e.left, scope, globals);
        this.visit(e.right, scope, globals);
        return { type: UNKNOWN };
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
