# S04 — C/AL-Grammatik und Binder

Status: implementiert (Preview). Basis: S03.

## Ziel
Code in allen Objektarten wird gebunden – mit den impliziten Kontexten der jeweiligen Objektart –,
Navigation funktioniert in beide Richtungen (Definition, alle Referenzen, Gliederung), und lokale
Fehler oder dynamische Typen führen nie zu falschen Folgefehlern.

## Anforderungen (IDs aus dem Plan)
| ID | Umsetzung in S04 |
|---|---|
| LNG-003 | Jeder unterstützte Anweisungs- und Ausdruckszweig ist getestet (inkl. `+=`-Operatoren, `IN`, Mengen, Bereiche, Datum/Zeit-Literale, `ASSERTERROR`). |
| LNG-004 | Fallunabhängige Auflösung, gequotete Namen mit Leerzeichen/Klammern; gequotete Namen sind nie Built-ins. |
| LNG-005 | Scopes: Objekt-, Prozedur-, Trigger-, Parameter- und lokale Scopes; implizite Variablen je Objektart (ADR-0004). Gleichnamige Locals in verschiedenen Triggern sind verschiedene Symbole. |
| LNG-006 | `WITH` vor Locals, Locals vor Feldern des impliziten Records, Parameter vor Globals – durch Tests festgeschrieben, nicht gegen C/SIDE verglichen. |
| LNG-007 | Statische Objektverweise `TYP::"Name"` und `DATABASE::Tabelle` geprüft; Objekttyp-Namensräume (`CODEUNIT.RUN`) nicht als unbekannte Namen gemeldet. |
| LNG-011 | `SourceExpr` wird als Ausdruck im Kontext des Elements gebunden; nicht parsbare Werte bleiben gezählte Grenze. |
| LNG-015 | `RecordRef`, `FieldRef`, `Variant`, DotNet, Automation und Client-Objekte (`CurrPage`, `CurrReport`, …) bleiben unbekannt, ohne Fehler, gezählt. |
| LNG-016 | Syntaxfehler in einem Trigger verhindern weder die Bindung anderer Trigger noch anderer Dateien. |

Editor: „Alle Referenzen suchen“ und Gliederung (Outline) für alle Objektarten.

## Nicht-Ziele
- Typprüfung von Zuweisungen, Argumenten, Rückgaben, Option-Mitgliedern (S05).
- Bindung weiterer Ausdrucks-Properties (`CalcFormula`, `TableRelation`, Links/Views) (S05).
- Mitglieder von Client-Objekten und komplexen einfachen Typen.
