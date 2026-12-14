# calcheck — command line reference

`calcheck` is the command line part of **C/AL Workbench**: static analysis for C/AL text exports
(Navision 4.0 to Dynamics NAV 2018). It checks exported objects for syntax errors, unknown fields and
procedures, wrong argument counts and similar compile errors **before** you import them into the
Classic client (C/SIDE). It needs no NAV database, no NAV installation and no network.

> **calcheck is not the C/SIDE compiler.** It finds many compile errors early, but not all of them,
> and it may occasionally report code that does compile. Always import and compile in C/SIDE before
> you release. Please report wrong or missing findings at
> <https://github.com/TimBee706/C-AL_VS_Code_Analyzer/issues> (an anonymised code snippet helps most).

## Installation

Requires **Node.js 22.12 or later** (`node --version`).

| Where you run it | How |
|---|---|
| Integrated terminal in VS Code (also Copilot CLI / Claude Code started there) | Nothing to do: the C/AL Workbench extension puts `calcheck` on the terminal `PATH` (setting `calWorkbench.cli.addToTerminalPath`). Open a **new** terminal after installing the extension. |
| Any shell, CI, agents outside VS Code | `npm install -g calcheck-<version>.tgz` (release artifact), then `calcheck --version`. |
| Without installing | `node calcheck-<version>.cjs check …` (single-file release artifact), or **F1 → C/AL: Copy calcheck command line** in VS Code. |
| From a source checkout | `npm ci && npm run build`, then `node packages/cli/dist/main.js …` |

## Quick start

```bash
cd <export folder>                         # the folder with TAB*.txt, COD*.txt, ...
calcheck init --target NAV40SP3            # writes calconfig.json (never overwrites)
calcheck check                             # analyse everything
calcheck check --files Table/TAB50000.txt Codeunit/COD50010.txt   # only what you changed
```

Profiles for `--target`: `NAV40`, `NAV40SP3`, `NAV50`, `NAV50SP1` (Classic only) and `NAV2009`,
`NAV2009SP1`, `NAV2009R2`, `NAV2013`, `NAV2013R2`, `NAV2015`, `NAV2016`, `NAV2017`, `NAV2018`.

## Commands

| Command | What it does | Writes |
|---|---|---|
| `init` | Propose and write `calconfig.json` (`--target`, `--encoding`, `--preset`, `--dry-run`). | `calconfig.json` (only if absent) |
| `doctor` | Check Node.js, configuration, sources, encoding, packages, write access. | nothing |
| `check` | Analyse and report. The command for the edit → check loop. | declaration cache in `.calbuild/cache/` |
| `build` | `check` + symbol packages (`.calpackages/`) + build report (`.calbuild/report.json`). | tool-owned folders |
| `rebuild` | Delete only tool-owned output (other files in the folders are kept and listed), then `build`. | tool-owned folders |
| `symbols` | Write symbol packages; `--status` only reports their state. | `.calpackages/` |
| `rules [<id>]` | Rule catalogue with the effective action for this project. | nothing |
| `baseline` | Record all current findings in `cal.baseline.json` (or `--output`). | the baseline file |
| `watch` | Re-run `check` on every change; `--format json` writes NDJSON (`calcheck-watch/1`). | like `check` |

Source files are never modified by any command.

## Options

