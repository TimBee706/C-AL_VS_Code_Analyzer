import { Token, TokenStream } from './lexer';
import type {
  Attribute,
  CaseBranch,
  CodeSection,
  CompoundStmt,
  Expression,
  Identifier,
  ProcedureDecl,
  Span,
  Statement,
  TriggerBody,
  TypeRef,
  VariableDecl,
} from './ast';

export interface SyntaxError extends Span {
  message: string;
}

export interface ParseResult<T> {
  node: T;
  /** Absolute offset just after the last consumed token. */
  end: number;
  errors: SyntaxError[];
}

/** Statement-level guard against pathological inputs (security/robustness, §9.2). */
const MAX_DEPTH = 256;

class RecoverableParseError extends Error {}

/**
 * Recursive-descent parser for C/AL code (ADR-0003). Error recovery is local: a broken statement
 * becomes an ErrorStmt and parsing continues at the next statement boundary (LNG-016).
 */
export class CalParser {
  private readonly ts: TokenStream;
  readonly errors: SyntaxError[] = [];
  private lastEnd: number;
  private depth = 0;

  constructor(private readonly text: string, start: number, end: number) {
    this.ts = new TokenStream(text, start, end);
    this.lastEnd = start;
  }

  // ---- token helpers ------------------------------------------------------------------------

  private peek(k = 0): Token {
    return this.ts.peek(k);
  }

  /** Next unconsumed token (for callers that check for trailing input). */
  peekToken(): Token {
    return this.ts.peek(0);
  }

  private next(): Token {
    const t = this.ts.next();
    if (t.kind !== 'eof') this.lastEnd = t.end;
    return t;
  }

  private isKeyword(value: string, k = 0): boolean {
    const t = this.peek(k);
    return t.kind === 'keyword' && t.value === value;
  }

  private isPunct(value: string, k = 0): boolean {
    const t = this.peek(k);
    return (t.kind === 'punctuation' || t.kind === 'operator') && t.value === value;
  }

  /**
   * Set after a syntax error until the next statement starts: the rest of a broken statement only
   * produces follow-up errors that hide the cause (0.3.5, 84 of 133 CAL0010 in a real export).
   */
  private panic = false;

  private error(message: string, start: number, end: number): void {
    if (this.panic) return;
    // avoid duplicate errors at the same position (cascades)
    const last = this.errors[this.errors.length - 1];
    if (last && last.start === start) return;
    this.errors.push({ message, start, end: Math.max(end, start) });
    this.panic = true;
  }

  private expectKeyword(value: string): Token | undefined {
    if (this.isKeyword(value)) return this.next();
    const t = this.peek();
    this.error(`'${value}' expected but found '${t.text || 'end of code'}'.`, t.start, t.end);
    return undefined;
  }

  private expectPunct(value: string): Token | undefined {
    if (this.isPunct(value)) return this.next();
    const t = this.peek();
    this.error(`'${value}' expected but found '${t.text || 'end of code'}'.`, t.start, t.end);
    return undefined;
  }

  get consumedEnd(): number {
    return this.lastEnd;
  }

  /** Lexer errors inside the consumed region. */
  lexErrors(): SyntaxError[] {
    return this.ts.errors.filter((e) => e.start < this.lastEnd);
  }

  allErrors(): SyntaxError[] {
    return [...this.lexErrors(), ...this.errors].sort((a, b) => a.start - b.start);
  }

  // ---- identifiers & declarations -----------------------------------------------------------

  private isIdentifierToken(t: Token): boolean {
    return t.kind === 'identifier' || t.kind === 'quotedIdentifier';
  }

  /**
   * Name after `.` or `::`: keywords are member names there (`DateTimeKind.Local`, `Kind::Local`,
   * DotNet members such as `.Begin` or `.End` are rare but valid), 0.3.5.
   */
  private memberName(): Identifier | undefined {
    const t = this.peek();
    if (t.kind === 'keyword' && /^[A-Za-z]+$/.test(t.text)) {
      this.next();
      return { kind: 'ident', name: t.text, quoted: false, start: t.start, end: t.end };
    }
    return this.identifier();
  }

