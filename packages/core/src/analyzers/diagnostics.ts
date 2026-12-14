import type { Range } from '../source-model/line-map';
import type { Location } from '../symbols/model';

/** Diagnostic contract (§7.3). Positions are zero-based UTF-16, end exclusive (CLI-008). */
export interface CalDiagnostic {
  id: string;
  category: 'core' | 'style' | 'quality' | 'compatibility' | 'ui' | 'coverage';
  severity: 'error' | 'warning' | 'info' | 'hidden';
  message: string;
  uri: string;
  /** Path relative to the project root (forward slashes); convenience for CLI/agents. */
  file: string;
  range: Range;
  confidence: 'certain' | 'heuristic';
  relatedInformation?: { location: Location; message: string }[];
  helpUri?: string;
}

export interface CoreRule {
  id: string;
  title: string;
  category: CalDiagnostic['category'];
  defaultSeverity: CalDiagnostic['severity'];
  /** Core rules about the project context (not about code correctness) may be lowered or disabled. */
  configurable?: 'any';
}

const HELP_BASE = 'https://github.com/TimBee706/C-AL_VS_Code_Analyzer/blob/main/docs/rules/core.md';

/**
 * Core diagnostics (ANA-001/ANA-008): code-correctness rules cannot be configured away by rulesets.
 * Rules marked `configurable: 'any'` describe the project context (objects outside the export,
 * encoding, profile) and may be lowered or disabled. New checks (CAL0113–CAL0116, 0.3) start as
 * configurable warnings and are raised to errors once validated against several real repositories.
 */
export const CORE_RULES: readonly CoreRule[] = [
  { id: 'CAL0001', title: 'Invalid export structure', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0002', title: 'More than one object in a file', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0003', title: 'File contains no C/AL object', category: 'core', defaultSeverity: 'warning' },
  { id: 'CAL0004', title: 'Duplicate object identity', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0005', title: 'File could not be read', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0006', title: 'Character cannot be saved as CP850', category: 'core', defaultSeverity: 'warning' },
  { id: 'CAL0007', title: 'Invalid project configuration', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0008', title: 'File is UTF-8, not the configured code page', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0011', title: 'Object type not available in the target profile', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0013', title: 'Data type or attribute not available in the target profile', category: 'core', defaultSeverity: 'warning' },
  { id: 'CAL0012', title: 'Event attribute not available in the target profile', category: 'core', defaultSeverity: 'warning' },
  { id: 'CAL0010', title: 'C/AL syntax error', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0101', title: 'Unknown field or method on record', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0102', title: 'Referenced object is not part of the analysed files', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0103', title: 'Unknown procedure on object', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0104', title: 'Procedure is LOCAL and not accessible', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0105', title: 'Wrong number of arguments', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0106', title: 'VAR parameter needs a variable', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0107', title: 'Unknown option member', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0108', title: 'Literal of incompatible type assigned', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0109', title: 'Text literal longer than the target', category: 'core', defaultSeverity: 'warning' },
  { id: 'CAL0110', title: 'EXIT with a value in a procedure without return value', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0111', title: 'Invalid indexing', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0112', title: 'Object name is ambiguous', category: 'core', defaultSeverity: 'error' },
  { id: 'CAL0114', title: 'Procedure without return value used as a value', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0115', title: 'Undeclared name close to a declared one (probable typo)', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0116', title: 'Undeclared name in a table or codeunit', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0117', title: 'Unknown option name of a system table (language-dependent)', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0118', title: 'Option ordinal beyond the OptionString (Type::"7" with fewer values)', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0122', title: 'Probably incompatible simple types (unconfirmed conversion rule)', category: 'core', defaultSeverity: 'info', configurable: 'any' },
  { id: 'CAL0119', title: 'Record and non-record, or records of different tables (assignment, argument, comparison)', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0120', title: 'Method called on a value of a simple type (Boolean, Integer, Date, ...)', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0121', title: 'Unknown column, procedure or method of a query', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL0113', title: 'Duplicate declaration (field number, field name, variable, procedure)', category: 'core', defaultSeverity: 'warning', configurable: 'any' },
  { id: 'CAL9001', title: 'Name not resolved by the current model (analysis boundary)', category: 'coverage', defaultSeverity: 'info' },
  { id: 'CAL9002', title: 'Section analysed structurally only (analysis boundary)', category: 'coverage', defaultSeverity: 'info' },
  { id: 'CAL9003', title: 'External/dynamic type: members not checked (analysis boundary)', category: 'coverage', defaultSeverity: 'info' },
];

export function helpUriFor(id: string): string {
  return `${HELP_BASE}#${id.toLowerCase()}`;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Total order, independent of the locale and of the order in which files were analysed (0.3.5). */
export function sortDiagnostics(d: CalDiagnostic[]): CalDiagnostic[] {
  return [...d].sort(
    (a, b) =>
      cmp(a.file, b.file) ||
      a.range.start.line - b.range.start.line ||
      a.range.start.character - b.range.start.character ||
      cmp(a.id, b.id) ||
      a.range.end.line - b.range.end.line ||
      a.range.end.character - b.range.end.character ||
      cmp(a.message, b.message),
  );
}
