# Verarbeitungstiefe je Objektart (LNG-012)

Stand: S03. „Deklarationen“ = Zeilen als typisierte Elemente extrahiert, statische Objektverweise geprüft.

| Objektart | Profile | Struktur | Deklarationen | Code gebunden | Grenzen |
|---|---|---|---|---|---|
| Table | alle | ja | Felder, Schlüssel, Properties, globale Variablen, Prozeduren | ja | `CalcFormula`, `TableRelation` ungebunden (gezählt) |
| Codeunit | alle | ja | Properties, Variablen, Prozeduren, Event-Attribute | ja | Event-Attribute vor NAV 2016 → CAL0012 |
| Page | alle | ja | Controls, Actions, Parts; `SourceTable`, `CardPageID`, `RunObject`, `PagePartID` | nein (S04) | `SourceExpr`, `RunPageLink`, `SubPageLink` ungebunden |
| Report (RTC, `DATASET`) | NAV 2013+ (2009 R2: siehe Classic) | ja | DataItems, Columns, Request-Page, Labels | nein (S04) | RDLC/Word-Layout nur Payload |
| Report (Classic, `DATAITEMS`/`SECTIONS`) | NAV 2009 | ja | DataItems, Sections, Section-Controls, Request-Form | nein | Layoutsemantik nicht modelliert |
| XMLport | alle | ja | Knoten (Element/Attribut, Text/Table/Field), Request-Page | nein | `SourceField` ungebunden |
| Query | NAV 2013+ | ja | DataItems, Columns, Filter | nein | `DataSource`, `DataItemLink` ungebunden |
| MenuSuite | alle | ja | Knoten, `RunObjectType`/`RunObjectID` | – | – |
| Form | NAV 2009 | ja | Controls (Classic-Aufbau), `SourceTable`, `RunObject` | nein | `MENUITEMS` nur strukturell; Clientsemantik nicht modelliert |
| Dataport | NAV 2009 | ja | DataItems, Felder | nein | Clientsemantik nicht modelliert |

Alle Angaben sind mit synthetischen Fixtures belegt, nicht mit echten Exporten (siehe [Matrix](matrix.md)).
