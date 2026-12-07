/** Offsets are absolute UTF-16 offsets into the decoded source text. End is exclusive. */
export interface Span {
  start: number;
  end: number;
}

export interface Identifier extends Span {
  kind: 'ident';
  /** Name as written, without quotes. */
  name: string;
  quoted: boolean;
}

export type Expression =
  | Identifier
  | LiteralExpr
  | MemberExpr
  | CallExpr
  | IndexExpr
  | ScopeExpr
  | UnaryExpr
  | BinaryExpr
  | RangeExpr
  | SetExpr
  | ParenExpr
  | ErrorExpr;

export interface LiteralExpr extends Span {
  kind: 'literal';
  literalType: 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'time' | 'datetime' | 'biginteger';
  raw: string;
}

export interface MemberExpr extends Span {
  kind: 'member';
  object: Expression;
  member: Identifier;
}

export interface CallExpr extends Span {
  kind: 'call';
  callee: Expression;
  args: Expression[];
}

export interface IndexExpr extends Span {
  kind: 'index';
  object: Expression;
  indices: Expression[];
}

/** `Type::Member` option access or `Codeunit::"Name"`-style scoped references. */
export interface ScopeExpr extends Span {
  kind: 'scope';
  left: Expression;
  member: Identifier;
}

export interface UnaryExpr extends Span {
  kind: 'unary';
  operator: string;
  operand: Expression;
}

export interface BinaryExpr extends Span {
  kind: 'binary';
  operator: string;
  left: Expression;
  right: Expression;
}

export interface RangeExpr extends Span {
  kind: 'range';
  from?: Expression;
  to?: Expression;
}

export interface SetExpr extends Span {
  kind: 'set';
  elements: Expression[];
}

export interface ParenExpr extends Span {
  kind: 'paren';
  expression: Expression;
}

export interface ErrorExpr extends Span {
  kind: 'errorExpr';
}

export type Statement =
  | CompoundStmt
  | AssignStmt
  | ExprStmt
  | IfStmt
  | CaseStmt
  | WhileStmt
  | RepeatStmt
  | ForStmt
  | ForEachStmt
  | WithStmt
  | ExitStmt
  | EmptyStmt
  | ErrorStmt;

export interface CompoundStmt extends Span {
  kind: 'compound';
  statements: Statement[];
}

export interface AssignStmt extends Span {
  kind: 'assign';
  target: Expression;
  operator: string;
  value: Expression;
}

export interface ExprStmt extends Span {
  kind: 'expr';
  expression: Expression;
}

export interface IfStmt extends Span {
  kind: 'if';
  condition: Expression;
  then?: Statement;
  else?: Statement;
}

export interface CaseBranch extends Span {
  values: Expression[];
  body?: Statement;
}

export interface CaseStmt extends Span {
  kind: 'case';
  expression: Expression;
  branches: CaseBranch[];
  else?: Statement[];
}

export interface WhileStmt extends Span {
  kind: 'while';
  condition: Expression;
  body?: Statement;
}

export interface RepeatStmt extends Span {
  kind: 'repeat';
  statements: Statement[];
  condition: Expression;
}

export interface ForStmt extends Span {
  kind: 'for';
  variable: Expression;
  from: Expression;
  direction: 'to' | 'downto';
  to: Expression;
  body?: Statement;
}

/** `FOREACH Element IN Collection DO Statement` (NAV 2016 and later, .NET collections). */
export interface ForEachStmt extends Span {
  kind: 'foreach';
  variable: Expression;
  collection: Expression;
  body?: Statement;
}

export interface WithStmt extends Span {
  kind: 'with';
  record: Expression;
  body?: Statement;
}

export interface ExitStmt extends Span {
  kind: 'exit';
  value?: Expression;
}

export interface EmptyStmt extends Span {
  kind: 'empty';
}

export interface ErrorStmt extends Span {
  kind: 'errorStmt';
}

// ---------------------------------------------------------------------------------------------
// Declarations

export interface TypeRef extends Span {
  /** Upper-cased base type name, e.g. RECORD, CODEUNIT, TEXT, INTEGER, OPTION, DOTNET. */
  name: string;
  /** For object types: referenced object id or name as written. */
  objectRef?: { id?: number; name?: string } & Span;
  length?: number;
  temporary?: boolean;
  /** ARRAY [..] OF dimensions. */
  dimensions?: number[];
  elementType?: TypeRef;
  /** Option members for `'A,B,C'` option variables. */
  optionMembers?: string[];
  /** TextConst value (raw ML string). */
  constValue?: string;
  /** Trailing modifiers such as RUNONCLIENT, WITHEVENTS, INDATASET, SECURITYFILTERING(...). */
  modifiers?: string[];
  /** Raw source text of the type. */
  raw: string;
}

export interface VariableDecl extends Span {
  name: Identifier;
  /** Export-generated unique id after `@`, if present. */
  exportId?: number;
  type: TypeRef;
  byRef: boolean;
}

export interface Attribute extends Span {
  name: string;
  raw: string;
}

export interface ProcedureDecl extends Span {
  kind: 'procedure' | 'event';
  name: Identifier;
  exportId?: number;
  local: boolean;
  attributes: Attribute[];
  parameters: VariableDecl[];
  returnName?: Identifier;
  returnType?: TypeRef;
  variables: VariableDecl[];
  body?: CompoundStmt;
}

export interface TriggerBody extends Span {
  variables: VariableDecl[];
  body?: CompoundStmt;
}

export interface CodeSection extends Span {
  variables: VariableDecl[];
  procedures: ProcedureDecl[];
  /** The final `BEGIN ... END.` documentation trigger. */
  documentation?: Span;
}
