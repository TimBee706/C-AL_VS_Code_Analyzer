import type { CodeSection, CompoundStmt, Expression, IfStmt, Span, Statement, TriggerBody, VariableDecl } from '../cal-parser/ast';
import type { ObjectNode } from '../export-parser/model';
import { GLOBAL_FUNCTIONS, RECORD_METHODS } from '../platform-model/builtins';

/** A finding of an optional cop, before the effective rule action is applied. */
export interface CopFinding {
  id: string;
  message: string;
  start: number;
  end: number;
}

interface CodeUnit {
  /** Local declarations of this procedure/trigger. */
  variables: VariableDecl[];
  body?: CompoundStmt;
}

/** All procedures and triggers of an object, plus the global declarations. */
function collect(node: ObjectNode): { globals: VariableDecl[]; units: CodeUnit[]; procedureNames: Set<string> } {
  const globals: VariableDecl[] = [];
  const units: CodeUnit[] = [];
  const procedureNames = new Set<string>();
  const visit = (value: unknown, key: string): void => {
    if (!value || typeof value !== 'object' || key === 'body') return;
    if (Array.isArray(value)) {
      value.forEach((v) => visit(v, ''));
      return;
    }
    if (key === 'code') {
      const code = value as CodeSection;
      globals.push(...code.variables);
      for (const p of code.procedures) {
        procedureNames.add(p.name.name.toUpperCase());
        units.push({ variables: p.variables, body: p.body });
      }
      return;
    }
    if (key === 'trigger') {
      const t = value as TriggerBody;
      units.push({ variables: t.variables, body: t.body });
      return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) visit(v, k);
  };
  visit(node.sections, '');
  return { globals, units, procedureNames };
}

/**
 * Modification markers such as `"+++ ISV +++"` or `"--- XYZ ---"`: variables declared only to mark
 * a customisation in the variable list, never used on purpose (0.3.5).
 */
export function isMarker(name: string): boolean {
  return /^\s*([^\p{L}\p{N}\s])\1\1.*\1\1\1\s*$/u.test(name);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Number of mentions of `name` (bare word or quoted, case-insensitive) in `text`. */
function mentions(text: string, name: string): number {
  const n = escape(name);
  const re = new RegExp(`"${n}"|(?<![\\p{L}\\p{N}_"])${n}(?![\\p{L}\\p{N}_"])`, 'giu');
  return text.match(re)?.length ?? 0;
}

/**
 * Pre-order walk over AST objects with an explicit stack: generated code with very deep or long
 * operator chains must not overflow the call stack (S10 fuzzing). `visit` returns false to skip
 * the children of a node, or 'stop' to end the walk.
 */
function walkNodes(root: unknown, visit: (node: { kind?: string; name?: string }) => boolean | 'stop'): void {
  const stack: unknown[] = [root];
  while (stack.length) {
    const x = stack.pop();
    if (!x || typeof x !== 'object') continue;
    if (Array.isArray(x)) {
      for (let i = x.length - 1; i >= 0; i--) stack.push(x[i]);
      continue;
    }
    const r = visit(x as { kind?: string; name?: string });
    if (r === 'stop') return;
    if (r === false) continue;
    const values = Object.values(x);
    for (let i = values.length - 1; i >= 0; i--) if (values[i] && typeof values[i] === 'object') stack.push(values[i]);
  }
}

/** True when the expression only reads variables/literals: no calls, members or procedure names. */
function sideEffectFree(e: Expression, procedureNames: Set<string>): boolean {
  let ok = true;
  walkNodes(e, (node) => {
    if (node.kind === 'call' || node.kind === 'member' || node.kind === 'scope' || node.kind === 'index') {
      ok = false;
      return 'stop';
    }
    if (node.kind === 'ident' && typeof node.name === 'string') {
      const n = node.name.toUpperCase();
      // unqualified record methods (IF FINDFIRST THEN;, IF INSERT THEN;) read or change the record (0.3.5)
      if (procedureNames.has(n) || GLOBAL_FUNCTIONS.has(n) || RECORD_METHODS.has(n)) {
        ok = false;
        return 'stop';
      }
      return false;
    }
    return true;
  });
  return ok;
}

const isEmpty = (s: Statement | undefined): boolean => !s || s.kind === 'empty' || (s.kind === 'compound' && s.statements.length === 0);

function forEachIf(stmt: Statement | undefined, f: (s: IfStmt) => void): void {
  if (!stmt || typeof stmt !== 'object') return;
  walkNodes(stmt, (node) => {
    if (node.kind === 'if') f(node as IfStmt);
    return true;
  });
}

/**
 * Optional cops of the released catalogue (ANA-012): CC0001, CC0002, QC0001. They work on the
 * parsed object only and never change source text.
 */
export function runCops(text: string, node: ObjectNode, enabled: ReadonlySet<string>): CopFinding[] {
  if (enabled.size === 0) return [];
  const out: CopFinding[] = [];
  const { globals, units, procedureNames } = collect(node);
  const slice = (s: Span) => text.slice(s.start, s.end);

  if (enabled.has('CC0001')) {
    for (const u of units) {
      const bodyText = u.body ? slice(u.body) : '';
      for (const v of u.variables) {
        if (isMarker(v.name.name)) continue;
        if (mentions(bodyText, v.name.name) === 0) {
          out.push({ id: 'CC0001', message: `Local variable '${v.name.name}' is never used.`, start: v.name.start, end: v.name.end });
        }
      }
    }
  }

  if (enabled.has('QC0001')) {
    const objectText = slice(node);
    for (const v of globals) {
      if (isMarker(v.name.name)) continue;
      // the declaration itself is one mention
      if (mentions(objectText, v.name.name) <= 1) {
        out.push({ id: 'QC0001', message: `Global variable '${v.name.name}' is not used anywhere in this object.`, start: v.name.start, end: v.name.end });
      }
    }
  }

  if (enabled.has('CC0002')) {
    for (const u of units) {
      forEachIf(u.body, (s) => {
        if (!sideEffectFree(s.condition, procedureNames)) return;
        if (isEmpty(s.then) && isEmpty(s.else)) {
          out.push({ id: 'CC0002', message: 'IF statement without effect: the THEN branch is empty and the condition has no side effects.', start: s.start, end: s.condition.end });
        }
      });
    }
  }
  return out;
}