  private identifier(): Identifier | undefined {
    const t = this.peek();
    if (this.isIdentifierToken(t)) {
      this.next();
      return {
        kind: 'ident',
        name: t.kind === 'quotedIdentifier' ? t.value : t.text,
        quoted: t.kind === 'quotedIdentifier',
        start: t.start,
        end: t.end,
      };
    }
    // Some keywords are legal member names after '.', e.g. Rec.MODIFY is an identifier anyway.
    this.error(`Identifier expected but found '${t.text || 'end of code'}'.`, t.start, t.end);
    return undefined;
  }

  /** `@1000` export id after a name; automation events carry negative DISPIDs (`onreadystatechange@-609`). */
  private exportId(): number | undefined {
    if (!this.isPunct('@')) return undefined;
    if (this.peek(1).kind === 'number') {
      this.next();
      return Number(this.next().text);
    }
    if (this.isPunct('-', 1) && this.peek(2).kind === 'number') {
      this.next();
      this.next();
      return -Number(this.next().text);
    }
    return undefined;
  }

  /** VAR block: declarations until a token that cannot start a declaration. */
  parseVarBlock(): VariableDecl[] {
    const vars: VariableDecl[] = [];
    this.expectKeyword('VAR');
    // An empty VAR section followed by a lone ';' occurs in real exports (P4): skip stray semicolons.
    while (this.isPunct(';')) this.next();
    while (this.isIdentifierToken(this.peek())) {
      const before = this.peek().start;
      this.panic = false;
      vars.push(...this.parseVariableDecl(false, ';'));
      if (!this.expectPunct(';')) this.syncTo([';'], ['BEGIN', 'PROCEDURE', 'LOCAL', 'VAR']);
      // an empty line `;` at the end of a VAR block (0.3.5, real NAV 2016 exports)
      while (this.isPunct(';')) this.next();
      if (this.peek().start === before) break;
    }
    return vars;
  }

  private parseVariableDecl(byRef: boolean, terminator: string): VariableDecl[] {
    const names: { id: Identifier; exportId?: number }[] = [];
    do {
      const id = this.identifier();
      if (!id) {
        this.syncTo([terminator, ')'], []);
        return [];
      }
      names.push({ id, exportId: this.exportId() });
    } while (this.isPunct(',') && this.next());
    this.expectPunct(':');
    const type = this.parseType(terminator);
    return names.map((n) => ({
      name: n.id,
      exportId: n.exportId,
      type,
      byRef,
      start: n.id.start,
      end: type.end,
    }));
  }

  private parseType(terminator: string): TypeRef {
    const start = this.peek().start;
    const ref: TypeRef = { name: '', raw: '', start, end: start };
    const finish = (): TypeRef => {
      ref.end = this.lastEnd;
      ref.raw = this.text.slice(start, ref.end);
      return ref;
    };
    if (this.isKeyword('ARRAY')) {
      this.next();
      this.expectPunct('[');
      const dims: number[] = [];
      while (this.peek().kind === 'number') {
        dims.push(Number(this.next().text));
        if (!this.isPunct(',')) break;
        this.next();
      }
      this.expectPunct(']');
      this.expectKeyword('OF');
      const element = this.parseType(terminator);
      ref.name = 'ARRAY';
      ref.dimensions = dims;
      ref.elementType = element;
      return finish();
    }
    if (this.isKeyword('TEMPORARY')) {
      this.next();
      ref.temporary = true;
    }
    const t = this.peek();
    if (t.kind === 'string') {
      // Option variable declared as 'A,B,C'
      this.next();
      ref.name = 'OPTION';
      ref.optionMembers = t.value.split(',');
      return finish();
    }
    if (!this.isIdentifierToken(t)) {
      this.error(`Type expected but found '${t.text || 'end of code'}'.`, t.start, t.end);
      ref.name = 'UNKNOWN';
      return finish();
    }
    this.next();
    ref.name = t.value.toUpperCase();
    const objectTypes = ['RECORD', 'CODEUNIT', 'PAGE', 'REPORT', 'XMLPORT', 'QUERY', 'FORM', 'DATAPORT', 'TESTPAGE', 'TESTREQUESTPAGE'];
    if (objectTypes.includes(ref.name)) {
      const o = this.peek();
      if (o.kind === 'number') {
        this.next();
        ref.objectRef = { id: Number(o.text), start: o.start, end: o.end };
      } else if (this.isIdentifierToken(o)) {
        this.next();
        ref.objectRef = { name: o.kind === 'quotedIdentifier' ? o.value : o.text, start: o.start, end: o.end };
      }
    } else if (ref.name === 'TEXTCONST') {
      const s = this.peek();
      if (s.kind === 'string') {
        this.next();
        ref.constValue = s.value;
      }
    } else if (this.isPunct('[')) {
      this.next();
      const len = this.peek();
      if (len.kind === 'number') {
        this.next();
        ref.length = Number(len.text);
      }
      this.expectPunct(']');
    }
    // DotNet/Automation carry a quoted assembly name; trailing modifiers until terminator.
    const modifiers: string[] = [];
    while (!this.isPunct(terminator) && !this.isPunct(')') && this.peek().kind !== 'eof' && !this.isKeyword('BEGIN') && !this.isKeyword('VAR')) {
      const m = this.next();
      if (m.kind === 'quotedIdentifier' && (ref.name === 'DOTNET' || ref.name === 'AUTOMATION' || ref.name === 'OCX')) {
        ref.objectRef = { name: m.value, start: m.start, end: m.end };
        continue;
      }
      if (this.isPunct('(')) {
        // e.g. SECURITYFILTERING(Filtered)
        let raw = m.text;
        let depth = 0;
        do {
          const p = this.next();
          raw += p.text;
          if (p.value === '(') depth++;
          if (p.value === ')') depth--;
        } while (depth > 0 && this.peek().kind !== 'eof');
        modifiers.push(raw.toUpperCase());
        continue;
      }
      modifiers.push(m.value);
    }
    if (modifiers.length) ref.modifiers = modifiers;
    return finish();
  }

