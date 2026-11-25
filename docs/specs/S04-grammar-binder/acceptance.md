# S04 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22 → **108/108 Tests bestanden** (`npm test`).

| Abnahmekriterium (Plan S04) | Ergebnis | Nachweis |
|---|---|---|
| Jeder unterstützte Grammatikzweig mit Test | erfüllt: 21 Knotenarten, 19 Operatoren in einem Objekt, parst fehlerfrei und bindet | `s04-binder.test.ts` „grammar branches“ |
| Shadowing | erfüllt: Local vor Feld, WITH vor Local, Parameter vor Global | dto. „scopes, shadowing …“ |
| Quoted identifiers | erfüllt: Leerzeichen, Klammern, Groß-/Kleinschreibung, gequotet ≠ Built-in | dto. |
| Keine globale Blockade durch lokalen Syntaxfehler | erfüllt: Fehler bleibt im Trigger, andere Trigger und Dateien werden gebunden | dto. |
| Dynamisch Unbekanntes bleibt unbekannt | erfüllt: RecordRef/FieldRef/Variant/DotNet ohne Fehler, gezählt | dto. |
| Kontexte je Objektart | erfüllt für Page, Report (RTC/Classic), XMLport | dto. |
| Symbolnavigation und Referenzgraph | erfüllt in Core und über echten LSP-Prozess | `s04-binder.test.ts`, `lsp-navigation.test.ts` |

Einschränkungen: Vorrangregeln sind nicht gegen C/SIDE verglichen; Fixtures sind synthetisch.
Kompatibilitätsstatus: Sprache bleibt `planned`/unverändert, bis echte Exporte vorliegen.
