# Releasegates 1.0 (Plan §11)

Stand: 25.11.2026, Version **0.1.0 Preview**. Ergebnis: **keine 1.0-Freigabe.** Die offenen Gates sind
unten benannt; bis sie erfüllt sind, bleibt der Status „Preview“ in README, Extension und CLI.

| # | Gate | Status | Nachweis / was fehlt |
|---|---|---|---|
| 1 | Kein NAV-Client, keine Datenbank, kein Netzwerk im Analysebetrieb | erfüllt | Kern ohne Netzwerkzugriffe; CLI läuft als Einzeldatei ohne `node_modules` (S10, `scripts/release.mjs`) |
| 2 | Alle RTC-Profile mit dokumentiertem Kernumfang **getestet** | **offen (Blocker)** | alle Profile `experimental`, nur synthetische Fixtures – [Matrix](../compatibility/matrix.md) |
| 3 | CP850 korrekt geöffnet, analysiert, ohne unbemerkten Datenverlust bearbeitbar | teilweise | Kern und Speichern-Warnung getestet (S00/S02); Öffnen in echtem VS Code nur in E2E-Suite, nicht ausgeführt |
| 4 | Eine Datei pro Objekt, vorhandene Ordnerstruktur | erfüllt | S02-Tests (`s02-project-discovery.test.ts`) |
| 5 | F1-Paketerstellung, Status, Fortschritt, Abbruch, Abschlussmeldung real | teilweise | implementiert, Logik getestet; Lauf in echter VS-Code-Instanz offen (E2E) |
| 6 | Atomare, inkrementelle, deterministische Pakete; stale ≠ partial | erfüllt | `packages.test.ts`, S07-CLI-Tests |
| 7 | Syntax-, Referenz-, Typprüfungen, Coverage transparent | erfüllt (Kernumfang) | S04/S05-Tests, Abdeckung in CLI, Bericht, Übersicht |
| 8 | Eigene Cops mit Regeln/Schweregraden inkl. None/Hidden | erfüllt | S06, [cops.md](../rules/cops.md) |
| 9 | Live-Diagnosen; CLI und Task-Terminal gleiche Ergebnisse | erfüllt (LSP/CLI), Task nur typgeprüft | `lsp-rules.test.ts`, `lsp-services.test.ts`; Task im E2E |
| 10 | Completion, Hover, Definition | erfüllt | S08, `lsp-services.test.ts`, `lsp.test.ts` |
| 11 | CLI unabhängig, JSON-Vertrag und Exitcodes getestet | erfüllt | `cli.test.ts`, `s07-cli.test.ts` |
| 12 | Copilot-CLI-/Claude-Code-Rezepte nachvollzogen oder als ungetestet markiert; kein MCP | erfüllt (als ungetestet markiert) | [agents.md](../agents.md) |
| 13 | Onboarding ohne JSON, Projektübersicht, Einstellungen auffindbar | erfüllt (Logik), Sichtprüfung offen | S09 |
| 14 | Keine ungefragten Quellen-, Task-, Encodingänderungen | erfüllt | Vorschau/Zustimmung (S02, S09), Tests für tasks.json; Quellen werden nie geschrieben |
| 15 | Keine Compiler-Äquivalenz oder ausführbaren Artefakte behauptet | erfüllt | README-Produktgrenze, `verification: local-static-analysis` im Bericht |
| 16 | Tests, Benchmarks, Matrix, Lizenzprüfung | teilweise | 189 Tests, Benchmarks synthetisch ([benchmarks](../benchmarks/)), Matrix aktuell, Abhängigkeitslizenzen geprüft ([Notices](../../THIRD-PARTY-NOTICES.md)); **Projektlizenz noch nicht entschieden**, kein repräsentativer Workspace gemessen |

## Offene Blocker für 1.0
1. **Echte Exportfixtures** je Profil (rechtmäßig, anonymisiert, mit Provenienz).
2. **VS-Code-E2E** in CI oder auf einem Entwicklerrechner ausführen (Einrichtung → Pakete → Fehler → Problems → Definition → Korrektur → Build; Übersicht in Light/Dark/High-Contrast).
3. **Projektlizenz** festlegen (`LICENSE`, `license` in allen package.json).
4. **Repräsentativer Workspace** für Kaltbuild-Zeit und Speicherbudget (§9.3).

## Releaseartefakte erzeugen
```bash
npm ci && npm run build && npm test
node scripts/release.mjs          # artifacts/<version>/: calcheck-<version>.cjs, cal-workbench-<version>.vsix,
                                  # THIRD-PARTY-NOTICES.md, SHA256SUMS, release.json
```
Nichts wird veröffentlicht oder hochgeladen. `node scripts/release.mjs --check` (auch in `npm test`)
prüft Lizenzen der gebündelten Pakete, Aktualität der Notices und gleiche Versionen in allen Paketen.