  private parseAttributes(): Attribute[] {
    const attrs: Attribute[] = [];
    while (this.isPunct('[')) {
      const open = this.next();
      const nameTok = this.peek();
      let depth = 1;
      while (depth > 0 && this.peek().kind !== 'eof') {
        const t = this.next();
        if (t.value === '[') depth++;
        else if (t.value === ']') depth--;
      }
      attrs.push({
        name: this.isIdentifierToken(nameTok) ? nameTok.text : '',
        raw: this.text.slice(open.start, this.lastEnd),
        start: open.start,
        end: this.lastEnd,
      });
    }
    return attrs;
  }

  private parseProcedure(attributes: Attribute[], start: number): ProcedureDecl {
    let local = false;
    if (this.isKeyword('LOCAL')) {
      this.next();
      local = true;
    }
    const kindTok = this.next(); // PROCEDURE or EVENT
    const kind = kindTok.value === 'EVENT' ? 'event' : 'procedure';
    let name = this.identifier() ?? { kind: 'ident', name: '', quoted: false, start: kindTok.end, end: kindTok.end };
    let exportId = this.exportId();
    if (kind === 'event') {
      // EVENT Var@1::OnSomething@12(...)
      while (this.isPunct('::')) {
        this.next();
        const part = this.identifier();
        if (part) name = { ...part, name: `${name.name}::${part.name}`, start: name.start };
        exportId = this.exportId() ?? exportId;
      }
    }
    const parameters: VariableDecl[] = [];
    if (this.expectPunct('(')) {
      while (!this.isPunct(')') && this.peek().kind !== 'eof') {
        let byRef = false;
        if (this.isKeyword('VAR')) {
          this.next();
          byRef = true;
        }
        const before = this.peek().start;
        parameters.push(...this.parseVariableDecl(byRef, ';'));
        if (this.isPunct(';')) this.next();
        else if (!this.isPunct(')')) {
          const t = this.peek();
          this.error(`';' or ')' expected but found '${t.text}'.`, t.start, t.end);
          this.syncTo([')'], ['BEGIN', 'VAR']);
        }
        if (this.peek().start === before) break;
      }
      this.expectPunct(')');
    }
    let returnName: Identifier | undefined;
    let returnType: TypeRef | undefined;
    if (this.isIdentifierToken(this.peek())) {
      returnName = this.identifier();
      this.exportId();
    } else {
      // unnamed return value with an export id: `PROCEDURE X@1(...) @1000 : Text[30];`
      this.exportId();
    }
    if (this.isPunct(':')) {
      this.next();
      returnType = this.parseType(';');
    }
    this.expectPunct(';');
    const variables = this.isKeyword('VAR') ? this.parseVarBlock() : [];
    this.panic = false;
    let body: CompoundStmt | undefined;
    if (this.isKeyword('BEGIN')) {
      body = this.parseCompound();
      this.expectPunct(';');
    } else {
      const t = this.peek();
      this.error(`'BEGIN' expected but found '${t.text || 'end of code'}'.`, t.start, t.end);
    }
    return {
      kind,
      name,
      exportId,
      local,
      attributes,
      parameters,
      returnName,
      returnType,
      variables,
      body,
      start,
      end: this.lastEnd,
    };
  }

