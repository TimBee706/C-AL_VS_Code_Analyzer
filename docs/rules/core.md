# Core diagnostics

Core diagnostics come from parsing and binding. They are always active and cannot be disabled or
downgraded by rulesets (ANA-001, ANA-008); a ruleset may raise them (e.g. `CAL0109` → `Error`).
Coverage boundaries (`CAL9xxx`) may also be set to `Hidden`; their coverage counters stay unchanged.
Optional cops are listed in [cops.md](cops.md).

| ID | Severity | Meaning |
|---|---|---|
| <a id="cal0001"></a>CAL0001 | error | Invalid export structure (header, sections, rows, properties). |
| <a id="cal0002"></a>CAL0002 | error | More than one object in a file; none of them is indexed (WS-003). |
| <a id="cal0003"></a>CAL0003 | warning | File matched the include globs but contains no `OBJECT` header. Narrow `sources.include`. |
| <a id="cal0004"></a>CAL0004 | error | Duplicate object identity `(type, id)`; the object is not indexed until resolved (WS-004). |
| <a id="cal0005"></a>CAL0005 | error | File could not be read (I/O, size limit). |
| <a id="cal0006"></a>CAL0006 | warning | Open editor text contains characters that CP850 cannot store; saving would lose them (WS-010). At most 20 per file. |
| <a id="cal0007"></a>CAL0007 | error (configuration) | `calconfig.json` is invalid. Reported on the config file, never as a source error; CLI exits with 2 (CLI-005). |
| <a id="cal0008"></a>CAL0008 | warning (heuristic) | File bytes look like UTF-8 (e.g. `Ã¤` sequences); the export was probably re-saved in the wrong encoding. |
| <a id="cal0011"></a>CAL0011 | warning | Object type does not exist in the confirmed target profile (Form/Dataport from NAV 2013 on, Query before NAV 2013). Not reported in exploration mode. |
| <a id="cal0012"></a>CAL0012 | warning | Event attribute (`EventSubscriber`, `Integration`, `Business`) in a profile without events (before NAV 2016). |
| <a id="cal0013"></a>CAL0013 | warning | Data type or attribute not available in the confirmed target profile (S05): `Query` and `FilterPageBuilder` before NAV 2013, `Notification` before NAV 2017, `DotNet` in NAV 2009/2009 SP1, `Form`/`Dataport` variables from NAV 2013, `[TryFunction]` before NAV 2016. Not reported in exploration mode. |
| <a id="cal0010"></a>CAL0010 | error | C/AL syntax error inside code (triggers, procedures). Parsing recovers locally. |
| <a id="cal0101"></a>CAL0101 | error | Member is not a field, procedure or built-in method of the referenced table; also field-name arguments of `SETRANGE`, `TESTFIELD`, `CALCFIELDS`, … |
| <a id="cal0102"></a>CAL0102 | error | A statically referenced object (`Record 18`, `Codeunit 80`, `CODEUNIT::"Sales-Post"`, `SourceTable=Table18`, `RunObject=Page 21`, `DataItemTable`, `CardPageID`, …) is not part of the project. Member checks on it are skipped (no cascade). |
| <a id="cal0103"></a>CAL0103 | error | Not a procedure of the referenced codeunit. |
| <a id="cal0104"></a>CAL0104 | error | Procedure is `LOCAL` to another object. |
| <a id="cal0105"></a>CAL0105 | error | Wrong number of arguments for a user procedure (also `Proc;` without parentheses) or a documented record method (`SETRANGE` 1–3, `RESET` 0, …). Methods without a modelled arity are not checked. |
| <a id="cal0106"></a>CAL0106 | error | A `VAR` parameter receives an expression instead of a variable, field or array element. |
| <a id="cal0107"></a>CAL0107 | error | `X::Member` names no option member of the option field or variable `X` (case-insensitive, trimmed). |
| <a id="cal0108"></a>CAL0108 | error | A literal of an incompatible type is assigned (e.g. text to Integer, number to Boolean). Only literals are checked; other expressions are not type-checked yet. |
| <a id="cal0109"></a>CAL0109 | warning | A text literal is longer than the target `Text[n]`/`Code[n]`; this overflows at runtime. |
| <a id="cal0110"></a>CAL0110 | error | `EXIT(value)` in a procedure that has no return value. |
| <a id="cal0111"></a>CAL0111 | error | Index count does not match the array dimensions, or a non-indexable value (record, Integer, Decimal, …) is indexed. Text/Code index access is allowed. |
| <a id="cal9001"></a>CAL9001 | info (coverage) | Simple name not resolved by the current platform model. Reported as an analysis boundary, not an error, until the built-in model is `tested`. |
| <a id="cal9002"></a>CAL9002 | info (coverage) | A section is preserved structurally only; its content is not analysed. |
| <a id="cal9003"></a>CAL9003 | info (coverage) | Reserved: external/dynamic types (DotNet, Automation, Variant, RecordRef) — members not checked. Currently counted in `coverage.missingExternalMetadata` only. |

Coverage counters in the build result are computed independently of visible diagnostics (§7.3).
