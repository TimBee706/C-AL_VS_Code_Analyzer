# Core diagnostics

Core diagnostics come from parsing and binding. Rules about code correctness are always active and
cannot be disabled or downgraded by rulesets (ANA-001, ANA-008); a ruleset may raise them (e.g.
`CAL0109` → `Error`). Rules about the **project context** — objects that are not part of the export
(`CAL0102`), UTF-8 files (`CAL0008`), object types outside the profile (`CAL0011`) — may be set to any
action including `None`. New checks start as configurable warnings until they have been run against
several real code bases (`CAL0113`–`CAL0118` since 0.3.1–0.3.3); set them to `Error` in a ruleset to gate on
them now. Coverage boundaries (`CAL9xxx`) may be set to `Hidden` or raised (e.g.
`CAL9001` → `Error` for a strict gate); their coverage counters stay unchanged. Known findings of a
legacy code base are best handled with a baseline (`calcheck baseline`, see [cli.md](../cli.md)).
Optional cops are listed in [cops.md](cops.md).

calcheck is not the C/SIDE compiler: it can miss errors and, rarely, report code that compiles.
Please report such cases at <https://github.com/TimBee706/C-AL_VS_Code_Analyzer/issues>.

| ID | Severity | Meaning |
|---|---|---|
| <a id="cal0001"></a>CAL0001 | error | Invalid export structure (header, sections, rows, properties). |
| <a id="cal0002"></a>CAL0002 | error | More than one object in a file; none of them is indexed (WS-003). |
| <a id="cal0003"></a>CAL0003 | warning | File matched the include globs but contains no `OBJECT` header, or is empty. Narrow `sources.include`. |
| <a id="cal0004"></a>CAL0004 | error | Duplicate object identity `(type, id)`; the object is not indexed until resolved (WS-004). |
| <a id="cal0005"></a>CAL0005 | error | File could not be read (I/O, size limit). |
| <a id="cal0006"></a>CAL0006 | warning | Text contains characters that the configured code page (`sources.encoding`) cannot store: in an open editor saving would lose them (WS-010); in a UTF-8 file on disk converting it to the code page would lose them (e.g. `€` or emoji with CP850). At most 20 per file. |
| <a id="cal0007"></a>CAL0007 | error (configuration) | `calconfig.json` is invalid. Reported on the config file, never as a source error; CLI exits with 2 (CLI-005). |
| <a id="cal0008"></a>CAL0008 | warning (heuristic, configurable) | The file is stored as UTF-8 (byte order mark, named in the message, or only well-formed UTF-8 sequences). It is analysed as UTF-8 so names match, but C/SIDE imports text files in its code page: convert it before importing, or umlauts are garbled. |
| <a id="cal0011"></a>CAL0011 | warning (configurable) | Object type does not exist in the confirmed target profile (Page before NAV 2009, Form/Dataport from NAV 2013 on, Query before NAV 2013). Not reported in exploration mode. |
| <a id="cal0012"></a>CAL0012 | warning | Event attribute (`EventSubscriber`, `Integration`, `Business`) in a profile without events (before NAV 2016). |
| <a id="cal0013"></a>CAL0013 | warning | Data type or attribute not available in the confirmed target profile (S05): `Query` and `FilterPageBuilder` before NAV 2013, `Notification` before NAV 2017, `DotNet` in NAV 2009/2009 SP1, `Form`/`Dataport` variables from NAV 2013, `[TryFunction]` before NAV 2016. Not reported in exploration mode. |
| <a id="cal0010"></a>CAL0010 | error | C/AL syntax error inside code (triggers, procedures). Parsing recovers locally. |
| <a id="cal0101"></a>CAL0101 | error | Member is not a field, procedure or built-in method of the referenced table; also field-name arguments of `SETRANGE`, `TESTFIELD`, `CALCFIELDS`, … and fields in `TableRelation` and `CalcFormula` (target field, `WHERE` filter fields, `FIELD(...)` and `IF` conditions of the own table). Fields of the system tables `Object`, `Field`, `Integer`, `Date`, `AllObj` and `AllObjWithCaption` are known; other system tables are not checked. |
| <a id="cal0102"></a>CAL0102 | warning (configurable) | A statically referenced object (`Record 18`, `Codeunit 80`, `CODEUNIT::"Sales-Post"`, `SourceTable=Table18`, `RunObject=Page 21`, `LookupFormID=Form801`, `TableRelation`, …) is not part of the analysed files. The database may still contain it: add it to the export, declare it in `calconfig.json` (`platform.objects`), lower the rule or record it in a baseline. System tables (ids ≥ 2000000000, `Object`, `Field`, `Session`, `Windows Language`, …) are always known. Member checks on missing objects are skipped (no cascade). Until 0.1 this was an error. |
| <a id="cal0103"></a>CAL0103 | error | Not a procedure of the referenced codeunit. |
| <a id="cal0104"></a>CAL0104 | error | Procedure is `LOCAL` to another object. |
| <a id="cal0105"></a>CAL0105 | error | Wrong number of arguments for a user procedure (also `Proc;` without parentheses) or a documented record method (`SETRANGE` 1–3, `RESET` 0, …). Methods without a modelled arity are not checked. |
| <a id="cal0106"></a>CAL0106 | error | A `VAR` parameter receives an expression instead of a variable, field or array element. |
| <a id="cal0107"></a>CAL0107 | error | `X::Member` names no option member of the option field or variable `X` (case-insensitive, trimmed). A blank member or a value beyond the OptionString is addressed by its ordinal (`Type::"3"`), as C/SIDE writes nameless values; an ordinal of a named member is reported. An ordinal beyond the OptionString: see `CAL0118`. Fields of system tables: see `CAL0117`. |
| <a id="cal0108"></a>CAL0108 | error | A literal of an incompatible type is assigned or passed to a value parameter (e.g. text to Integer, number to Boolean). Only literals are checked; other expressions are not type-checked yet. |
| <a id="cal0109"></a>CAL0109 | warning | A text literal is longer than the target `Text[n]`/`Code[n]`; this overflows at runtime. |
| <a id="cal0110"></a>CAL0110 | error | `EXIT(value)` in a procedure that has no return value. |
| <a id="cal0113"></a>CAL0113 | warning (configurable, new in 0.3) | Duplicate declaration: a field number or field name used twice in a table, a global variable or procedure declared twice, or a name declared twice among the parameters, local variables and return value of one procedure. A local variable may shadow a global one. |
| <a id="cal0114"></a>CAL0114 | warning (configurable, new in 0.3) | A procedure without return value is used as a value (`IF Check THEN`, `x := Check;`). |
| <a id="cal0115"></a>CAL0115 | warning (configurable, new in 0.3) | A simple name is not declared, but a visible variable, parameter or own procedure differs from it by one edit (two for names of ten or more characters), e.g. `CheckTokenz` for `CheckTokens`. Not reported in objects with a data item whose variable name is unknown (its table is outside the export). |
| <a id="cal0116"></a>CAL0116 | warning (configurable, new in 0.3) | A simple or quoted name is neither a variable, parameter, field, procedure nor a system function of the platform model. **Tables and codeunits:** reported where every visible name is known (not inside `WITH` on a record outside the export or on a system table, not in a partially extracted object). In a codeunit with `TableNo`, `Rec` and its fields are visible in every procedure. **Forms, pages and reports (0.3.4):** reported only when the name is certainly no field or procedure of any record that can be implicit there: the source table, every data item table and the request form's source table must all be tables of the export, and the name is no record method. Otherwise (a data item on a system table such as `Integer`, a table outside the export, matrix records of subforms reached via `CurrForm.X.MatrixRec`) the name stays `CAL9001` info: a deliberate trade-off against false alarms, which also hides some real typos there. Dataports and XMLports always use `CAL9001`. If the name is a system function the model lacks, add it to `platform.functions` in `calconfig.json`; to silence the rule set it to `Info` in the ruleset. `ACTION::OK`/`ACTION::LookupOK` are options of the system type ACTION. |
| <a id="cal0117"></a>CAL0117 | warning (configurable, new in 0.3.2) | `X::Member` names no known option of a field of a system table (not in the export, e.g. `Object.Type`, `Date."Period Type"`). Option names of system tables depend on the language of the installation; English and known German names and any ordinal (`::"9"`) are accepted. |
| <a id="cal0118"></a>CAL0118 | warning (configurable, new in 0.3.3) | `X::"N"` uses an ordinal beyond the OptionString of an own table field or option variable (`Type::"7"` with five values). A member named like the number (`"Rounding Factor"::"1000"` with `None,1,1000,1000000`) is a name, not an ordinal (0.3.4). C/SIDE stores such values, but no named option has them. Fields of system tables accept any ordinal. |
| <a id="cal0112"></a>CAL0112 | error | An object is referenced by a name that several objects of the project share; the reference cannot be resolved. |
| <a id="cal0111"></a>CAL0111 | error | Index count does not match the array dimensions, or a non-indexable value (record, Integer, Decimal, …) is indexed. `A[i][j]` counts like `A[i,j]`; Text/Code index access is allowed. |
| <a id="cal9001"></a>CAL9001 | info (coverage) | Simple name not resolved by the current platform model where the scope is not fully known (pages, forms, reports, `WITH` on a system table, …; in tables and codeunits see `CAL0116`). Reported as an analysis boundary, not an error, until the built-in model is `tested`. For a strict gate raise it to `Error` in the ruleset and declare add-on/system functions the model does not know in `platform.functions`. |
| <a id="cal9002"></a>CAL9002 | info (coverage) | A section is preserved structurally only; its content is not analysed. |
| <a id="cal9003"></a>CAL9003 | info (coverage) | Reserved: external/dynamic types (DotNet, Automation, Variant, RecordRef) — members not checked. Currently counted in `coverage.missingExternalMetadata` only. |

Coverage counters in the build result are computed independently of visible diagnostics (§7.3).
