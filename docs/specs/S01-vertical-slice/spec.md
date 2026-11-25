# S01 — Früher vertikaler Durchstich: Spezifikation

Anforderungen: WS-001–WS-005, PKG-001 (Erstellen, Neuerstellen, Status), PKG-002, PKG-003, PKG-005, PKG-006, PKG-008–PKG-012, LNG-001, LNG-002, LNG-004, LNG-007 (Felder/Objekte), LNG-009 (Feldargumente), LNG-016, ANA-001, CLI-001 (`check`, `symbols`, `build`, `rebuild`), CLI-002, CLI-004, CLI-005, CLI-007, CLI-008, CLI-011, UX-001 (Teilmenge), UX-002, UX-004 (TextMate), UX-006, UX-007, UX-009, UX-012, UX-013, J1, J3

## Verhalten
- Projekt = Ordner mit `calconfig.json`; ohne Datei läuft das CLI im Explorationsmodus (Profil unbestätigt, Coverage `partial`).
- Ein gemeinsamer Kern liefert CLI, Language Server und Extension identische Diagnosen.
- Table und Codeunit werden gebunden: Feld-, Prozedur- und Methodenzugriffe auf Record-/Codeunit-Variablen, Feldargumente von `SETRANGE`/`TESTFIELD`/…, `WITH`, implizites `Rec`/`xRec`.
- F1 `C/AL: Symbolpakete erstellen` / `… neu erstellen` / `Symbolstatus anzeigen` arbeiten real mit Fortschritt, Abbruch und Abschlussmeldung aus echten Zählwerten.
- `C/AL: Projekt einrichten` fragt Profil und Encoding, zeigt eine Vorschau und schreibt erst nach Zustimmung.
- Definition und Hover für gebundene Referenzen.

## Nichtziele
Pages/Reports/XMLports semantisch (nur Identität), Typprüfung (S05), Cops (S06), `init`/`doctor`/`watch`/`rules` (S07), Completion (S08), Projektübersicht und Taskprovider (S09), Multi-root-Auswahl (S02).

## Abnahmefälle (Plan §10.2)
- **B1** Given Tabelle mit Feld und Codeunit mit Recordvariable, When Feldzugriff gültig, Then navigiert Definition zum Feld und das CLI meldet keinen Fehler.
- **B2** When Feldname absichtlich ungültig, Then derselbe echte Fehler `CAL0101` mit passender Position in Editor und CLI.
- **B3** When Fehler korrigiert, Then verschwindet die Diagnose.
- **B4** Given Umbenennung des Felds in der Tabelle, Then werden alte Zugriffe ungültig (kein hartcodierter Name).
- **B5** Given fehlende Tabelle, Then genau ein `CAL0102` und keine Folgefehler.
- **B6** When F1 Symbolpakete erstellt, Then entstehen Manifest + Generation atomar; zweiter Lauf ist deterministisch; Änderungen machen den Stand `stale`.
- **B7** Given unbekanntes Zielverzeichnis mit fremden Dateien, Then wird weder geschrieben noch gelöscht (Exit 3).
- **B8** Given ungespeicherte Änderung im Editor, Then analysiert der Server das Overlay, das CLI aber nur die Datei auf dem Datenträger.