| Option | Meaning |
|---|---|
| `--project <dir>` | Project root with `calconfig.json` (default: current directory). |
| `--format text\|json` | Text (default) or one JSON document on stdout. Progress and hints go to stderr. |
| `--files <file>...` | `check` only: check these files. All other files still provide their declarations, so references into the rest of the project resolve. Unchanged files are taken from the declaration cache without parsing. Paths are relative to the current directory or the project, or absolute; comma-separated lists work too. |
| `--severity error\|warning\|info` | Only print findings of at least this severity (default: warning). |
| `--filter <glob>...` | Only print findings in files matching the globs, e.g. `"Table/TAB50*.txt"`. |
| `--rule <id>...` | Only print findings of these rules, e.g. `CAL0101 CC0002`. |
| `--no-baseline` | Ignore `analysis.baseline` and report every finding. |
| `--no-cache` | Neither read nor write the declaration cache. |
| `--require-config` | Exit 2 when the project has no `calconfig.json` instead of running in exploration mode. Recommended for gates. |
| `--timings` | Print the wall time per phase (`start`, `cache-load`, `discover`, `parse`, `index`, `bind`, `cache-save`, `output`) to stderr, and for `check` a `work:` line: files read (MB), files not read because size and modification time match the declaration cache, declarations from the cache, files parsed, results reused, files bound (since 0.3.7); and a `parse phase:` line with the milliseconds spent reading, hashing, looking up the declaration cache, decoding and parsing (since 0.3.8). On a warm cache unchanged files are neither read nor decoded (`0 parsed`); a file whose size, modification and change time are unchanged is not even read (0.3.8; change time since 0.3.9). `--no-cache` forces a full run. Output and exit code are unchanged. |
| `--coverage-detail` | Text output: list what the coverage counters consist of, per construct (since 0.3.9). JSON always has `coverage.breakdown`. |
| `--warnings-as-errors` | Fail the gate on warnings (severities stay unchanged). |
| `--strict-coverage` | Fail the gate when coverage is partial. |
| `--show-info` | Same as `--severity info`. Applies to text and JSON (since 0.3.5). |
| `--timeout <seconds>` | Abort `check`, `symbols`, `build` or `rebuild` after this time (exit 4). Not accepted by `watch` (exit 2, since 0.3.3). |
| `--target`, `--encoding`, `--preset`, `--dry-run` | `init` options. `--preset gate-strict` sets up a project for agent and CI gates (see below). |
| `--output <file>` | `baseline`: file to write. |

Options also accept the form `--severity=error`.

`--severity`, `--filter` and `--rule` only change **what is printed**, in text and in JSON. Without
`--show-info` or `--severity info` neither output contains infos (since 0.3.5; before, JSON always held
them). The exit code and the
`summary` counters always cover the whole checked scope, so a filter can never turn a failing gate
into a passing one.

## Output

Text output has one line per finding — the format of the `$calcheck` problem matcher in VS Code:

```text
Table/TAB5767.txt(97,81): error CAL0101: 'Cod' is not a field of Table 5401 "Item Variant" (TableRelation).
Codeunit/COD50010.txt(12,7): warning CAL0102: Table 99999 is not part of the analysed files. ...

FAILED (local static analysis) — 1 error(s), 1 warning(s), 0 info(s)
Profile: NAV40SP3 · Files: 5270 discovered, 5270 parsed · Objects: 5270
Coverage: partial · ...
```

