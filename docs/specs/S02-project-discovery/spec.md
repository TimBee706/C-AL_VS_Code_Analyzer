# S02 — Projekterkennung und Quellmodell

Status: implementiert (Preview). Basis: S01.

## Ziel
Ein Workspace kann mehrere C/AL-Projekte enthalten. Jedes Projekt wird zuverlässig erkannt, ist von
anderen isoliert, reagiert auf Dateiänderungen und schützt CP850-Quellen vor stillen Kodierungsfehlern.

## Anforderungen (IDs aus dem Plan, §WS)
| ID | Umsetzung in S02 |
|---|---|
| WS-001 | Rekursive Suche über `sources.include`/`exclude` (case-insensitiv); Ordnernamen tragen keine Identität. |
| WS-002 | Identität `(Typ, ID)` aus dem Inhalt; gleiche ID bei Tabelle und Codeunit koexistiert; ID-Änderung im Header ändert die Identität. |
| WS-003 | Genau ein Objekt pro Datei; mehrere → CAL0002, keines → CAL0003 (aus S01). |
| WS-004 | Doppelte Identität → CAL0004 an allen Fundstellen, unabhängig von Datei- und Objektnamen. |
| WS-005 | `.git/`, `node_modules/`, `.calpackages/`, `.calbuild/` immer ausgeschlossen; Symlinks werden nicht verfolgt. Verzeichnisse mit eigener `calconfig.json` gehören nicht zum äußeren Projekt. |
| WS-006 | CP850 explizit dekodiert; Rohbytes, Text, Zeilenabbildung und Hash getrennt; nie umkodiert. |
| WS-007 | UTF-8-Verdacht nur als Heuristik-Warnung CAL0008; die Dekodierung bleibt CP850, keine automatische Korrektur. |
| WS-008 | VS Code: Hinweis je Ordner, wenn `files.encoding` ≠ `cp850`; Button setzt die Ordner-Einstellung. Verifikation in echter VS-Code-Instanz steht aus (CI). |
| WS-009 | CRLF/LF/Tabs/Umlaute/ß: identische Positionen, keine Normalisierung, Quelle unverändert (Hash geprüft). |
| WS-010 | Nicht in CP850 speicherbare Zeichen im Editor → CAL0006 live und Warnung vor dem Speichern. Kein Ersetzen durch `?`. |
| WS-011 | Multi-Root: je Workspace-Ordner mit `calconfig.json` ein isolierter Projektkontext; gleiche IDs vermischen sich nicht; Definition bleibt im eigenen Projekt. |
| WS-012 | Anlegen, Ändern, Umbenennen, Löschen invalidieren den Index; Diagnosen verschwundener Dateien werden gelöscht; Entfernen der `calconfig.json` beendet das Projekt. |

Zusätzlich: ungültige `calconfig.json` → CAL0007 an der betroffenen Stelle der Datei, CLI Exit 2 (CLI-005).

## Nicht-Ziele
- Quelldateien werden nie automatisch geändert oder umkodiert.
- VS Code erlaubt kein Abbrechen eines Speichervorgangs; WS-010 kann nur warnen.
- Explizite Projektauswahl (WS-011, „Projekt explizit auswählbar“) folgt mit dem Projekt-Statusbereich in einem späteren Abschnitt.
