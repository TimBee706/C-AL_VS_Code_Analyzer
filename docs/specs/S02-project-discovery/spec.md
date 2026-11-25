# S02 — Projekterkennung und Quellmodell

Status: implementiert (Preview). Basis: S01.

## Ziel
Ein Workspace kann mehrere C/AL-Projekte enthalten. Jedes Projekt wird zuverlässig erkannt, ist von
anderen isoliert, reagiert auf Dateiänderungen und schützt CP850-Quellen vor stillen Kodierungsfehlern.

## Anforderungen
| ID | Anforderung |
|---|---|
| WS-001 | Ein Projekt ist ein Verzeichnis mit `calconfig.json`; ohne Datei läuft die CLI im Erkundungsmodus (Profil nicht bestätigt). |
| WS-002 | Dateien werden über `sources.include`/`exclude` gefunden; Symlinks werden nicht verfolgt und gemeldet. |
| WS-003 | Genau ein Objekt pro Datei; mehrere Objekte → CAL0002, keines wird indiziert. |
| WS-004 | Doppelte Identität `(Typ, ID)` → CAL0004 an allen Fundstellen; Auflösung macht den Fehler sofort weg. |
| WS-005 | Umbenennen eines Objekts (Name im Header) aktualisiert Index und Referenzen ohne Neustart. |
| WS-006 | Gelöschte oder umbenannte Dateien verschwinden aus dem Index; deren Diagnosen werden gelöscht. |
| WS-007 | CRLF, LF, CR und Tabs ergeben identische Positionen (0-basiert, UTF-16, Ende exklusiv). |
| WS-008 | Editortext mit nicht in CP850 speicherbaren Zeichen → CAL0006-Warnung; vor dem Speichern Warnung in VS Code. |
| WS-009 | Verdacht auf UTF-8-Neuspeicherung → CAL0008 (Heuristik, Warnung). |
| WS-010 | Ungültige `calconfig.json` → CAL0007 an der betroffenen Stelle der Datei, CLI Exit 2, nie als Quellfehler. |
| WS-011 | Multi-Root: je Workspace-Ordner mit `calconfig.json` ein isolierter Projektkontext; gleiche Objekt-IDs vermischen sich nicht. |
| WS-012 | Verschachtelte Projekte gehören nicht zum äußeren Projekt; Entfernen der `calconfig.json` beendet das Projekt und löscht dessen Diagnosen. |

## Nicht-Ziele
- Quelldateien werden nie automatisch geändert oder umkodiert.
- VS Code erlaubt kein Abbrechen eines Speichervorgangs; WS-008 kann nur warnen.
