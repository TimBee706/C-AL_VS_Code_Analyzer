# S07 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22 → **151/151 Tests bestanden** (`npm test`).

| Abnahmekriterium (Plan S07) | Ergebnis | Nachweis |
|---|---|---|
| Frischer Workspace ohne VS Code vollständig analysierbar | erfüllt: `init --dry-run` → `init` → `build` auf einem Exportordner ohne Konfiguration | `s07-cli.test.ts` „sets up and builds a fresh workspace …“ |
| JSON stdout sauber | erfüllt: gesamtes stdout ist ein JSON-Dokument; `watch` schreibt je Zeile ein vollständiges Ereignis | `s07-cli.test.ts`, `cli.test.ts` |
| Warnung vs Fehler vs Infrastruktur unterscheidbar | erfüllt: 0 / 1 / 2, `--warnings-as-errors` → 1, Timeout → 4 mit `reason` | `s07-cli.test.ts` „exit codes …“ |
| Vollständiger Rebuild löscht nur eigene Artefakte | erfüllt (seit S01): fremde Dateien im Paketordner → Exit 3 | `cli.test.ts` „rebuild only removes tool-owned output“ |
| Pakete nach Quelldateilöschung nicht stale-vertrauenswürdig | erfüllt: Status `stale` mit Grund; `check` meldet CAL0102 aus den Quellen | `s07-cli.test.ts` „package hardening“ |

Offen: Taskprovider ist typgeprüft, aber nicht in einer VS-Code-Instanz ausgeführt (CI blockiert);
Agentenrezepte nicht real in Claude Code/Copilot CLI nachgespielt.
