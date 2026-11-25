# S03 — Exportparser und Symbole über den RTC-Zielumfang

Status: implementiert (Preview), nur synthetisch belegt. Basis: S02.

## Ziel
Alle Objektarten, die in Exporten der RTC-Profile NAV 2009 bis NAV 2018 vorkommen, werden strukturell
gelesen. Ihre Deklarationen (Controls, Actions, DataItems, Columns, XMLport-Knoten, Query-Elemente,
MenuSuite-Knoten, Labels) stehen als Symbole bereit; statische Objektverweise werden geprüft. Was nicht
analysiert wird, bleibt erhalten und wird einzeln gezählt.

## Anforderungen (IDs aus dem Plan)
| ID | Umsetzung in S03 |
|---|---|
| LNG-001 | Äußeres Format und eingebetteter Code getrennt; Controls, DataItems, Elements, MenuNodes, Request-Pages/-Forms, Labels und eingebettete `ActionList=ACTIONS { }` werden je Objektart interpretiert, nicht übersprungen. |
| LNG-002 | Unbekannte Abschnitte und Zeilen, die nicht zum erwarteten Aufbau passen, bleiben als `structural-only` erhalten und zählen als Analysegrenze. Nichts wird geraten. |
| LNG-011 | Ausdrucks-Properties (`SourceExpr`, `SourceField`, `CalcFormula`, `TableRelation`, `DataItemLink`, `DataItemTableView`, `RunPageLink`, `SubPageLink`, `DataSource`, …) werden einzeln als ungebunden gezählt. |
| LNG-012 | Table, Codeunit, Page, Form, Report, XMLport, MenuSuite, Dataport und Query werden verarbeitet; Verarbeitungstiefe je Art in [object-types.md](../../compatibility/object-types.md). |
| LNG-013 | `RDLDATA`/`WORDLAYOUT` bleiben Payload-Regionen und werden nicht als C/AL gelesen. |
| LNG-014 | Event-Attribute (`EventSubscriber`, `Integration`, `Business`) nur ab NAV 2016; sonst Warnung CAL0012. |
| WS-003 | Mehrere Objekte pro Datei weiterhin CAL0002 (unverändert, getestet). |
| PKG-003 | Symbolpaket enthält jetzt Elemente mit Objektverweisen; Paketschema 2. |
| PKG-005 | Objektverweise werden erst nach dem Sammeln aller Deklarationen gebunden. |
| PKG-006 | Gleichzeitige Paketläufe und Abbruch während der Bindung hinterlassen einen konsistenten Stand. |
| PKG-007 | Inhaltsadressierter Parse-Cache: unveränderte Dateien werden im Editor nicht neu geparst. |
| PKG-009 | Objekte mit `structural-only`-Abschnitten sind `partial`; abhängige Prüfungen behandeln sie als unbekannt. |

Profilprüfung: Mit bestätigtem Profil meldet CAL0011, wenn eine Objektart dort nicht existiert
(Form/Dataport ab NAV 2013, Query vor NAV 2013). Im Erkundungsmodus gibt es keine Profilprüfungen.

## Nicht-Ziele
- Bindung und Typprüfung von Trigger- und Prozedurcode außerhalb von Table und Codeunit (S04).
- Bindung von `SourceExpr` und anderen Ausdrucks-Properties (S04/S05).
- Clientabhängige Semantik von Forms und Dataports.
- Layoutvalidierung von RDLC/Word.
