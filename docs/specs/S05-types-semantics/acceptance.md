# S05 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22 → **125/125 Tests bestanden** (`npm test`).

| Abnahmekriterium (Plan S05) | Ergebnis | Nachweis |
|---|---|---|
| Positiv-/Negativtests je Regel | erfüllt für CAL0105–CAL0111, CAL0013, TableRelation (CAL0101/CAL0102) | `s05-types.test.ts` |
| Typkaskaden unterdrückt | erfüllt: DotNet-/unbekannte Mitglieder ohne Fehler, keine Arity-Prüfung auf unbekannten Typen | dto. „does not cascade …“ |
| Unsupported-/External-Coverage korrekt | erfüllt: S01-Slice jetzt vollständig im unterstützten Umfang (0 Grenzen), S03-Fixtures weiterhin `partial` mit gezählten Grenzen; `--strict-coverage` entsprechend | `s01-vertical-slice.test.ts`, `cli.test.ts` |
| Report-/Form-/Page-Kontexte nicht als Codeunit | erfüllt: `CurrReport` in einer Codeunit bleibt unbekannt (CAL9001), Page-Variablen nutzen Page-Methoden | `s05-types.test.ts` |

Die synthetischen Fixtures (`s01-basic`, `s03-object-types`, `s03-nav2009-classic`) melden mit den
neuen Prüfungen 0 Fehler und 0 Warnungen.

Einschränkungen: Arity-Tabelle und Profil-Gates sind dokumentationsbasiert, nicht gegen C/SIDE geprüft.
Kompatibilitätsstatus „builtins“/„language“ bleibt unverändert, bis echte Exporte vorliegen.
