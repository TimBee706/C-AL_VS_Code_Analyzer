# S06 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22 → **142/142 Tests bestanden** (`npm test`).

| Abnahmekriterium (Plan S06) | Ergebnis | Nachweis |
|---|---|---|
| Dieselbe Regel auf Error/Warning/Info/Hidden/None setzbar | erfüllt (CC0001 mit allen fünf Aktionen) | `s06-rules.test.ts` „maps each action …“ |
| Wirkung live und in der CLI identisch | erfüllt: gleiche IDs, Schweren und Positionen über echten LSP-Prozess und `calcheck`; Neuanalyse nach Ruleset-Änderung | `lsp-rules.test.ts` |
| Deaktivierter Stylecop lässt Corefehler bestehen | erfüllt für `enabled: false` und leere `analyzers` | `s06-rules.test.ts` „disabled cops keep core errors“ |
| Unbekannte IDs schlagen verständlich fehl | erfüllt: Meldung mit Position, Hinweis auf `calcheck rules`, Exit 2 | `s06-rules.test.ts`, `lsp-rules.test.ts` |
| Kein ungeprüftes AL-Regel-Branding | erfüllt: eigene IDs, Test gegen `AA`-Präfixe | `s06-rules.test.ts` |

Die synthetischen Fixtures erzeugen keine Cop-Meldungen. Der Editor-Teil (Befehle) ist typgeprüft,
die E2E-Ausführung in VS Code steht aus (CI blockiert).
