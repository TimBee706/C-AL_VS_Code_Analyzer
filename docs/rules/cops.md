# Optional cops

Optional cops run after parsing and binding and never change source text. They are controlled by
`analysis` in `calconfig.json` and by the project ruleset (S06). Core diagnostics are listed in
[core.md](core.md) and are not affected by switching cops off.

## Configuration

```json
// calconfig.json
"analysis": {
  "preset": "legacy-safe",
  "enabled": true,
  "analyzers": ["CALCodeCop", "CALQualityCop", "CALCompatibilityCop", "CALUICop"],
  "ruleset": "cal.ruleset.json"
}
```

```json
// cal.ruleset.json
{
  "name": "Project rules",
  "rules": [
    { "id": "CC0001", "action": "Warning" },
    { "id": "CAL0109", "action": "Error", "justification": "overflow is a bug for us" }
  ]
}
```

- **Actions** (ANA-005): `Error`, `Warning`, `Info`, `Hidden` (not shown in the editor or in text
  output; still present with `severity: "hidden"` in JSON), `None` (rule does not run).
- **Precedence** (ANA-007): product default (= `legacy-safe`) < preset < project ruleset.
- **Analyzers**: a cop whose analyzer is not listed, or `analysis.enabled: false`, does not run –
  whatever the ruleset says. Core diagnostics always run.
- **Core rules** may only be raised; lowering or disabling one is a configuration error (ANA-008).
- **Validation** (ANA-006): unknown keys, rule ids, actions, duplicates, invalid JSON, URLs and paths
  outside the project are reported as `CAL0007` on the ruleset file; `calcheck` exits with 2.
- `build.warningsAsErrors` only changes the build gate, not the reported severity (ANA-011).
- Only local ruleset files; no remote rulesets, no network access (§7.2).
- `calcheck rules [<id>]` and the editor commands show each rule with its effective action and
  where it comes from (`product`, `preset`, `ruleset`, `analyzer-disabled`).

## Presets

| Rule | legacy-safe (default) | recommended | strict |
|---|---|---|---|
| CC0001 | Info | Warning | Error |
| CC0002 | Info | Warning | Warning (heuristic) |
| QC0001 | Info | Warning | Error |

`legacy-safe` produces no errors or warnings from cops, so existing code is not flooded (ANA-010).

## Catalogue

Only rules that can be detected reliably without a database are released (ANA-012).
`CALCompatibilityCop` and `CALUICop` exist as groups but have no rules yet; compatibility checks
against the target profile are core diagnostics (`CAL0011`–`CAL0013`). No automatic fixes.

| ID | Analyzer | Confidence | Meaning |
|---|---|---|---|
| <a id="cc0001"></a>CC0001 | CALCodeCop | certain | **Unused local variable.** A local of a procedure or trigger is never mentioned in its body. |
| <a id="cc0002"></a>CC0002 | CALCodeCop | heuristic | **Empty IF without side effects.** `IF Found THEN;` with no ELSE where the condition only reads variables and literals. `IF Rec.GET(x) THEN;`, `IF Rec.FINDFIRST THEN;` and conditions calling procedures or system functions are intentional idioms and not reported. |
| <a id="qc0001"></a>QC0001 | CALQualityCop | certain | **Unused global variable.** The global is not mentioned anywhere else in its object (code, `SourceExpr` and other properties). C/AL globals are not visible to other objects. |

Detection is by name within the procedure body or object text, so a name that also appears in a
comment or caption counts as used: the rules can miss an unused variable, but do not report a used one.

Examples:

```
// CC0001
OnRun=VAR
        i@1000 : Integer;      // never used
      BEGIN
        MESSAGE('x');
      END;

// CC0002
IF Found THEN;                 // reported
IF Cust.GET(No) THEN;          // not reported (intentional: ignore a missing record)
```
