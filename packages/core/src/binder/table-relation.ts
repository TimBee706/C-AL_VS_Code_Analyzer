/**
 * Parser for TableRelation / CalcFormula-style relation values of C/AL text exports:
 *
 *   Table[.Field] [WHERE (Field=CONST(x),Field=FIELD(Other),Field=FILTER(a..b))]
 *   IF (Field=CONST(x)) Target ELSE IF (...) Target ELSE Target
 *
 * Names are either quoted ("Item Variant") or unquoted. Unquoted table names are identifiers;
 * unquoted field names run up to the next blank (Classic exports write `Code`, `No.`,
 * `Item No.` only inside filters). Filter field names may contain blanks.
 *
 * The parser never throws: anything it does not understand yields `undefined`, which the binder
 * treats as an analysis boundary (no diagnostics).
 */

export interface RelName {
  /** Name with quotes removed and inner whitespace collapsed. */
  name: string;
  /** Offsets relative to the parsed text (end exclusive). */
  start: number;
  end: number;
}

export interface RelFilter {
  field: RelName;
  kind: 'CONST' | 'FILTER' | 'FIELD' | 'UPPERLIMIT' | 'OTHER';
  /** For FIELD(x) and UPPERLIMIT(FIELD(x)): the field of the current record. */
  sourceField?: RelName;
}

export interface RelTarget {
  table: RelName;
  field?: RelName;
  where: RelFilter[];
  /** Conditions of the IF branch (fields of the current record). */
  conditions: RelFilter[];
}

class Cursor {
  i = 0;
  constructor(readonly s: string) {}
  ws(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  }
  eof(): boolean {
    this.ws();
    return this.i >= this.s.length;
  }
  keyword(k: string): boolean {
    this.ws();
    const part = this.s.slice(this.i, this.i + k.length);
    if (part.toUpperCase() !== k) return false;
    const next = this.s[this.i + k.length];
    if (next !== undefined && /[A-Za-z0-9_]/.test(next)) return false;
    this.i += k.length;
    return true;
  }
  peek(): string {
    this.ws();
    return this.s[this.i] ?? '';
  }
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

function quoted(c: Cursor): RelName | undefined {
  if (c.peek() !== '"') return undefined;
  const start = c.i;
  const close = c.s.indexOf('"', start + 1);
  if (close < 0) return undefined;
  c.i = close + 1;
  return { name: collapse(c.s.slice(start + 1, close)), start, end: close + 1 };
}

function tableName(c: Cursor): RelName | undefined {
  const q = quoted(c);
  if (q) return q;
  c.ws();
  const m = /^[A-Za-z0-9_]+/.exec(c.s.slice(c.i));
  if (!m) return undefined;
  const start = c.i;
  c.i += m[0].length;
  return { name: m[0], start, end: c.i };
}

function fieldName(c: Cursor): RelName | undefined {
  const q = quoted(c);
  if (q) return q;
  const start = c.i; // directly after '.', no blank allowed
  const m = /^[^\s"]+/.exec(c.s.slice(c.i));
  if (!m) return undefined;
  c.i += m[0].length;
  return { name: m[0], start, end: c.i };
}

/** Text of a balanced parenthesised group starting at '('. Returns inner offsets. */
function group(c: Cursor): { start: number; end: number } | undefined {
  if (c.peek() !== '(') return undefined;
  const open = c.i;
  let depth = 0;
  let inQuote = false;
  for (let j = open; j < c.s.length; j++) {
    const ch = c.s[j];
    if (ch === '"') inQuote = !inQuote;
    if (inQuote) continue;
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) {
        c.i = j + 1;
        return { start: open + 1, end: j };
      }
    }
  }
  return undefined;
}

/** Splits `a=CONST(x),b=FIELD(y)` at top-level commas. */
function splitTop(s: string, from: number, to: number): { start: number; end: number }[] {
  const parts: { start: number; end: number }[] = [];
  let depth = 0;
  let inQuote = false;
  let partStart = from;
  for (let j = from; j < to; j++) {
    const ch = s[j];
    if (ch === '"') inQuote = !inQuote;
    if (inQuote) continue;
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push({ start: partStart, end: j });
      partStart = j + 1;
    }
  }
  parts.push({ start: partStart, end: to });
  return parts;
}

