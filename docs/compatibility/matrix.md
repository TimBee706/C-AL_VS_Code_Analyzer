# Kompatibilitätsmatrix RTC-Profile

Stand: 25.11.2026 (S03). Statuswerte nach Plan §3.2: `planned` · `experimental` · `tested` · `verified`.
Ein Status wird nur mit dokumentierten Fixtures/Tests angehoben.

| Profil | Exportstruktur | Sprache | Built-ins | Trigger | Properties | Fixtures |
|---|---|---|---|---|---|---|
| NAV 2009 | experimental | planned | planned | planned | planned | nur synthetisch (`s03-nav2009-classic`) – **Blocker** |
| NAV 2009 SP1 | experimental | planned | planned | planned | planned | nur synthetisch (`s03-nav2009-classic`) – **Blocker** |
| NAV 2009 R2 | experimental | planned | planned | planned | planned | nur synthetisch (`s03-nav2009-classic`) – **Blocker** |
| NAV 2013 | experimental | planned | planned | planned | planned | nur synthetisch (`s03-object-types`) – **Blocker** |
| NAV 2013 R2 | experimental | planned | planned | planned | planned | nur synthetisch (`s03-object-types`) – **Blocker** |
| NAV 2015 | experimental | planned | planned | planned | planned | nur synthetisch (`s03-object-types`) – **Blocker** |
| NAV 2016 | experimental | planned | planned | planned | planned | nur synthetisch (`s03-object-types`) – **Blocker** |
| NAV 2017 | experimental | planned | planned | planned | planned | nur synthetisch (`s03-object-types`) – **Blocker** |
| NAV 2018 | experimental | planned | planned | planned | planned | nur synthetisch (`s01-basic`, `s03-object-types`) – **Blocker** |

## Profilübergreifend implementiert (noch keinem Profil als `tested` zugeordnet)
- Äußeres Objektformat: Kopf, `OBJECT-PROPERTIES`, `PROPERTIES`, `FIELDS`, `KEYS`, `FIELDGROUPS`, `CODE`; `RDLDATA`/`WORDLAYOUT` als Payload.
- Alle Objektarten (S03): Controls, Actions, DataItems, Columns, XMLport-Knoten, Query-Elemente, MenuSuite-Knoten, Labels, Request-Pages/-Forms, klassische Sections; Verarbeitungstiefe in [object-types.md](object-types.md).
- Profilgates: Objektarten je Profil (CAL0011), Events ab NAV 2016 (CAL0012).
- C/AL: Deklarationen mit `@`-IDs, Typen inkl. `TEMPORARY`, `ARRAY`, Option-Literal, `TextConst`, DotNet/Automation; alle Anweisungen; Ausdrücke mit Vorrang; Fehlererholung.
- Semantik: Feld-/Methoden-/Prozedurzugriff auf Record- und Codeunit-Variablen, Feldargumente von Built-ins, `WITH`, implizites `Rec`/`xRec`, `LOCAL`-Sichtbarkeit, fehlende Objekte.

## Warum nicht `tested`
`experimental` bei der Exportstruktur heißt: der Parser deckt die Objektarten des Profils ab, belegt mit synthetischen Fixtures. Kein Profil hat bisher echte Exportfixtures. Die synthetischen Dateien folgen dem bekannten NAV-2013+-Format, sind aber nicht gegen eine echte Exportausgabe verglichen. Siehe [Exportdialekte](export-dialects.md).
