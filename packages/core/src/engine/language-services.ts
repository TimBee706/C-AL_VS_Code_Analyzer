/**
 * Editor language services on top of a project analysis (S08, UX-005, UX-008): completion,
 * signature help, semantic tokens and folding. They use the analysis of the current editor text
 * (overlays), report nothing when a receiver's type is unknown and never invent signatures.
 */
import type { CodeScope, SymbolTarget } from '../binder/binder';
import type { ObjectType } from '../export-parser/model';
import { CODEUNIT_METHODS, GLOBAL_FUNCTIONS, OBJECT_NAMESPACES, OBJECT_VARIABLE_METHODS, RECORD_METHODS } from '../platform-model/builtins';
import type { FieldSymbol, ObjectSymbol, ProcedureSymbol, TypeInfo, VariableSymbol } from '../symbols/model';
import type { FileAnalysis, ProjectAnalysis } from './analyze';

export type CompletionKind = 'variable' | 'field' | 'procedure' | 'method' | 'function' | 'keyword' | 'enumMember' | 'object' | 'namespace';

export interface CompletionEntry {
  label: string;
  /** Text to insert (quoted when the name is not a plain identifier). */
  insertText: string;
  kind: CompletionKind;
  detail?: string;
}

export interface CompletionResult {
  items: CompletionEntry[];
  /** What the completion is based on; `unknown-receiver` returns no items on purpose (UX-005). */
  context: 'names' | 'members' | 'option-members' | 'objects' | 'unknown-receiver' | 'none';
  receiver?: string;
}

const KEYWORDS = [
  'BEGIN', 'END', 'IF', 'THEN', 'ELSE', 'CASE', 'OF', 'WHILE', 'DO', 'REPEAT', 'UNTIL', 'FOR', 'TO', 'DOWNTO', 'WITH', 'EXIT',
  'AND', 'OR', 'NOT', 'XOR', 'DIV', 'MOD', 'IN', 'TRUE', 'FALSE',
];

const PLAIN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const quoteIfNeeded = (name: string) => (PLAIN.test(name) ? name : `"${name}"`);
const unquote = (s: string) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s);

/** Innermost procedure/trigger scope containing `offset`. */
export function scopeAt(fa: FileAnalysis, offset: number): CodeScope | undefined {
  let best: CodeScope | undefined;
  for (const s of fa.bind?.scopes ?? []) {
    if (s.start <= offset && offset <= s.end && (!best || s.end - s.start < best.end - best.start)) best = s;
  }
  return best;
}

/** True when `offset` is inside a string literal or comment (lexical check within the scope). */
function inStringOrComment(text: string, offset: number, scopeStart: number): boolean {
  const lineStart = Math.max(text.lastIndexOf('\n', offset - 1) + 1, scopeStart);
  const line = text.slice(lineStart, offset);
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'") inString = !inString;
    else if (!inString && c === '/' && line[i + 1] === '/') return true;
  }
  if (inString) return true;
  // inside code, `{ ... }` is a block comment
  const open = text.lastIndexOf('{', offset - 1);
  return open >= scopeStart && text.lastIndexOf('}', offset - 1) < open;
}

export class LanguageServices {
  constructor(private readonly analysis: ProjectAnalysis) {}

  private table(type: TypeInfo | undefined): ObjectSymbol | undefined {
    if (type?.kind !== 'record') return undefined;
    const idx = this.analysis.index;
    if (type.tableId !== undefined) return idx.get('Table', type.tableId);
    return type.tableName ? idx.getByName('Table', type.tableName) : undefined;
  }

  private object(type: TypeInfo): ObjectSymbol | undefined {
    if (type.kind !== 'object') return undefined;
    const idx = this.analysis.index;
    if (type.id !== undefined) return idx.get(type.objectType, type.id);
    return type.name ? idx.getByName(type.objectType, type.name) : undefined;
  }

