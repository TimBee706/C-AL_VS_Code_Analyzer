# S08 — Sprachdienste und inkrementeller LSP

Status: implementiert (Preview). Basis: S07.

## Ziel
Der Editor hilft beim Schreiben von C/AL: Vervollständigung, Signaturhilfe, semantische Hervorhebung
und Faltung arbeiten auf dem ungespeicherten Text, Diagnosen kommen nie rückwärts an, und nach dem
Speichern meldet der Editor dasselbe wie `calcheck`.

## Anforderungen (IDs aus dem Plan)
| ID | Umsetzung in S08 |
|---|---|
| UX-003 | Overlays (ungespeicherte Texte) seit S01; neu: Diagnosen tragen die Dokumentversion, ältere Läufe überschreiben nie neuere (Generationszähler); Anfragen warten nicht auf den Debounce, sondern analysieren sofort den aktuellen Text. |
| UX-004 | Semantische Tokens (`class`, `property`, `variable`, `parameter`, `function`, `method`, `enumMember`; Modifier `defaultLibrary` für Built-ins) aus den Binder-Referenzen. Standard-Tokentypen, keine fest verdrahteten Farben – das Theme entscheidet. |
| UX-005 | Completion: sichtbare Locals, Parameter, Rückgabevariable, Globals, Prozeduren, implizite Datensatzfelder (Tabellen-/Datenelementtrigger, `Rec`/`xRec`, `CurrReport`), Built-in-Funktionen, Schlüsselwörter; Member von Record-/Objektvariablen; Optionswerte nach `::`; Objektnamen nach `DATABASE::` usw. Unbekannter Receiver → leere Liste (`unknown-receiver`), keine geratenen Member. In Strings, Kommentaren und außerhalb von Code nichts. |
| UX-006 | Hover unverändert seit S01/S04 (Typ, Signatur, Objektidentität, Hinweis bei Unsicherheit). |
| UX-007 | Definition und Referenzen unverändert seit S01/S04, projektgebunden (Multi-Root-Test). |
| UX-008 | Neu: Signaturhilfe für Benutzerprozeduren (auch über Codeunit-Variablen) mit aktivem Parameter; Faltung für Objekt, Abschnitte, Prozeduren, Trigger. Outline und Referenzsuche seit S04. |
| §9.3 | Latenzmessung `scripts/bench-lsp.mjs` mit dokumentierter Hardware und Workspacegröße (synthetisch). |

## Verhalten (Given/When/Then)
- Given eine Codeunit mit ungespeicherter neuer lokaler Variable, When Completion im selben Trigger, Then die Variable ist mit ihrem Typ enthalten.
- Given `Cust.` mit `Cust : Record 50000`, When Completion, Then Felder (Namen mit Leerzeichen als `"…"` eingefügt), Tabellenprozeduren und Recordmethoden.
- Given `NotDeclared.`, When Completion, Then keine Einträge.
- Given `GetName(`, When Signaturhilfe, Then `GetName(CustomerNo : Code[20]) : Text[50]`, aktiver Parameter 0. Für Built-ins keine Signatur (Arität ist bekannt, Parametertypen nicht modelliert).
- Given schnelle aufeinanderfolgende Änderungen, When die Analyse fertig ist, Then die zuletzt veröffentlichten Diagnosen tragen die letzte Version.
- Given eine gespeicherte Datei, When CLI `check` und Live-Diagnose verglichen werden, Then sind sie gleich.

## Nicht-Ziele
- Rename, Vollformatierung (laut Plan nach 1.0).
- Signaturhilfe mit Parametertypen für Built-in-Funktionen (Built-in-Katalog kennt nur Aritäten).
- Inkrementelle Analyse nur betroffener Verbraucher: jede Änderung analysiert das Projekt neu, unveränderte Dateien kommen aus dem Parse-Cache. Messung siehe acceptance.md.
- Light/Dark/High-Contrast-Prüfung der Hervorhebung in einer echten VS-Code-Instanz (S09/S10, braucht E2E).