function trimmed(s: string, start: number, end: number): RelName | undefined {
  while (start < end && /\s/.test(s[start])) start++;
  while (end > start && /\s/.test(s[end - 1])) end--;
  if (start >= end) return undefined;
  let name = s.slice(start, end);
  if (name.startsWith('"') && name.endsWith('"') && name.length >= 2) name = name.slice(1, -1);
  return { name: collapse(name), start, end };
}

/** Parses `Field=KIND(value),...`; undefined when the list is not in the expected shape. */
export function parseFilterList(s: string, from: number, to: number): RelFilter[] | undefined {
  const out: RelFilter[] = [];
  for (const part of splitTop(s, from, to)) {
    if (!s.slice(part.start, part.end).trim()) continue;
    // the field name ends at the first '=' outside quotes
    let eq = -1;
    let inQuote = false;
    for (let j = part.start; j < part.end; j++) {
      if (s[j] === '"') inQuote = !inQuote;
      else if (!inQuote && s[j] === '=') {
        eq = j;
        break;
      }
    }
    if (eq < 0) return undefined;
    const field = trimmed(s, part.start, eq);
    if (!field) return undefined;
    const value = s.slice(eq + 1, part.end).trim();
    const km = /^([A-Za-z]+)\s*\(/.exec(value);
    if (!km) return undefined;
    const kindText = km[1].toUpperCase();
    const kind: RelFilter['kind'] = kindText === 'CONST' || kindText === 'FILTER' || kindText === 'FIELD' || kindText === 'UPPERLIMIT' ? kindText : 'OTHER';
    const filter: RelFilter = { field, kind };
    if (kind === 'FIELD' || kind === 'UPPERLIMIT') {
      const valueStart = s.indexOf(value, eq + 1);
      const inner = /FIELD\s*\(/i.exec(value);
      if (inner) {
        let open = valueStart + inner.index + inner[0].length;
        let close = matchingClose(s, open - 1, part.end);
        // FIELD(FILTER(Totaling)), FIELD(UPPERLIMIT(Date Filter)): function forms around the field (N3)
        for (let m: RegExpExecArray | null; close > 0 && (m = /^\s*(?:FILTER|UPPERLIMIT)\s*\(/iy.exec(s.slice(open, close))); ) {
          const o = open + m[0].length;
          const c = matchingClose(s, o - 1, close + 1);
          if (c < 0) break;
          open = o;
          close = c;
        }
        if (close > 0) filter.sourceField = trimmed(s, open, close);
      }
    }
    out.push(filter);
  }
  return out;
}

function matchingClose(s: string, open: number, limit: number): number {
  let depth = 0;
  let inQuote = false;
  for (let j = open; j < limit; j++) {
    if (s[j] === '"') inQuote = !inQuote;
    if (inQuote) continue;
    if (s[j] === '(') depth++;
    else if (s[j] === ')') {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

function target(c: Cursor, conditions: RelFilter[]): RelTarget | undefined {
  const table = tableName(c);
  if (!table) return undefined;
  let field: RelName | undefined;
  if (c.s[c.i] === '.') {
    c.i++;
    field = fieldName(c);
    if (!field) return undefined;
  }
  let where: RelFilter[] = [];
  const save = c.i;
  if (c.keyword('WHERE')) {
    const g = group(c);
    if (!g) return undefined;
    const filters = parseFilterList(c.s, g.start, g.end);
    if (!filters) return undefined;
    where = filters;
  } else c.i = save;
  return { table, field, where, conditions };
}

/** All targets of a relation value, or undefined when the value is not understood. */
export function parseTableRelation(text: string): RelTarget[] | undefined {
  const c = new Cursor(text);
  const targets: RelTarget[] = [];
  for (;;) {
    if (c.keyword('IF')) {
      const g = group(c);
      if (!g) return undefined;
      const cond = parseFilterList(c.s, g.start, g.end);
      if (!cond) return undefined;
      const t = target(c, cond);
      if (!t) return undefined;
      targets.push(t);
      if (c.keyword('ELSE')) continue;
      break;
    }
    const t = target(c, []);
    if (!t) return undefined;
    targets.push(t);
    break;
  }
  return c.eof() ? targets : undefined;
}