  /** CODE section body: globals, procedures and the `BEGIN END.` documentation trigger. */
  parseCodeSection(): CodeSection {
    const start = this.peek().start;
    const section: CodeSection = { variables: [], procedures: [], start, end: start };
    while (this.peek().kind !== 'eof') {
      const t = this.peek();
      this.panic = false;
      if (this.isPunct(';')) {
        // stray empty line `;` after a VAR block (0.3.5)
        this.next();
        continue;
      }
      if (this.isKeyword('VAR')) {
        section.variables.push(...this.parseVarBlock());
        continue;
      }
      if (this.isPunct('[') || this.isKeyword('PROCEDURE') || this.isKeyword('LOCAL') || this.isKeyword('EVENT')) {
        const attrs = this.parseAttributes();
        if (this.isKeyword('PROCEDURE') || this.isKeyword('LOCAL') || this.isKeyword('EVENT')) {
          section.procedures.push(this.parseProcedure(attrs, attrs[0]?.start ?? this.peek().start));
        } else {
          const u = this.peek();
          this.error(`'PROCEDURE' expected after attribute but found '${u.text}'.`, u.start, u.end);
        }
        continue;
      }
      if (this.isKeyword('BEGIN')) {
        // documentation trigger: BEGIN ... END.  Its content is normally only comments.
        const docStart = this.next().start;
        let depth = 1;
        while (this.peek().kind !== 'eof') {
          const u = this.next();
          if (u.kind === 'keyword' && (u.value === 'BEGIN' || u.value === 'CASE')) depth++;
          else if (u.kind === 'keyword' && u.value === 'END') {
            depth--;
            if (depth === 0) break;
          }
        }
        this.expectPunct('.');
        section.documentation = { start: docStart, end: this.lastEnd };
        break;
      }
      this.error(`Unexpected '${t.text}' in CODE section.`, t.start, t.end);
      this.next();
      this.syncTo([';'], ['PROCEDURE', 'LOCAL', 'VAR', 'BEGIN']);
      if (this.isPunct(';')) this.next();
    }
    section.end = this.lastEnd;
    return section;
  }

  /** Trigger property body: optional VAR block and a compound statement. */
  parseTrigger(): TriggerBody {
    const start = this.peek().start;
    const variables = this.isKeyword('VAR') ? this.parseVarBlock() : [];
    this.panic = false;
    let body: CompoundStmt | undefined;
    if (this.isKeyword('BEGIN')) body = this.parseCompound();
    else {
      const t = this.peek();
      this.error(`'BEGIN' expected but found '${t.text || 'end of code'}'.`, t.start, t.end);
    }
    return { variables, body, start, end: this.lastEnd };
  }

  // ---- statements ---------------------------------------------------------------------------

  /** Skip to one of the stop punctuations (not consumed) or keywords (not consumed). */
  private syncTo(puncts: string[], keywords: string[]): void {
    let depth = 0;
    while (this.peek().kind !== 'eof') {
      const t = this.peek();
      if (t.kind === 'keyword' && (t.value === 'BEGIN' || t.value === 'CASE')) depth++;
      if (t.kind === 'keyword' && t.value === 'END') {
        if (depth === 0) return;
        depth--;
      }
      if (depth === 0) {
        if ((t.kind === 'punctuation' || t.kind === 'operator') && puncts.includes(t.value)) return;
        if (t.kind === 'keyword' && keywords.includes(t.value)) return;
      }
      this.next();
    }
  }

  parseCompound(): CompoundStmt {
    const begin = this.expectKeyword('BEGIN');
    const start = begin?.start ?? this.peek().start;
    const statements = this.parseStatementList(['END']);
    if (this.isKeyword('END')) this.next();
    else if (this.atDeclarationStart()) {
      // A missing END before the next procedure (or a doubled BEGIN): report it once for all open
      // blocks instead of one cascade message per block and per following line.
      const t = this.peek();
      if (this.unclosedAt !== t.start) this.error(`'END' expected before '${t.text}'; a BEGIN is not closed.`, t.start, t.end);
      this.unclosedAt = t.start;
    } else this.expectKeyword('END');
    return { kind: 'compound', statements, start, end: this.lastEnd };
  }

