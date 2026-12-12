# C/AL Workbench for AI agents (GitHub Copilot CLI, Claude Code, …)

C/AL Workbench lets an agent develop C/AL in VS Code (or any folder of text exports) and get
compiler-like feedback **before** the objects are imported into the Classic client. The agent uses
the command line tool `calcheck` as its gate: edit → `calcheck check` → fix → repeat until exit 0.

> calcheck is a static analyser, not the C/SIDE compiler. A passed check means "no errors found",
> not "compiles for sure". The final import and compile in C/SIDE stays mandatory. Wrong findings:
> <https://github.com/TimBee706/C-AL_VS_Code_Analyzer/issues>.

## Which tool is for whom

| Tool | Used by | How |
|---|---|---|
| **`calcheck` CLI** | Agents (Copilot CLI, Claude Code, Codex, …), CI, scripts | Shell command; text or JSON output; exit code is the gate. **This is the agent interface.** |
| VS Code extension | People in VS Code | Live diagnostics while typing, hover, go to definition, references, completion, commands in the F1 palette (`C/AL: …`), tasks `calcheck: check/build`. Agents cannot click these. |
| Language server (`server.js --stdio`) | Editors and advanced agent setups that speak LSP | Same analysis as the extension: diagnostics, definition, hover, references, document symbols, `calWorkbench/reanalyze`, `calWorkbench/status`. Optional for agents. |

Commands from the F1 palette and VS Code tasks are **not** available to agents. Everything an agent
needs is in `calcheck`.

## Make `calcheck` available

* Agent runs in a VS Code integrated terminal: `calcheck` is already on the `PATH` once the extension
  is installed (open a new terminal). Check with `calcheck --version`.
* Agent runs elsewhere: `npm install -g calcheck-<version>.tgz` from the release, or call
  `node <path>/calcheck.js` (F1 → **C/AL: Copy calcheck command line** copies the exact command).
* Node.js 22.12 or later is required.

## The loop

```bash
calcheck check --format json                       # whole project
calcheck check --files Codeunit/COD50010.txt --format json   # only the changed files (fast)
```

1. Parse **stdout as one JSON document** (logs and progress go to stderr).
2. Exit `0`: done. Warnings alone do not fail the gate.
3. Exit `1`: fix the `diagnostics[]` with `severity: "error"` — `file`, `range` (zero-based line and
   character, end exclusive), `id`, `message`, `helpUri`. Change only the code they point to.
4. Exit `2` / `3` / `4` / `5`: configuration, policy, timeout or out-of-memory problem (`5`: raise `NODE_OPTIONS=--max-old-space-size`). **Do not edit C/AL code for it.**
   Read `configProblems[]` or run `calcheck doctor --format json`, fix `calconfig.json`, or ask the user.
5. Re-run until exit `0`. Use `--timeout 600` for unattended runs and `--require-config` so a missing
   `calconfig.json` fails instead of falling back to exploration mode.

Text output (`calcheck check`) gives one line per finding, `file(line,column): severity ID: message`
(one-based), which is also convenient for agents that prefer plain text.

### Fast feedback on large projects

A full check of a 5000-object export takes tens of seconds. Run one full `calcheck check` at the
start of a session; afterwards `calcheck check --files <changed files>` checks only those files and
resolves references from the declaration cache. Before handing over, run a full check once more.

### Rules for editing exports

* Keep the code page (`sources.encoding`, normally CP850) and CRLF line endings. Never re-save an
  export as UTF-8; calcheck reports UTF-8 files with `CAL0008` because C/SIDE would garble umlauts.
* Do not change `cal.ruleset.json`, `analysis.baseline`, `analysis.preset` or `build.*` to make a
  check pass unless the user asks for it.
* `coverage.status: "partial"` and `CAL9xxx` infos are analysis limits, not code defects. Do not
  rewrite code to make them disappear.
* `CAL0102` (warning) means "object not in the analysed files". It is not a reason to create the
  object; ask the user or declare it under `platform.objects` if the user confirms it exists.

## Instructions to paste

`AGENTS.md`, `CLAUDE.md` or `.github/copilot-instructions.md` of the C/AL repository:

```markdown
## C/AL checks (C/AL Workbench)
- The C/AL objects are C/SIDE text exports (code page CP850, CRLF). Never convert them to UTF-8.
- After every change run `calcheck check --files <changed files> --format json --require-config`;
  before finishing run `calcheck check --format json --require-config` for the whole project.
- Exit 1: fix the reported errors (ranges are zero-based). Exit 2/3/4: configuration or tool
  problem — do not change C/AL code for it; run `calcheck doctor` and report to the user.
- Warnings (CAL0102 objects outside the export, CAL0008 encoding) and CAL9xxx infos do not block.
- calcheck is not the C/SIDE compiler: say "calcheck found no errors", never "it compiles".
```

### GitHub Copilot CLI

Allow the command for the session, e.g. `copilot --allow-tool 'shell(calcheck:*)'`, and add the
instructions above to `.github/copilot-instructions.md`. A reviewer agent can run the same command
and fail its review on exit `1`.

### Claude Code

Add the instructions to `CLAUDE.md`. To run checks without prompts, allow `Bash(calcheck:*)` in
`.claude/settings.json`.

## Language server for agents (optional)

`node <extension>/dist/server.js --stdio` speaks LSP. Useful requests besides the standard ones:

| Request | Parameters | Result |
|---|---|---|
| `calWorkbench/reanalyze` | none or `{ "wait": true }` | Waits for the analysis; returns per project `{ root, snapshotId, coverage }`. |
| `calWorkbench/reanalyze` | `{ "wait": false }` | Returns at once with `{ status: "started", projects }`; the end is announced by the notification `calWorkbench/analysisFinished` `{ root, snapshotId, durationMs, coverage, summary }`. |
| `calWorkbench/status` | none | `{ toolVersion, projects: [{ root, running, snapshotId, coverage, summary }] }` |

Diagnostics are published under the URI spelling the client used when it opened the document, so a
file is never reported twice. For a gate, prefer the CLI: its result is one consistent snapshot.

## CI

```yaml
- run: calcheck check --format json --timeout 900 > calcheck.json
```

The job fails on exit `1` (findings) and `2`–`4` (infrastructure). Symbol packages and the cache
contain source names and signatures: keep `.calpackages/` and `.calbuild/` out of published artifacts.
