# S01 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22.23.5 → **53/53 Tests bestanden** (`npm test`).

| Fall | Editor (LSP) | CLI | Nachweis |
|---|---|---|---|
| B1 gültiger Zugriff, Definition → Feld | erfüllt | erfüllt (Exit 0) | `lsp.test.ts`, `cli.test.ts`, `s01-vertical-slice.test.ts` |
| B2 ungültiger Feldname, gleicher Fehler/gleiche Position | erfüllt (`CAL0101`, Zeile 36, Zeichen 20, 0-basiert) | erfüllt (`(37,21)` 1-basiert, JSON 0-basiert) | dto. |
| B3 Korrektur entfernt Diagnose | erfüllt | erfüllt | dto. |
| B4 kein hartcodierter Name | – | erfüllt | `s01-vertical-slice.test.ts` |
| B5 fehlende Tabelle ohne Folgefehler | – | erfüllt | dto. |
| B6 Pakete atomar, deterministisch, stale | Befehl implementiert | erfüllt | `packages.test.ts`, `cli.test.ts` |
| B7 fremde Verzeichnisse geschützt | – | erfüllt (Exit 3) | `packages.test.ts`, `cli.test.ts` |
| B8 Overlay vs. Datenträger | erfüllt | erfüllt | `s01-vertical-slice.test.ts`, `lsp.test.ts` |
| F1-Paketerstellung in echter VS-Code-Instanz | **ausstehend (CI)** | – | `packages/vscode/test-e2e/suite.cjs` |

Der Language-Server-Test startet den gebündelten Server als eigenen Prozess über stdio und spricht LSP – also dieselbe Schnittstelle, die VS Code nutzt. Die UI-Teile (F1-Befehl, Fortschrittsdialog, Sprachzuordnung, CP850 im Editor) sind erst mit dem CI-E2E-Lauf nachgewiesen.

## Coverage des Fixtures
`partial`: 1 Page nur nach Identität, 3 Option-Zugriffe `::` ungeprüft. Keine Extraktionslücken, keine unaufgelösten Namen.

## Kompatibilitätsstatus
Unverändert `planned` für alle Profile (nur synthetische Fixtures).
