# Using calcheck from AI agents (Copilot CLI, Claude Code)

Status: recipe documented; **not yet replayed end-to-end with Copilot CLI or Claude Code** (CLI-010, DoD).

The CLI needs no VS Code, no NAV installation and no network. It reads only files on disk — never unsaved editor buffers.

## Safe loop

1. `node packages/cli/dist/main.js check --project <root> --format json`
2. Exit code `2`, `3` or `4` → infrastructure/configuration problem. **Do not edit C/AL sources** to fix it; fix `calconfig.json`, paths or locks.
3. Exit code `1` → read `diagnostics[]`: `file`, `range` (zero-based, UTF-16, end exclusive), `id`, `message`. Edit only the referenced ranges. Keep CP850 encoding and CRLF line endings; never re-save exports as UTF-8.
4. Re-run step 1 until exit `0`. `coverage.status = partial` is normal in this preview; `--strict-coverage` makes it a failing gate.

Diagnostics with `category: "coverage"` are analysis boundaries, not defects in the code.
