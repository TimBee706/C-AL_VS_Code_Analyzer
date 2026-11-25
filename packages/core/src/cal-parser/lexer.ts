/**
 * C/AL lexer. Operates on a slice [start, end) of the decoded file text and reports absolute
 * offsets, so every token can be mapped back to the original export (LNG-002).
 */

export type TokenKind =
  | 'identifier'
  | 'quotedIdentifier'
  | 'keyword'
  | 'string'
  | 'number'
  | 'dateLiteral'
  | 'timeLiteral'
  | 'dateTimeLiteral'
  | 'operator'
  | 'punctuation'
  | 'eof'
  | 'invalid';

export interface Token {
  kind: TokenKind;
  /** Raw source text of the token. */
  text: string;
  /** Upper-cased value for identifiers/keywords; unquoted value for quoted identifiers; unescaped value for strings. */
  value: string;
  start: number;
  end: number;
}

export interface LexError {
  message: string;
  start: number;
  end: number;
}

export const KEYWORDS = new Set([
  'BEGIN', 'END', 'IF', 'THEN', 'ELSE', 'CASE', 'OF', 'WHILE', 'DO', 'REPEAT', 'UNTIL', 'FOR', 'TO',
  'DOWNTO', 'WITH', 'EXIT', 'VAR', 'PROCEDURE', 'LOCAL', 'AND', 'OR', 'XOR', 'NOT', 'DIV', 'MOD', 'IN',
  'TRUE', 'FALSE', 'ARRAY', 'TEMPORARY', 'EVENT',
]);

const MULTI_CHAR_OPERATORS = [':=', '+=', '-=', '*=', '/=', '::', '..', '<>', '<=', '>='];
const SINGLE_CHAR = new Set(['=', '<', '>', '+', '-', '*', '/', '(', ')', '[', ']', ',', ';', ':', '.', '@']);

function isIdentStart(c: string): boolean {
  return /[A-Za-z_À-ɏ]/.test(c);
}

function isIdentPart(c: string): boolean {
  return /[A-Za-z0-9_À-ɏ]/.test(c);
}

function isDigit(c: string): boolean {
  return c >= '0' && c <= '9';
}

export interface LexResult {
  tokens: Token[];
  errors: LexError[];
}

/** Eagerly tokenises a slice. Prefer {@link TokenStream} when the end of the code is not known. */
export function lex(text: string, start = 0, end = text.length): LexResult {
  const errors: LexError[] = [];
  const tokens = [...tokenize(text, start, end, errors)];
  return { tokens, errors };
}

/**
 * Lazy tokeniser. Trigger code embedded in export properties ends at its matching END, which is
 * only known while parsing; lexing lazily avoids tokenising (and reporting errors for) the outer
 * export text that follows.
 */