Lines and columns are **one-based** in the text output. `CAL9001` (name not resolved by the model)
is printed once per file and name; the first occurrence says how often the name occurs in the file.
Diagnostics are sorted by file, position, rule and message, so two runs over the same files print
the same order. With `--format json` stdout holds one document; its ranges are **zero-based** like
LSP ranges (add 1 for the editor's line and column):

```jsonc
{
  "schemaVersion": 1,
  "command": "check",
  "status": "failed",                 // passed | failed | cancelled | tool-error
  "summary": { "errors": 1, "warnings": 1, "infos": 0 },
  "diagnostics": [
    {
      "id": "CAL0101", "severity": "error", "category": "core",
      "file": "Table/TAB5767.txt",
      "range": { "start": { "line": 96, "character": 80 }, "end": { "line": 96, "character": 83 } },  // zero-based
      "message": "...", "confidence": "certain", "helpUri": "https://..."
    }
  ],
  "coverage": { "status": "partial", "filesDiscovered": 5270, "filesChecked": 2, "suppressedByBaseline": 0, ... },
  "artifacts": { "packagesStatus": "not-written" }
}
```

The JSON also contains `"shown"` (number of diagnostics after filtering and after merging `CAL9001`). A failed
gate carries `"gateReasons"`, e.g. `["3 warning(s) with warnings-as-errors"]`; the text output prints the
same as `Gate failed: …`.

## Exit codes

| Code | Meaning | What to do |
|---|---|---|
| `0` | Passed: no errors (warnings allowed unless `--warnings-as-errors`). | — |
| `1` | Gate failed: errors in the source code. | Fix the reported findings. |
| `2` | Configuration, I/O or tool error (`calconfig.json`, ruleset, unknown `--files`, `sources.include` matches no file, `analysis.baseline` file missing, no `calconfig.json` with `--require-config`). | Fix the configuration; **not** the C/AL code. `calcheck doctor` helps. |
| `3` | Blocked policy action (e.g. output folder not owned by the tool). | Check the paths. |
| `4` | Cancelled or `--timeout` reached. | Re-run, longer timeout. |
| `5` | Out of memory: the JavaScript heap limit was reached (since 0.3.10; before, Node ended with `134` and no message). The C/AL code was not judged. | Raise the limit, e.g. `NODE_OPTIONS=--max-old-space-size=2048`. `calcheck doctor` prints the limit and a rough estimate of the need (about 2.5 × the source size + 100 MB for a run without cache; 250 MB of sources ran with 700 MB, not with 450 MB). |

`check`, `build`, `rebuild`, `baseline` and `watch` run the analysis in a child process so that an
out-of-memory abort can be reported as exit `5`. Since 0.3.11 the memory trace of Node is held back;
calcheck prints one line with the heap limit in force (from `--max-old-space-size` on the command
line, else from `NODE_OPTIONS`, else the Node default) and the suggested larger value. With
`--format json` stdout carries a status object instead of an empty output:

```json
{ "schemaVersion": 1, "command": "check", "status": "out-of-memory", "heapLimitMb": 450, "toolVersion": "0.3.11" }
```

`CALCHECK_SUPERVISED=0` runs in one process (exit `134` on out of memory, no status object).

### Gates: the `gate-strict` preset (0.3.9)

By default an undeclared name in a table or codeunit (`CAL0116`, or `CAL0115` with a typo
suggestion) is a warning: the platform model might lack a system function. For agent and CI gates set
`"analysis": { "preset": "gate-strict" }` (or `calcheck init --preset gate-strict`): both rules become
errors, so the gate fails. The optional cops keep their `legacy-safe` actions. A ruleset entry still
wins over the preset. `calcheck rules CAL0116` shows the effective action and its source.

Since 0.3.10 a passing text run with such warnings ends with a one-line note pointing to `gate-strict`.
Changing the preset or the ruleset no longer re-binds the project: stored results keep the findings
before rule actions, and the new actions are applied to them (a switch between `legacy-safe` and
`gate-strict` takes as long as a warm run). Only enabling or disabling cops re-checks the files.

Recommended gate for agents: `calcheck check --files <changed files> --format json --require-config`
with `gate-strict`; exit `0` passed, `1` errors, `2` configuration, `4` timeout, `5` out of memory.

## Fast checks of changed files

A full check of a large database export (5000+ objects) takes some ten seconds to a minute on the
first run. The cache `.calbuild/cache/declarations.json` makes the following runs fast:

1. Run `calcheck check` (or `build`) once. It fills the cache with the declarations and the results
   of every file.
2. **Full check again:** files that did not change keep their last result as long as none of the
   declarations they look up changed (since 0.3.9; before, any declaration of the project). Editing a
   procedure body only re-checks that file; renaming a field re-checks the table and the files that
   looked that field name up (since 0.3.10; before, every file that used the table). A change of
   anything else in a table (its name, properties, keys) still re-checks every file that uses it. The result is the same as with `--no-cache`. A file whose size, modification time and
   change time (set by the file system on every write) equal the cached values is not read at all.
3. **`calcheck check --files <changed files>`** checks only these files; declarations of the other
   files come from the cache (files that changed on disk are parsed again automatically). The result
   contains `coverage.filesChecked`.

The cache is safe to delete at any time; `--no-cache` disables it. The VS Code extension (language
server) reads and writes the same cache since 0.3.9: after one `calcheck check` the editor starts in
seconds on large exports, and an edit re-checks only the changed file and its dependents. Without a
cache the server checks the open files first and publishes their diagnostics, then analyses the rest
(0.3.10).

Notes on the cache:

* The first run (`L1`) already records size, modification and change time of every file older than
  two seconds; the second run reads nothing. Files written in the last two seconds are hashed again
  in the next run.
* A checkout or a copy (`cp -p`, `robocopy`) changes the change time of every file: the next run
  reads and hashes all files once, but parses only those whose content changed (on 250 MB a few
  seconds).
* The cache is keyed by paths relative to the project (since 0.3.10). A project copied or restored
  to another path, e.g. a CI cache of `.calbuild/cache`, keeps its cache; before 0.3.10 the whole
  project was analysed again.

## Less noise: rules, baseline, platform objects

* **Objects outside the export** (`CAL0102`) are warnings. Typical causes: standard objects that were
  not exported, objects of add-ons. Declare them in `calconfig.json` so they are known:

  ```json
  "platform": {
    "objects": [
      { "type": "Table", "ids": "1..49999" },
      { "type": "Form", "id": 801 },
      { "type": "Table", "name": "Some Add-on Table" }
    ],
    "functions": ["MYADDONFUNCTION"]
  }
  ```

  System tables (ids ≥ 2000000000 such as `Object`, `Field`, `Session`, `Date`, `Integer`,
  `Windows Language`, `AllObj`, …) are always known. `platform.functions` declares system functions
  the built-in model does not know yet, so they are not reported as unknown names.
* **Lower or disable a context rule** in `cal.ruleset.json` (referenced by `analysis.ruleset`):
  `{ "rules": [{ "id": "CAL0102", "action": "None" }] }`. Rules about code correctness can be raised
  but not lowered.
* **Baseline** for a legacy code base: `calcheck baseline` records every current finding in
  `cal.baseline.json`. Activate it with `"analysis": { "baseline": "cal.baseline.json" }`. From then
  on only new findings are reported; the summary says how many were suppressed. A finding is matched
  by rule, file and message (not by line), so edits elsewhere in the file keep it suppressed.
* **Stricter gate:** unknown simple names are `CAL9001` infos by default (the built-in model is not
  complete for every version). Raise them with `{ "id": "CAL9001", "action": "Error" }` once your
  add-on functions are declared in `platform.functions`.

## Encoding

`sources.encoding` is `cp850` (OEM, what C/SIDE writes on Western European systems — the default)
or `cp1252` (ANSI). Files that are detectably stored as UTF-8 are analysed as UTF-8 and reported with
`CAL0008`: C/SIDE would import them with garbled umlauts, so convert them before importing.
Keep CRLF line endings and the code page when editing exports.

## Configuration reference (`calconfig.json`)

```jsonc
{
  "schemaVersion": 1,
  "target": { "version": "NAV40SP3", "build": null },
  "sources": {
    "include": ["Table/**/*.txt", "Codeunit/**/*.txt"],   // globs relative to the project
    "exclude": [".git/**"],
    "encoding": "cp850"                                   // cp850 | cp1252
  },
  "packages": { "directory": ".calpackages" },
  "build": { "directory": ".calbuild", "warningsAsErrors": false, "strictCoverage": false },
  "analysis": {
    "preset": "legacy-safe",           // legacy-safe | recommended | strict (optional cops) | gate-strict
    "enabled": true,
    "analyzers": ["CALCodeCop", "CALQualityCop"],
    "ruleset": "cal.ruleset.json",     // optional
    "baseline": "cal.baseline.json"    // optional
  },
  "platform": { "objects": [], "functions": [] }
}
```

The JSON schema is `packages/vscode/schemas/calconfig.schema.json`; VS Code validates the file
automatically when the extension is installed. Unknown keys are reported as configuration errors
(exit 2), never silently ignored.