  /** Start of the next declaration (PROCEDURE, LOCAL PROCEDURE, VAR, EVENT): never inside a statement. */
  private atDeclarationStart(): boolean {
    return (
      this.isKeyword('PROCEDURE') ||
      (this.isKeyword('LOCAL') && this.isKeyword('PROCEDURE', 1)) ||
      (this.isKeyword('EVENT') && this.isIdentifierToken(this.peek(1))) ||
      this.isKeyword('VAR')
    );
  }

  /** Position at which a missing END was already reported. */
  private unclosedAt = -1;

  private parseStatementList(terminators: string[]): Statement[] {
    const statements: Statement[] = [];
    while (true) {
      const t = this.peek();
      if (t.kind === 'eof') break;
      if (t.kind === 'keyword' && terminators.includes(t.value)) break;
      if (this.atDeclarationStart()) break;
      const before = t.start;
      this.panic = false;
      statements.push(this.parseStatement());
      if (this.isPunct(';')) {
        this.next();
        continue;
      }
      const u = this.peek();
      if (u.kind === 'keyword' && terminators.includes(u.value)) break;
      if (u.kind === 'eof' || this.atDeclarationStart()) break;
      this.error(`';' expected but found '${u.text}'.`, u.start, u.end);
      if (u.start === before) this.next();
      this.syncTo([';'], terminators);
      if (this.isPunct(';')) this.next();
    }
    this.panic = false;
    return statements;
  }

  parseStatement(): Statement {
    if (++this.depth > MAX_DEPTH) {
      this.depth--;
      const t = this.peek();
      this.error('Nesting too deep; analysis limit reached.', t.start, t.end);
      this.syncTo([';'], ['END']);
      return { kind: 'errorStmt', start: t.start, end: this.lastEnd };
    }
    try {
      return this.parseStatementInner();
    } finally {
      this.depth--;
    }
  }

  private optionalStatement(stops: string[]): Statement | undefined {
    const t = this.peek();
    if (t.kind === 'eof') return undefined;
    if (this.isPunct(';')) return undefined;
    if (t.kind === 'keyword' && stops.includes(t.value)) return undefined;
    return this.parseStatement();
  }

