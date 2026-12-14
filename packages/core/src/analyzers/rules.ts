import { CalDiagnostic, CORE_RULES, helpUriFor } from './diagnostics';

/** Rule actions as in AL rulesets (ANA-005). */
export type RuleAction = 'Error' | 'Warning' | 'Info' | 'Hidden' | 'None';
export const RULE_ACTIONS: readonly RuleAction[] = ['Error', 'Warning', 'Info', 'Hidden', 'None'];

export type Preset = 'legacy-safe' | 'recommended' | 'strict' | 'gate-strict';
export const PRESETS: readonly Preset[] = ['legacy-safe', 'recommended', 'strict', 'gate-strict'];

/**
 * Core rules raised by a preset (0.3.9, Timo's decision on B5): `gate-strict` is for gates (agents,
 * CI) and makes undeclared names errors; the cops stay as in `legacy-safe`.
 */
export const PRESET_CORE_ACTIONS: Readonly<Partial<Record<Preset, Readonly<Record<string, RuleAction>>>>> = {
  'gate-strict': { CAL0115: 'Error', CAL0116: 'Error' },
};

/** Preset whose cop actions apply (`gate-strict` keeps the cops of `legacy-safe`). */
export function copPreset(p: Preset): Exclude<Preset, 'gate-strict'> {
  return p === 'gate-strict' ? 'legacy-safe' : p;
}

export type AnalyzerName = 'CALCodeCop' | 'CALQualityCop' | 'CALCompatibilityCop' | 'CALUICop';
export const KNOWN_ANALYZERS: readonly AnalyzerName[] = ['CALCodeCop', 'CALQualityCop', 'CALCompatibilityCop', 'CALUICop'];

/** Catalogue entry of an optional cop rule (ANA-004). */
export interface CopRule {
  id: string;
  analyzer: AnalyzerName;
  category: CalDiagnostic['category'];
  title: string;
  description: string;
  /** Action per preset; the product default is the `legacy-safe` action (ANA-010). */
  actions: Record<Exclude<Preset, 'gate-strict'>, RuleAction>;
  /** Profiles the rule applies to; all RTC profiles unless stated. */
  profiles: 'all';
  confidence: CalDiagnostic['confidence'];
  /** Whether an automatic fix would be safe. No fixes are offered in this release. */
  fixSafety: 'no-fix';
  examples: { bad: string; good: string };
}

const COP_HELP = 'https://github.com/TimBee706/C-AL_VS_Code_Analyzer/blob/main/docs/rules/cops.md';
export function copHelpUri(id: string): string {
  return `${COP_HELP}#${id.toLowerCase()}`;
}

/**
 * Released cop catalogue (ANA-012). Only rules that can be detected reliably without a database
 * are listed; CALCompatibilityCop and CALUICop have no rules yet (documented, not invented).
 */
export const COP_RULES: readonly CopRule[] = [
  {
    id: 'CC0001',
    analyzer: 'CALCodeCop',
    category: 'style',
    title: 'Unused local variable',
    description: 'A local variable of a procedure or trigger is never used in its body. Remove it or use it.',
    actions: { 'legacy-safe': 'Info', recommended: 'Warning', strict: 'Error' },
    profiles: 'all',
    confidence: 'certain',
    fixSafety: 'no-fix',
    examples: { bad: 'VAR i@1000 : Integer; BEGIN MESSAGE(\'x\'); END;', good: "BEGIN MESSAGE('x'); END;" },
  },
  {
    id: 'CC0002',
    analyzer: 'CALCodeCop',
    category: 'style',
    title: 'Empty IF branch without side effects',
    description:
      'An IF statement has an empty THEN branch and no ELSE, and its condition only reads variables and literals. ' +
      'Conditions with calls (e.g. `IF Rec.GET(x) THEN;`, an intentional idiom) are not reported.',
    actions: { 'legacy-safe': 'Info', recommended: 'Warning', strict: 'Warning' },
    profiles: 'all',
    confidence: 'heuristic',
    fixSafety: 'no-fix',
    examples: { bad: 'IF Found THEN;', good: 'IF Found THEN\n  Count += 1;' },
  },
  {
    id: 'QC0001',
    analyzer: 'CALQualityCop',
    category: 'quality',
    title: 'Unused global variable',
    description:
      'A global variable is not mentioned anywhere else in its object (code, SourceExpr and other properties). ' +
      'C/AL globals are not visible to other objects, so it can be removed.',
    actions: { 'legacy-safe': 'Info', recommended: 'Warning', strict: 'Error' },
    profiles: 'all',
    confidence: 'certain',
    fixSafety: 'no-fix',
    examples: { bad: 'VAR Unused@1000 : Integer;', good: '(no declaration)' },
  },
];

export const COP_RULE_BY_ID = new Map(COP_RULES.map((r) => [r.id.toUpperCase(), r]));
export const CORE_RULE_BY_ID = new Map(CORE_RULES.map((r) => [r.id.toUpperCase(), r]));

export function actionToSeverity(a: Exclude<RuleAction, 'None'>): CalDiagnostic['severity'] {
  return a === 'Error' ? 'error' : a === 'Warning' ? 'warning' : a === 'Info' ? 'info' : 'hidden';
}

const RANK: Record<CalDiagnostic['severity'], number> = { hidden: 0, info: 1, warning: 2, error: 3 };

/**
 * Whether a ruleset may set `action` on a core rule (ANA-008): core rules may be raised, never
 * lowered or disabled. Coverage boundaries (CAL9xxx) may additionally be hidden, because their
 * counters in the coverage report stay unchanged.
 */
export function coreActionAllowed(id: string, action: RuleAction): boolean {
  const rule = CORE_RULE_BY_ID.get(id.toUpperCase());
  if (!rule) return false;
  if (rule.configurable === 'any') return true;
  if (action === 'None') return false;
  if (rule.category === 'coverage' && action === 'Hidden') return true;
  return RANK[actionToSeverity(action)] >= RANK[rule.defaultSeverity];
}

/** One row of the rule catalogue, as shown by `calcheck rules` and the editor (ANA-009). */
export interface RuleInfo {
  id: string;
  analyzer: 'core' | AnalyzerName;
  category: CalDiagnostic['category'];
  title: string;
  description?: string;
  defaultAction: RuleAction;
  effectiveAction: RuleAction;
  /** Where the effective action comes from (ANA-007). */
  source: 'product' | 'preset' | 'ruleset' | 'analyzer-disabled';
  confidence?: CalDiagnostic['confidence'];
  configurable: 'raise-only' | 'raise-or-hide' | 'any';
  helpUri: string;
}

export function severityToAction(s: CalDiagnostic['severity']): RuleAction {
  return s === 'error' ? 'Error' : s === 'warning' ? 'Warning' : s === 'info' ? 'Info' : 'Hidden';
}

export { helpUriFor };
