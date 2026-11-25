# S08 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22 → **169/169 Tests bestanden** (`npm test`), Typecheck sauber.

| Abnahmekriterium (Plan S08) | Ergebnis | Nachweis |
|---|---|---|
| Verpflichtende 1.0-Sprachfeatures auf profilübergreifenden Fixtures | erfüllt für Completion, Signaturhilfe, semantische Tokens, Faltung (NAV2018 und NAV2009 R2 klassisch: Bericht-Datenelement, Tabellenfeldtrigger); Hover, Definition, Referenzen, Outline seit S01/S04 | `s08-language-services.test.ts`, `lsp-navigation.test.ts`, `lsp.test.ts` |
| Completion nutzt ungespeicherte Änderungen | erfüllt: lokale Variable nur im Editortext wird angeboten, Core und über LSP | `s08-language-services.test.ts`, `lsp-services.test.ts` |
| Keine unberechtigte Sicherheit bei unbekanntem Receiver | erfüllt: `unknown-receiver`, leere Liste; nichts in Strings/Kommentaren | `s08-language-services.test.ts` |
| Keine rückwärts eintreffenden Diagnosen | erfüllt: nach sechs schnellen Änderungen trägt die letzte Veröffentlichung die letzte Version, danach kommt nichts Älteres | `lsp-services.test.ts` |
| CLI/LSP-Parität nach Speichern | erfüllt (Diagnosen samt Positionen gleich); Regelseverities seit S06 | `lsp-services.test.ts`, `lsp-rules.test.ts` |

## Latenz (§9.3, synthetisch)
`node scripts/bench-lsp.mjs --copies 500 --runs 50` → [`docs/benchmarks/s08-lsp-latency.json`](../../benchmarks/s08-lsp-latency.json).
Xeon 2,1 GHz, 4 Kerne, Node 22, 509 Dateien / 1,46 MB, NAV2018:

| Messung | p50 | p95 |
|---|---|---|
| Kaltstart bis erste Diagnosen | 501 ms (einmalig) | – |
| Completion (Analyse aktuell) | 0,6 ms | 1,7 ms |
| Hover / Definition / Signaturhilfe / Tokens | ≤ 0,3 ms | ≤ 0,5 ms |
| Completion direkt nach einer Änderung (Neuanalyse) | 110 ms | 138 ms |

Ziele des Plans (Completion/Hover < 200 ms, Definition < 300 ms) auf diesem synthetischen Workspace
eingehalten. Ausreißer der ersten Completion (~350 ms) entsteht, weil sie auf die noch laufende
Analyse nach `didOpen` wartet. **Kein Leistungsnachweis für reale Projekte**: es fehlt ein
repräsentativer anonymisierter RTC-Workspace.

## Offen
- Messung auf echtem Workspace; danach Entscheidung über inkrementelle Verbraucheranalyse.
- Themeprüfung der semantischen Tokens in VS Code (E2E; CI derzeit durch GitHub-Abrechnung blockiert).
- Completion für verschachtelte Receiver (`a[i].`, Funktionsergebnisse) liefert bewusst nichts.