  private parseStatementInner(): Statement {
    const t = this.peek();
    const start = t.start;
    if (t.kind === 'keyword') {
      switch (t.value) {
        case 'BEGIN':
          return this.parseCompound();
        case 'IF': {
          this.next();
          const condition = this.parseExpression();
          this.expectKeyword('THEN');
          const thenStmt = this.optionalStatement(['ELSE', 'END', 'UNTIL']);
          let elseStmt: Statement | undefined;
          if (this.isKeyword('ELSE')) {
            this.next();
            elseStmt = this.optionalStatement(['END', 'UNTIL', 'ELSE']);
          }
          return { kind: 'if', condition, then: thenStmt, else: elseStmt, start, end: this.lastEnd };
        }
        case 'WHILE': {
          this.next();
          const condition = this.parseExpression();
          this.expectKeyword('DO');
          const body = this.optionalStatement(['END', 'ELSE', 'UNTIL']);
          return { kind: 'while', condition, body, start, end: this.lastEnd };
        }
        case 'REPEAT': {
          this.next();
          const statements = this.parseStatementList(['UNTIL', 'END']);
          this.expectKeyword('UNTIL');
          const condition = this.parseExpression();
          return { kind: 'repeat', statements, condition, start, end: this.lastEnd };
        }
        case 'FOR': {
          this.next();
          const variable = this.parsePostfix();
          if (!this.isPunct(':=')) this.expectPunct(':=');
          else this.next();
          const from = this.parseExpression();
          let direction: 'to' | 'downto' = 'to';
          if (this.isKeyword('DOWNTO')) {
            this.next();
            direction = 'downto';
          } else this.expectKeyword('TO');
          const to = this.parseExpression();
          this.expectKeyword('DO');
          const body = this.optionalStatement(['END', 'ELSE', 'UNTIL']);
          return { kind: 'for', variable, from, direction, to, body, start, end: this.lastEnd };
        }
        case 'WITH': {
          this.next();
          const record = this.parseExpression();
          this.expectKeyword('DO');
          const body = this.optionalStatement(['END', 'ELSE', 'UNTIL']);
          return { kind: 'with', record, body, start, end: this.lastEnd };
        }
        case 'CASE':
          return this.parseCase();
        case 'EXIT': {
          this.next();
          let value: Expression | undefined;
          if (this.isPunct('(')) {
            this.next();
            if (!this.isPunct(')')) value = this.parseExpression();
            this.expectPunct(')');
          }
          return { kind: 'exit', value, start, end: this.lastEnd };
        }
        case 'END':
        case 'UNTIL':
        case 'ELSE':
          return { kind: 'empty', start, end: start };
        default:
          break;
      }
    }
    // FOREACH Element IN Collection DO ... (NAV 2016+). FOREACH is no reserved word in older
    // versions, so it is a statement only in this exact shape.
    if (t.kind === 'identifier' && t.value === 'FOREACH' && this.isIdentifierToken(this.peek(1)) && this.isKeyword('IN', 2)) {
      this.next();
      const variable = this.parsePostfix();
      this.expectKeyword('IN');
      const collection = this.parseExpression();
      this.expectKeyword('DO');
      const body = this.optionalStatement(['END', 'ELSE', 'UNTIL']);
      return { kind: 'foreach', variable, collection, body, start, end: this.lastEnd };
    }
    if (t.kind === 'identifier' && t.value === 'ASSERTERROR') {
      // test codeunits: ASSERTERROR <statement>
      this.next();
      return this.parseStatement();
    }
    if (this.isPunct(';')) return { kind: 'empty', start, end: start };
    if (t.kind === 'eof') return { kind: 'empty', start, end: start };

    const expr = this.parseExpression();
    if (expr.kind === 'errorExpr') {
      this.syncTo([';'], ['END', 'ELSE', 'UNTIL']);
      return { kind: 'errorStmt', start, end: Math.max(this.lastEnd, start) };
    }
    const op = this.peek();
    if (op.kind === 'operator' && [':=', '+=', '-=', '*=', '/='].includes(op.value)) {
      this.next();
      const value = this.parseExpression();
      return { kind: 'assign', target: expr, operator: op.value, value, start, end: this.lastEnd };
    }
    return { kind: 'expr', expression: expr, start, end: this.lastEnd };
  }

  private parseCase(): Statement {
    const start = this.next().start; // CASE
    const expression = this.parseExpression();
    this.expectKeyword('OF');
    const branches: CaseBranch[] = [];
    let elseStmts: Statement[] | undefined;
    while (this.peek().kind !== 'eof' && !this.isKeyword('END')) {
      if (this.isKeyword('ELSE')) {
        this.next();
        elseStmts = this.parseStatementList(['END']);
        break;
      }
      const bStart = this.peek().start;
      this.panic = false;
      const values: Expression[] = [];
      do {
        values.push(this.parseCaseValue());
      } while (this.isPunct(',') && this.next());
      if (!this.expectPunct(':')) {
        this.syncTo([';'], ['END', 'ELSE']);
        if (this.isPunct(';')) this.next();
        continue;
      }
      const body = this.optionalStatement(['END', 'ELSE']);
      branches.push({ values, body, start: bStart, end: this.lastEnd });
      if (this.isPunct(';')) this.next();
      else if (!this.isKeyword('END') && !this.isKeyword('ELSE')) {
        const u = this.peek();
        this.error(`';' expected but found '${u.text}'.`, u.start, u.end);
        this.syncTo([';'], ['END', 'ELSE']);
        if (this.isPunct(';')) this.next();
      }
    }
    this.expectKeyword('END');
    return { kind: 'case', expression, branches, else: elseStmts, start, end: this.lastEnd };
  }

  private parseCaseValue(): Expression {
    const start = this.peek().start;
    const from = this.parseExpression();
    if (this.isPunct('..')) {
      this.next();
      const to = this.parseExpression();
      return { kind: 'range', from, to, start, end: this.lastEnd };
    }
    return from;
  }

  // ---- expressions --------------------------------------------------------------------------

  parseExpression(): Expression {
    if (++this.depth > MAX_DEPTH) {
      this.depth--;
      this.tooDeep();
    }
    try {
      return this.parseRelational();
    } catch (e) {
      if (e instanceof RecoverableParseError) return { kind: 'errorExpr', start: this.peek().start, end: this.peek().start };
      throw e;
    } finally {
      this.depth--;
    }
  }

