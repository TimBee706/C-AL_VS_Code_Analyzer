# Verarbeitungstiefe je Objektart (LNG-012)

Stand: S05. Implizite Kontexte je Objektart: [ADR-0004](../adr/0004-name-resolution-s01.md). „Deklarationen“ = Zeilen als typisierte Elemente extrahiert, statische Objektverweise geprüft.

| Objektart | Profile | Struktur | Deklarationen | Code gebunden | Grenzen |
|---|---|---|---|---|---|
| Table | alle | ja | Felder, Schlüssel, Properties, globale Variablen, Prozeduren | ja | `CalcFormula` und bedingte/gefilterte `TableRelation` ungebunden (gezählt); einfache `TableRelation` (`Tabelle`, `Tabelle.Feld`) gebunden (S05) |
| Codeunit | alle | ja | Properties, Variablen, Prozeduren, Event-Attribute | ja | Event-Attribute vor NAV 2016 → CAL0012 |
| Page | alle | ja | Controls, Actions, Parts; `SourceTable`, `CardPageID`, `RunObject`, `PagePartID` | ja (S04), inkl. `SourceExpr` | `RunPageLink`, `SubPageLink` ungebunden; `CurrPage`-Mitglieder unbekannt |
| Report (RTC, `DATASET`) | NAV 2013+ (2009 R2: siehe Classic) | ja | DataItems, Columns, Request-Page, Labels | ja (S04), inkl. `SourceExpr` | RDLC/Word-Layout nur Payload |
| Report (Classic, `DATAITEMS`/`SECTIONS`) | NAV 2009 | ja | DataItems, Sections, Section-Controls, Request-Form | ja (S04) | Layoutsemantik nicht modelliert |
| XMLport | alle | ja | Knoten (Element/Attribut, Text/Table/Field), Request-Page | ja (S04) | `SourceField` ungebunden |
| Query | NAV 2013+ | ja | DataItems, Columns, Filter | ja (S04) | `DataSource`, `DataItemLink` ungebunden |
| MenuSuite | alle | ja | Knoten, `RunObjectType`/`RunObjectID` | – | – |
| Form | NAV 2009 | ja | Controls (Classic-Aufbau), `SourceTable`, `RunObject` | ja (S04) | `MENUITEMS` wie Controls (Trigger gebunden, seit 0.3.1); Clientsemantik nicht modelliert |
| Dataport | NAV 2009 | ja | DataItems, Felder | ja (S04) | Clientsemantik nicht modelliert |

Alle Angaben sind mit synthetischen Fixtures belegt, nicht mit echten Exporten (siehe [Matrix](matrix.md)).
