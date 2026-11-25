# S02 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22 → **73/73 Tests bestanden** (`npm test`).

| Fall | Ergebnis | Nachweis |
|---|---|---|
| Doppelte Objekt-ID, danach aufgelöst | erfüllt | `s02-project-discovery.test.ts` |
| Objekt umbenannt → Referenzen aktualisiert | erfüllt | dto. |
| CP850-Sonderzeichen (ÄÖÜß) Roundtrip, nicht speicherbare Zeichen → CAL0006 | erfüllt | dto. |
| UTF-8-Verdacht → CAL0008 | erfüllt | dto. |
| CRLF/LF/Tabs gleiche Positionen | erfüllt | dto. |
| Datei gelöscht → aus Index, Diagnosen gelöscht, Referenz → CAL0102 | erfüllt | dto., `lsp-multiroot.test.ts` |
| Keine Quelldatei verändert (Hash vor/nach Analyse und Build) | erfüllt | dto. |
| Verständliche Konfigurationsfehler mit Position, Exit 2 | erfüllt | `config.test.ts`, `cli.test.ts`, `lsp-multiroot.test.ts` |
| Multi-Root, gleiche IDs, Definition bleibt im eigenen Projekt | erfüllt | `lsp-multiroot.test.ts` |
| Verschachtelte Projekte ausgeschlossen | erfüllt | `s02-project-discovery.test.ts` |
| `calconfig.json` entfernt → Diagnosen gelöscht | erfüllt | `lsp-multiroot.test.ts` |
| Kodierungshinweis/Speicherwarnung in echter VS-Code-Instanz | **ausstehend (CI)** | – |

Einschränkung: VS Code kann das Speichern nicht verhindern; WS-008 warnt nur.
Kompatibilitätsstatus: unverändert `planned` (nur synthetische Fixtures).