  /**
   * Analysis limit for nesting and chain length (MAX_DEPTH): reports once, skips the rest of the
   * statement and unwinds to the enclosing expression. Without the skip each remaining '(' would
   * start another call postfix and build an unbounded chain (S10 fuzzing).
   */
  private tooDeep(): never {
    const t = this.peek();
    this.error('Expression nesting too deep; analysis limit reached.', t.start, t.end);
    this.syncTo([';'], ['END']);
    throw new RecoverableParseError();
  }

  private parseRelational(): Expression {
    let left = this.parseAdditive();
    while (true) {
      const t = this.peek();
      const isRel = (t.kind === 'operator' && ['=', '<>', '<', '>', '<=', '>='].includes(t.value)) || (t.kind === 'keyword' && t.value === 'IN');
      if (!isRel) return left;
      this.next();
      const right = t.value === 'IN' ? this.parseSetOrPrimary() : this.parseAdditive();
      left = { kind: 'binary', operator: t.value, left, right, start: left.start, end: this.lastEnd };
    }
  }

  private parseAdditive(): Expression {
    let left = this.parseMultiplicative();
    while (true) {
      const t = this.peek();
      const isAdd = (t.kind === 'operator' && (t.value === '+' || t.value === '-')) || (t.kind === 'keyword' && (t.value === 'OR' || t.value === 'XOR'));
      if (!isAdd) return left;
      this.next();
      const right = this.parseMultiplicative();
      left = { kind: 'binary', operator: t.value, left, right, start: left.start, end: this.lastEnd };
    }
  }

  private parseMultiplicative(): Expression {
    let left = this.parseUnary();
    while (true) {
      const t = this.peek();
      const isMul = (t.kind === 'operator' && (t.value === '*' || t.value === '/')) || (t.kind === 'keyword' && ['DIV', 'MOD', 'AND'].includes(t.value));
      if (!isMul) return left;
      this.next();
      const right = this.parseUnary();
      left = { kind: 'binary', operator: t.value, left, right, start: left.start, end: this.lastEnd };
    }
  }

  private parseUnary(): Expression {
    const t = this.peek();
    if ((t.kind === 'keyword' && t.value === 'NOT') || (t.kind === 'operator' && (t.value === '-' || t.value === '+'))) {
      this.next();
      // unary chains count toward the nesting limit like parentheses
      if (++this.depth > MAX_DEPTH) {
        this.depth--;
        this.tooDeep();
      }
      try {
        const operand = this.parseUnary();
        return { kind: 'unary', operator: t.value, operand, start: t.start, end: this.lastEnd };
      } finally {
        this.depth--;
      }
    }
    return this.parsePostfix();
  }

  /** A set element: a relational expression without a nested `IN`. */
  private parseSetElement(): Expression {
    let left = this.parseAdditive();
    while (true) {
      const t = this.peek();
      if (!(t.kind === 'operator' && ['=', '<>', '<', '>', '<=', '>='].includes(t.value))) return left;
      this.next();
      const right = this.parseAdditive();
      left = { kind: 'binary', operator: t.value, left, right, start: left.start, end: this.lastEnd };
    }
  }

  private parseSetOrPrimary(): Expression {
    if (this.isPunct('[')) {
      const start = this.next().start;
      const elements: Expression[] = [];
      while (!this.isPunct(']') && this.peek().kind !== 'eof') {
        const eStart = this.peek().start;
        let from: Expression | undefined;
        // elements may be any expression, also comparisons: `TRUE IN [a = 1, b = 2]` (0.3.5)
        if (!this.isPunct('..')) from = this.parseSetElement();
        if (this.isPunct('..')) {
          this.next();
          const to = this.isPunct(',') || this.isPunct(']') ? undefined : this.parseSetElement();
          elements.push({ kind: 'range', from, to, start: eStart, end: this.lastEnd });
        } else if (from) elements.push(from);
        if (!this.isPunct(',')) break;
        this.next();
      }
      this.expectPunct(']');
      return { kind: 'set', elements, start, end: this.lastEnd };
    }
    return this.parseAdditive();
  }

