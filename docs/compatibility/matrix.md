# Kompatibilitätsmatrix RTC-Profile

Stand: 25.11.2026 (S00/S01). Statuswerte nach Plan §3.2: `planned` · `experimental` · `tested` · `verified`.
Ein Status wird nur mit dokumentierten Fixtures/Tests angehoben.

| Profil | Exportstruktur | Sprache | Built-ins | Trigger | Properties | Fixtures |
|---|---|---|---|---|---|---|
| NAV 2009 | planned | planned | planned | planned | planned | keine – **Blocker** |
| NAV 2009 SP1 | planned | planned | planned | planned | planned | keine – **Blocker** |
| NAV 2009 R2 | planned | planned | planned | planned | planned | keine – **Blocker** |
| NAV 2013 | planned | planned | planned | planned | planned | keine – **Blocker** |
| NAV 2013 R2 | planned | planned | planned | planned | planned | keine – **Blocker** |
| NAV 2015 | planned | planned | planned | planned | planned | keine – **Blocker** |
| NAV 2016 | planned | planned | planned | planned | planned | keine – **Blocker** |
| NAV 2017 | planned | planned | planned | planned | planned | keine – **Blocker** |
| NAV 2018 | planned | planned | planned | planned | planned | nur synthetisch (`s01-basic`) |

## Profilübergreifend implementiert (noch keinem Profil als `tested` zugeordnet)
- Äußeres Objektformat: Kopf, `OBJECT-PROPERTIES`, `PROPERTIES`, `FIELDS`, `KEYS`, `FIELDGROUPS`, `CODE`; übrige Abschnitte strukturell erhalten; `RDLDATA`/`WORDLAYOUT` als Payload.
- C/AL: Deklarationen mit `@`-IDs, Typen inkl. `TEMPORARY`, `ARRAY`, Option-Literal, `TextConst`, DotNet/Automation; alle Anweisungen; Ausdrücke mit Vorrang; Fehlererholung.
- Semantik: Feld-/Methoden-/Prozedurzugriff auf Record- und Codeunit-Variablen, Feldargumente von Built-ins, `WITH`, implizites `Rec`/`xRec`, `LOCAL`-Sichtbarkeit, fehlende Objekte.

## Warum noch `planned`
Kein Profil hat bisher echte Exportfixtures. Die synthetischen Dateien folgen dem bekannten NAV-2013+-Format, sind aber nicht gegen eine echte Exportausgabe verglichen. Siehe [Exportdialekte](export-dialects.md).