  /** Variable visible at the scope: locals > parameters > return > implicit, then globals. */
  private variable(fa: FileAnalysis, scope: CodeScope | undefined, name: string): VariableSymbol | undefined {
    const n = name.toUpperCase();
    const vars = scope?.variables ?? [];
    for (let i = vars.length - 1; i >= 0; i--) if (vars[i].name.toUpperCase() === n) return vars[i];
    return fa.objects[0]?.globals.find((g) => g.name.toUpperCase() === n);
  }

  private implicitField(scope: CodeScope | undefined, name: string): FieldSymbol | undefined {
    return this.table(scope?.implicitRecord)?.fields.find((f) => f.name.toUpperCase() === name.toUpperCase());
  }

  /** Completion at `offset` of the file's current text (UX-005). */
  completions(fa: FileAnalysis, offset: number): CompletionResult {
    const text = fa.file.text;
    const scope = scopeAt(fa, offset);
    if (!scope || inStringOrComment(text, offset, scope.start)) return { items: [], context: 'none' };
    const before = text.slice(Math.max(scope.start, offset - 400), offset);

    // `X::` / `X.Y::` — option members, or objects of a namespace (DATABASE::, CODEUNIT::, ...)
    const scopeMatch = /(?:("[^"\r\n]*"|[A-Za-z_]\w*)\s*\.\s*)?("[^"\r\n]*"|[A-Za-z_]\w*)\s*::\s*("?[^"\s]*)$/.exec(before);
    if (scopeMatch) {
      const [, qualifier, rawName] = scopeMatch;
      const name = unquote(rawName);
      const ns = !qualifier ? OBJECT_NAMESPACES.get(name.toUpperCase()) : undefined;
      if (ns) {
        const items = this.analysis.index
          .all()
          .filter((o) => o.type === (ns as ObjectType))
          .map((o) => ({ label: o.name, insertText: quoteIfNeeded(o.name), kind: 'object' as const, detail: `${o.type} ${o.id}` }));
        return { items, context: 'objects', receiver: name };
      }
      let members: string[] | undefined;
      if (qualifier) {
        const v = this.variable(fa, scope, unquote(qualifier));
        members = this.table(v?.type)?.fields.find((f) => f.name.toUpperCase() === name.toUpperCase())?.optionMembers;
      } else {
        const v = this.variable(fa, scope, name);
        if (v?.type.kind === 'option') members = v.type.members;
        else members = v ? undefined : this.implicitField(scope, name)?.optionMembers;
      }
      if (!members) return { items: [], context: 'unknown-receiver', receiver: qualifier ? `${qualifier}.${rawName}` : rawName };
      const items = members.map((m) => ({ label: m.trim() === '' ? '" "' : m, insertText: PLAIN.test(m) ? m : `"${m}"`, kind: 'enumMember' as const }));
      return { items, context: 'option-members', receiver: name };
    }

    // `X.` — members of a variable
    const memberMatch = /(\.\s*)?("[^"\r\n]*"|[A-Za-z_]\w*)\s*\.\s*("?[^".\s]*)$/.exec(before);
    if (memberMatch && !/\d$/.test(memberMatch[2])) {
      const [, chained, rawName] = memberMatch;
      if (chained) return { items: [], context: 'unknown-receiver', receiver: rawName }; // a.b.c: type of a.b not tracked here
      const name = unquote(rawName);
      const v = this.variable(fa, scope, name);
      if (!v) return { items: [], context: 'unknown-receiver', receiver: rawName };
      const items = this.memberItems(v.type);
      return items ? { items, context: 'members', receiver: rawName } : { items: [], context: 'unknown-receiver', receiver: rawName };
    }

    // unqualified names
    const items: CompletionEntry[] = [];
    const seen = new Set<string>();
    const add = (e: CompletionEntry) => {
      const k = e.label.toUpperCase();
      if (seen.has(k)) return;
      seen.add(k);
      items.push(e);
    };
    for (let i = scope.variables.length - 1; i >= 0; i--) {
      const v = scope.variables[i];
      add({ label: v.name, insertText: quoteIfNeeded(v.name), kind: 'variable', detail: v.typeText });
    }
    const self = fa.objects[0];
    for (const g of self?.globals ?? []) add({ label: g.name, insertText: quoteIfNeeded(g.name), kind: 'variable', detail: g.typeText });
    for (const p of self?.procedures ?? []) add({ label: p.name, insertText: quoteIfNeeded(p.name), kind: 'procedure', detail: signatureLabel(p) });
    for (const f of this.table(scope.implicitRecord)?.fields ?? []) add({ label: f.name, insertText: quoteIfNeeded(f.name), kind: 'field', detail: f.dataType });
    for (const fn of GLOBAL_FUNCTIONS) add({ label: fn, insertText: fn, kind: 'function', detail: 'System function' });
    for (const ns of OBJECT_NAMESPACES.keys()) add({ label: ns, insertText: ns, kind: 'namespace' });
    for (const k of KEYWORDS) add({ label: k, insertText: k, kind: 'keyword' });
    return { items, context: 'names' };
  }

  private memberItems(type: TypeInfo): CompletionEntry[] | undefined {
    if (type.kind === 'record') {
      const table = this.table(type);
      const items: CompletionEntry[] = [];
      for (const f of table?.fields ?? []) items.push({ label: f.name, insertText: quoteIfNeeded(f.name), kind: 'field', detail: f.dataType });
      for (const p of table?.procedures ?? []) if (!p.local) items.push({ label: p.name, insertText: quoteIfNeeded(p.name), kind: 'procedure', detail: signatureLabel(p) });
      for (const m of RECORD_METHODS) items.push({ label: m, insertText: m, kind: 'method', detail: 'Record method' });
      return items;
    }
    if (type.kind === 'object') {
      const obj = this.object(type);
      const items: CompletionEntry[] = [];
      for (const p of obj?.procedures ?? []) if (!p.local) items.push({ label: p.name, insertText: quoteIfNeeded(p.name), kind: 'procedure', detail: signatureLabel(p) });
      const builtins = type.objectType === 'Codeunit' ? CODEUNIT_METHODS : OBJECT_VARIABLE_METHODS[type.objectType as keyof typeof OBJECT_VARIABLE_METHODS];
      for (const m of builtins ?? []) items.push({ label: m, insertText: m, kind: 'method', detail: `${type.objectType} method` });
      return items;
    }
    return undefined; // simple, external (DotNet/Automation), option, unknown: no claims
  }

  /** Signature help for user procedures (UX-008). Built-ins are not modelled with signatures. */
  signature(fa: FileAnalysis, offset: number): { label: string; parameters: string[]; activeParameter: number; procedure: ProcedureSymbol } | undefined {
    const text = fa.file.text;
    const scope = scopeAt(fa, offset);
    if (!scope || inStringOrComment(text, offset, scope.start)) return undefined;
    let depth = 0;
    let commas = 0;
    let inString = false;
    let open = -1;
    for (let i = offset - 1; i >= scope.start; i--) {
      const c = text[i];
      if (c === "'") inString = !inString;
      if (inString) continue;
      if (c === ')' || c === ']') depth++;
      else if (c === '(' || c === '[') {
        if (depth === 0) {
          if (c === '[') return undefined;
          open = i;
          break;
        }
        depth--;
      } else if (c === ',' && depth === 0) commas++;
      else if (c === ';' && depth === 0) return undefined;
    }
    if (open < 0) return undefined;
    const head = /(?:("[^"\r\n]*"|[A-Za-z_]\w*)\s*\.\s*)?("[^"\r\n]*"|[A-Za-z_]\w*)\s*$/.exec(text.slice(Math.max(scope.start, open - 200), open));
    if (!head) return undefined;
    const [, receiver, rawName] = head;
    const name = unquote(rawName).toUpperCase();
    let owner: ObjectSymbol | undefined;
    if (receiver) {
      const v = this.variable(fa, scope, unquote(receiver));
      owner = v ? (v.type.kind === 'record' ? this.table(v.type) : this.object(v.type)) : undefined;
    } else owner = fa.objects[0];
    const proc = owner?.procedures.find((p) => p.name.toUpperCase() === name && (!receiver || !p.local));
    if (!proc) return undefined;
    const parameters = proc.parameters.map(parameterLabel);
    return { label: signatureLabel(proc), parameters, activeParameter: Math.min(commas, Math.max(0, parameters.length - 1)), procedure: proc };
  }
}

export function parameterLabel(p: VariableSymbol): string {
  return `${p.byRef ? 'VAR ' : ''}${p.name} : ${p.typeText}`;
}

export function signatureLabel(p: ProcedureSymbol): string {
  return `${p.local ? 'LOCAL ' : ''}${p.name}(${p.parameters.map(parameterLabel).join('; ')})${p.returnTypeText ? ` : ${p.returnTypeText}` : ''}`;
}

// ---- semantic tokens ----------------------------------------------------------------------------

export const SEMANTIC_TOKEN_TYPES = ['class', 'property', 'variable', 'parameter', 'function', 'method', 'enumMember'] as const;
export const SEMANTIC_TOKEN_MODIFIERS = ['declaration', 'defaultLibrary'] as const;

export interface SemanticToken {
  line: number;
  character: number;
  length: number;
  type: (typeof SEMANTIC_TOKEN_TYPES)[number];
  modifiers: (typeof SEMANTIC_TOKEN_MODIFIERS)[number][];
}

function tokenType(t: SymbolTarget, selfKey: string | undefined): SemanticToken['type'] | undefined {
  switch (t.kind) {
    case 'field':
      return 'property';
    case 'variable':
      return t.scope === 'parameter' ? 'parameter' : 'variable';
    case 'procedure':
      return t.object.key === selfKey ? 'function' : 'method';
    case 'object':
      return 'class';
    case 'builtin':
      return t.receiver ? 'method' : 'function';
  }
}

/** Semantic tokens from bound references, sorted, single-line only (UX-004). */
export function semanticTokens(fa: FileAnalysis): SemanticToken[] {
  const selfKey = fa.objects[0]?.key;
  const out: SemanticToken[] = [];
  for (const r of fa.bind?.references ?? []) {
    if (r.range.start.line !== r.range.end.line || r.end <= r.start) continue;
    const type = tokenType(r.target, selfKey);
    if (!type) continue;
    out.push({ line: r.range.start.line, character: r.range.start.character, length: r.range.end.character - r.range.start.character, type, modifiers: r.target.kind === 'builtin' ? ['defaultLibrary'] : [] });
  }
  out.sort((a, b) => a.line - b.line || a.character - b.character);
  return out.filter((t, i) => i === 0 || t.line !== out[i - 1].line || t.character !== out[i - 1].character);
}

// ---- folding ------------------------------------------------------------------------------------

/** Folding ranges for object sections, rows with triggers, procedures and trigger bodies (UX-008). */
export function foldingRanges(fa: FileAnalysis): { startLine: number; endLine: number }[] {
  const node = fa.parse?.objects[0];
  if (!node) return [];
  const map = fa.file.lineMap;
  const out: { startLine: number; endLine: number }[] = [];
  const add = (start: number, end: number) => {
    const s = map.positionAt(start).line;
    const e = map.positionAt(Math.max(start, end - 1)).line;
    if (e > s) out.push({ startLine: s, endLine: e });
  };
  add(node.start, node.end);
  const visit = (value: unknown, key: string): void => {
    if (!value || typeof value !== 'object' || key === 'body') return;
    if (Array.isArray(value)) return value.forEach((v) => visit(v, key));
    const o = value as Record<string, unknown> & { start?: number; end?: number };
    if (typeof o.start === 'number' && typeof o.end === 'number' && (key === 'sections' || key === 'procedures' || key === 'rows' || key === 'fields')) add(o.start, o.end);
    if (o.trigger && typeof o.valueSpan === 'object') {
      const vs = o.valueSpan as { start: number; end: number };
      add(vs.start, vs.end);
    }
    for (const [k, v] of Object.entries(o)) if (k !== 'trigger' && v && typeof v === 'object') visit(v, k);
  };
  visit(node.sections, 'sections');
  const seen = new Set<string>();
  return out.filter((r) => {
    const k = `${r.startLine}:${r.endLine}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
}
