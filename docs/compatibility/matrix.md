# Kompatibilitätsmatrix

Stand: 13.12.2026 (Version 0.3.10 Preview). Statuswerte nach Plan §3.2: `planned` · `experimental` ·
`tested` · `verified`. Ein Status wird nur mit dokumentierten Fixtures/Tests angehoben.

**Kein Profil ist `tested` oder `verified`.** Alle Funktionsbereiche sind implementiert und mit
synthetischen Fixtures getestet, aber es gibt keine rechtmäßig verwendbaren echten Exporte, gegen die
das Verhalten verglichen wurde. Nach dem Risikoregister des Plans (§12) wird ein Profil ohne solche
Fixtures nicht als getestet ausgegeben – das ist der zentrale **Releaseblocker** für 1.0.

| Profil | Exportstruktur | Sprache | Built-ins | Trigger | Properties | Profilgates getestet | Fixtures |
|---|---|---|---|---|---|---|---|
| Navision 4.0 / 4.0 SP3 | experimental | experimental | experimental | experimental | experimental | Page, Query, DotNet gesperrt; Form/Dataport erlaubt | synthetisch (`s03-nav2009-classic`); erste Rückmeldungen aus einem echten 4.0-SP3-Projekt (5270 Objekte) in 0.2 eingearbeitet, aber keine Fixtures |
| NAV 5.0 / 5.0 SP1 | experimental | experimental | experimental | experimental | experimental | wie Navision 4.0 | synthetisch (`s03-nav2009-classic`) |
| NAV 2009 | experimental | experimental | experimental | experimental | experimental | wie NAV 2009 SP1 (kein eigener Test) | synthetisch (`s03-nav2009-classic`) |
| NAV 2009 SP1 | experimental | experimental | experimental | experimental | experimental | DotNet gesperrt | synthetisch (`s03-nav2009-classic`) |
| NAV 2009 R2 | experimental | experimental | experimental | experimental | experimental | DotNet, Query gesperrt, Form/Dataport erlaubt | synthetisch (`s03-nav2009-classic`, eigenes Profil im Fixture) |
| NAV 2013 | experimental | experimental | experimental | experimental | experimental | Query erlaubt | synthetisch (`s03-object-types`) |
| NAV 2013 R2 | experimental | experimental | experimental | experimental | experimental | wie NAV 2013 (kein eigener Test) | synthetisch (`s03-object-types`) |
| NAV 2015 | experimental | experimental | experimental | experimental | experimental | [TryFunction] gesperrt | synthetisch (`s03-object-types`) |
| NAV 2016 | experimental | experimental | experimental | experimental | experimental | Events, [TryFunction] erlaubt; Notification gesperrt | synthetisch (`s03-object-types`) |
| NAV 2017 | experimental | experimental | experimental | experimental | experimental | Notification erlaubt | synthetisch (`s03-object-types`) |
| NAV 2018 | experimental | experimental | experimental | experimental | experimental | Form/Dataport gesperrt | synthetisch (`s01-basic`, `s03-object-types`) |

## Was „experimental“ hier konkret abdeckt
- **Exportstruktur** (S01–S03): Kopf, `OBJECT-PROPERTIES`, `PROPERTIES`, `FIELDS`, `KEYS`, `FIELDGROUPS`, `CODE`, alle Objektarten inkl. klassischer Forms/Dataports/Sections; `RDLDATA`/`WORDLAYOUT` als Payload. Details: [object-types.md](object-types.md), [export-dialects.md](export-dialects.md).
- **Sprache** (S04–S05): vollständiger C/AL-Parser mit Fehlererholung und Analysegrenzen gegen Tiefe/Länge (S10-Fuzzing), Binder mit `WITH`, Shadowing, `LOCAL`, Typprüfungen CAL0105–CAL0111.
- **Built-ins** (S05): Katalog `baseline-0.3` mit Aritäten für Record-, Objekt- und globale Funktionen; Parametertypen nicht modelliert (keine Signaturhilfe für Built-ins).
- **Trigger** (S04): implizites `Rec`/`xRec`, Datenelement-Records, `CurrReport`, Request-Page/-Form.
- **Properties** (S03, S05, 0.2): statische Objektverweise (SourceTable, RunObject, LookupFormID, …), `TableRelation` mit `WHERE`-Filtern und `IF … ELSE`-Ketten; nicht verstandene Relationen bleiben Analysegrenze. Systemtabellen (Ids ab 2000000000) sind bekannt, ihre Felder aber nicht modelliert.

## Bekannte Grenzen (profilübergreifend)
- Keine Buildnummern-Feinheiten: `target.build` wird gespeichert, verändert aber noch kein Verhalten.
- DotNet/Automation: Member werden nicht geprüft (CAL9003).
- Methoden komplexer einfacher Typen (BigText, File, InStream, …) noch nicht modelliert (zählt als nicht unterstützte Konstrukte in der Abdeckung).
- Keine Differentialtests gegen den Microsoft-Compiler; das Werkzeug behauptet keine Compiler-Äquivalenz.

## Was zum Anheben auf `tested` fehlt
Je Profil mindestens ein rechtmäßig verwendbarer, anonymisierter Export (Tabelle, Codeunit, Page/Form,
Report) mit dokumentierter Provenienz unter `fixtures/real/<profil>/` und Golden-Erwartungen für
Symbole und Diagnosen. Die Testinfrastruktur dafür besteht (`scripts/build-fixtures.mjs`, Golden-Tests
in `fixtures.test.ts`); es fehlen nur die Eingaben.