  private parsePostfix(): Expression {
    let expr = this.parsePrimary();
    for (let links = 0; ; links++) {
      // `a.b.c...`, `f()()...`, `a[1][1]...` build left-deep trees; bound them like nesting
      if (links > MAX_DEPTH) this.tooDeep();
      if (this.isPunct('.')) {
        this.next();
        const t = this.peek();
        const member = this.memberName();
        if (!member) return { kind: 'errorExpr', start: expr.start, end: t.end };
        expr = { kind: 'member', object: expr, member, start: expr.start, end: member.end };
      } else if (this.isPunct('::')) {
        this.next();
        const member = this.memberName();
        if (!member) return { kind: 'errorExpr', start: expr.start, end: this.lastEnd };
        expr = { kind: 'scope', left: expr, member, start: expr.start, end: member.end };
      } else if (this.isPunct('(')) {
        this.next();
        const args: Expression[] = [];
        while (!this.isPunct(')') && this.peek().kind !== 'eof') {
          args.push(this.parseExpression());
          if (!this.isPunct(',')) break;
          this.next();
        }
        this.expectPunct(')');
        expr = { kind: 'call', callee: expr, args, start: expr.start, end: this.lastEnd };
      } else if (this.isPunct('[')) {
        this.next();
        const indices: Expression[] = [];
        while (!this.isPunct(']') && this.peek().kind !== 'eof') {
          indices.push(this.parseExpression());
          if (!this.isPunct(',')) break;
          this.next();
        }
        this.expectPunct(']');
        expr = { kind: 'index', object: expr, indices, start: expr.start, end: this.lastEnd };
      } else return expr;
    }
  }

  private parsePrimary(): Expression {
    const t = this.peek();
    switch (t.kind) {
      case 'identifier':
      case 'quotedIdentifier':
        return this.identifier()!;
      case 'string':
        this.next();
        return { kind: 'literal', literalType: 'string', raw: t.text, start: t.start, end: t.end };
      case 'number': {
        this.next();
        const literalType = /[lL]$/.test(t.text) ? 'biginteger' : t.text.includes('.') ? 'decimal' : 'integer';
        return { kind: 'literal', literalType, raw: t.text, start: t.start, end: t.end };
      }
      case 'dateLiteral':
        this.next();
        return { kind: 'literal', literalType: 'date', raw: t.text, start: t.start, end: t.end };
      case 'timeLiteral':
        this.next();
        return { kind: 'literal', literalType: 'time', raw: t.text, start: t.start, end: t.end };
      case 'dateTimeLiteral':
        this.next();
        return { kind: 'literal', literalType: 'datetime', raw: t.text, start: t.start, end: t.end };
      case 'keyword':
        if (t.value === 'TRUE' || t.value === 'FALSE') {
          this.next();
          return { kind: 'literal', literalType: 'boolean', raw: t.text, start: t.start, end: t.end };
        }
        break;
      case 'punctuation':
        if (t.value === '(') {
          this.next();
          const expression = this.parseExpression();
          this.expectPunct(')');
          return { kind: 'paren', expression, start: t.start, end: this.lastEnd };
        }
        if (t.value === '[') return this.parseSetOrPrimary();
        break;
      default:
        break;
    }
    this.error(`Expression expected but found '${t.text || 'end of code'}'.`, t.start, t.end);
    return { kind: 'errorExpr', start: t.start, end: t.end };
  }
}

export function parseTrigger(text: string, start: number, end: number): ParseResult<TriggerBody> {
  const p = new CalParser(text, start, end);
  const node = p.parseTrigger();
  return { node, end: p.consumedEnd, errors: p.allErrors() };
}

export function parseCodeSection(text: string, start: number, end: number): ParseResult<CodeSection> {
  const p = new CalParser(text, start, end);
  const node = p.parseCodeSection();
  return { node, end: p.consumedEnd, errors: p.allErrors() };
}

/**
 * Parse a property value such as `SourceExpr="No."` as one C/AL expression (S04, LNG-011).
 * Returns errors when anything other than a single expression is found, so the caller can treat the
 * value as an analysis boundary instead of reporting misleading syntax errors.
 */
export function parseStandaloneExpression(text: string, start: number, end: number): ParseResult<Expression> {
  const p = new CalParser(text, start, end);
  const node = p.parseExpression();
  const rest = p.peekToken();
  const errors = p.allErrors();
  if (rest.kind !== 'eof') errors.push({ message: `Unexpected '${rest.text}' after expression.`, start: rest.start, end: rest.end });
  return { node, end: p.consumedEnd, errors };
}
