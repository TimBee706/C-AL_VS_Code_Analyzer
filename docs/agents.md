# Using calcheck from AI agents (Copilot CLI, Claude Code)

Status: recipes documented and the CLI behaviour they rely on is covered by tests
(`packages/cli/test/*.test.ts`); **not yet replayed end-to-end inside Copilot CLI or Claude Code** (CLI-010, DoD).
There are no built-in agent commands: agents call the same `calcheck` CLI as people and CI.

The CLI needs no VS Code, no NAV installation and no network. It reads only files on disk — never
unsaved editor buffers — and never modifies C/AL sources.

## Commands an agent needs

| Command | Purpose | Writes |
|---|---|---|
| `calcheck doctor --format json` | environment/config/encoding/package health | nothing |
| `calcheck init --target NAV2018 --dry-run --format json` | propose `calconfig.json` for a fresh export folder | nothing (`--dry-run`) |
| `calcheck check --format json` | analyse; the main loop command | nothing |
| `calcheck build --format json` | check + symbol packages + `.calbuild/report.json` | tool-owned folders only |
| `calcheck rules --format json` | rule catalogue with effective actions | nothing |
| `calcheck watch --format json` | NDJSON events per re-check (long-running; for humans/CI dashboards, rarely for agents) | nothing |

(`node packages/cli/dist/main.js` in a source checkout; `calcheck` once installed.)

## Safe loop

1. Run `calcheck check --project <root> --format json`. Parse **stdout as one JSON document**; logs go to stderr.
2. Exit code `2` (configuration/I/O/tool), `3` (blocked policy action) or `4` (cancelled/timeout) →
   infrastructure problem. **Do not edit C/AL sources** to fix it. Read `configProblems[]`, fix
   `calconfig.json` / `cal.ruleset.json`, paths or locks, or ask the user. `calcheck doctor` explains most cases.
3. Exit code `1` → read `diagnostics[]` with `severity: "error"` (or warnings, if `--warnings-as-errors`
   was used): `file`, `range` (zero-based, UTF-16, end exclusive), `id`, `message`, `helpUri`.
   Edit only the referenced ranges.
4. Keep the files' encoding (CP850) and CRLF line endings; never re-save exports as UTF-8. If a tool
   cannot write CP850, stop and tell the user instead of converting the file.
5. Re-run step 1 until exit `0`. Warnings alone give exit `0`.
6. `coverage.status: "partial"` is normal in this preview and not a defect: diagnostics with
   `category: "coverage"` (CAL9xxx) are analysis boundaries. Do not "fix" code to make them go away.
   Only `--strict-coverage` turns partial coverage into a failing gate.
7. Never change `cal.ruleset.json`, `analysis.preset` or `build.warningsAsErrors` to make a check pass
   unless the user asked for it. Core rules cannot be lowered anyway (ANA-008).

Use `--timeout <seconds>` in unattended runs; a timeout is exit `4` with `status: "cancelled"`,
`reason: "timeout"` and never a success.

## Claude Code

Add to the repository's `CLAUDE.md` (adapt the path):

```markdown
## C/AL checks
- After changing files under Objects/, run `node packages/cli/dist/main.js check --project . --format json`.
- Exit 1: fix the reported diagnostics (zero-based ranges). Exit 2/3/4: configuration or tool problem —
  do not change C/AL code for it; run `calcheck doctor` and report.
- C/AL exports are CP850 with CRLF. Never convert them to UTF-8.
- coverage "partial" and CAL9xxx infos are analysis limits, not bugs.
```

## GitHub Copilot CLI

Add the same rules to `.github/copilot-instructions.md`, and allow the CLI command for the session,
for example `copilot --allow-tool 'shell(node packages/cli/dist/main.js:*)'`. Copilot then runs the
safe loop above; there is no Copilot-specific integration.

## CI

```yaml
- run: node packages/cli/dist/main.js build --project . --format json --timeout 600 > calcheck.json
```

The job fails on exit `1` (findings) and `2`–`4` (infrastructure); `calcheck.json` is the result
document (§7.4). Symbol packages contain source names and signatures: keep `.calpackages/` and
`.calbuild/` out of artifacts that are published.