export function* tokenize(text: string, start: number, end: number, errors: LexError[]): Generator<Token> {
  let i = start;
  let pending: Token | undefined;
  const push = (kind: TokenKind, s: number, e: number, value?: string) => {
    const raw = text.slice(s, e);
    pending = { kind, text: raw, value: value ?? raw.toUpperCase(), start: s, end: e };
  };

  while (true) {
    if (pending) {
      const t = pending;
      pending = undefined;
      yield t;
    }
    if (i >= end) break;
    const c = text[i];
    // whitespace
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\f') {
      i++;
      continue;
    }
    // line comment
    if (c === '/' && text[i + 1] === '/') {
      while (i < end && text[i] !== '\n' && text[i] !== '\r') i++;
      continue;
    }
    // block comment /* */
    if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close < 0 || close + 2 > end) {
        errors.push({ message: "Unterminated comment '/*'.", start: i, end: Math.min(i + 2, end) });
        i = end;
      } else i = close + 2;
      continue;
    }
    // brace comment { } (Pascal-style, not nested — see ADR-0004 open risk)
    if (c === '{') {
      const close = text.indexOf('}', i + 1);
      if (close < 0 || close >= end) {
        errors.push({ message: "Unterminated comment '{'.", start: i, end: i + 1 });
        i = end;
      } else i = close + 1;
      continue;
    }
    // string literal with '' escape
    if (c === "'") {
      const s = i;
      i++;
      let value = '';
      let closed = false;
      while (i < end) {
        if (text[i] === "'") {
          if (text[i + 1] === "'") {
            value += "'";
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        value += text[i];
        i++;
      }
      if (!closed) errors.push({ message: 'Unterminated string literal.', start: s, end: i });
      push('string', s, i, value);
      continue;
    }
    // quoted identifier
    if (c === '"') {
      const s = i;
      const close = text.indexOf('"', i + 1);
      const lineBreak = text.slice(i + 1, close < 0 ? end : close).search(/[\r\n]/);
      if (close < 0 || close >= end || lineBreak >= 0) {
        const stop = lineBreak >= 0 ? i + 1 + lineBreak : end;
        errors.push({ message: 'Unterminated quoted identifier.', start: s, end: stop });
        push('invalid', s, stop, text.slice(s + 1, stop));
        i = stop;
      } else {
        push('quotedIdentifier', s, close + 1, text.slice(s + 1, close));
        i = close + 1;
      }
      continue;
    }
    // numbers and date/time literals
    if (isDigit(c)) {
      const s = i;
      while (i < end && isDigit(text[i])) i++;
      // decimal part (but not range operator '..')
      if (text[i] === '.' && isDigit(text[i + 1] ?? '')) {
        i++;
        while (i < end && isDigit(text[i])) i++;
      }
      const suffix2 = text.slice(i, i + 2).toUpperCase();
      if (suffix2 === 'DT' && !isIdentPart(text[i + 2] ?? '')) {
        i += 2;
        push('dateTimeLiteral', s, i);
      } else if ((text[i] === 'D' || text[i] === 'd') && !isIdentPart(text[i + 1] ?? '')) {
        i++;
        push('dateLiteral', s, i);
      } else if ((text[i] === 'T' || text[i] === 't') && !isIdentPart(text[i + 1] ?? '')) {
        i++;
        push('timeLiteral', s, i);
      } else if ((text[i] === 'L' || text[i] === 'l') && !isIdentPart(text[i + 1] ?? '')) {
        // BigInteger literal suffix
        i++;
        push('number', s, i);
      } else {
        push('number', s, i);
      }
      continue;
    }
    if (isIdentStart(c)) {
      const s = i;
      while (i < end && isIdentPart(text[i])) i++;
      const upper = text.slice(s, i).toUpperCase();
      push(KEYWORDS.has(upper) ? 'keyword' : 'identifier', s, i, upper);
      continue;
    }
    const two = text.slice(i, i + 2);
    if (MULTI_CHAR_OPERATORS.includes(two)) {
      push('operator', i, i + 2, two);
      i += 2;
      continue;
    }
    if (SINGLE_CHAR.has(c)) {
      const kind: TokenKind = '()[],;:.@'.includes(c) ? 'punctuation' : 'operator';
      push(kind, i, i + 1, c);
      i++;
      continue;
    }
    errors.push({ message: `Unexpected character '${c}'.`, start: i, end: i + 1 });
    push('invalid', i, i + 1, c);
    i++;
  }
  yield { kind: 'eof', text: '', value: '', start: end, end };
}

export class TokenStream {
  private readonly buffer: Token[] = [];
  private readonly iterator: Generator<Token>;
  private done = false;
  readonly errors: LexError[] = [];

  constructor(readonly text: string, start: number, end: number) {
    this.iterator = tokenize(text, start, end, this.errors);
  }

  peek(k = 0): Token {
    while (this.buffer.length <= k) {
      if (this.done) return this.buffer[this.buffer.length - 1];
      const r = this.iterator.next();
      if (r.done) {
        this.done = true;
        continue;
      }
      this.buffer.push(r.value);
      if (r.value.kind === 'eof') this.done = true;
    }
    return this.buffer[k];
  }

  next(): Token {
    const t = this.peek();
    if (t.kind !== 'eof') this.buffer.shift();
    return t;
  }
}
