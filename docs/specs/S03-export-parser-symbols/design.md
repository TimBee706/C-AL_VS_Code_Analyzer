# S03 — Design

## Exportparser
- Scanner (`export-parser/parser.ts`) bleibt generisch: Abschnitte, Zeilen, Properties, Payloads.
  Neu: positionale Spalten schützen `[...]` (GUIDs wie `[{8E…}]` enthalten `}`), eingebettete
  Zeilenblöcke `ActionList=ACTIONS { }` / `MenuItems=MENUITEMS { }` werden als Abschnitt an der
  Property gehalten, `FIELDS`/`KEYS` sind nur auf Objektebene Tabellendefinitionen (Dataport-Felder
  liegen verschachtelt in DataItems).
- Interpretation (`export-parser/elements.ts`) je `(Objektart, Abschnitt)`:

| Objektart: Abschnitt | Zeilenaufbau | Element |
|---|---|---|
| Page: CONTROLS, ACTIONS | `Id ; Einrückung ; Typ ; Properties` | control / action |
| Form: CONTROLS; Report-Sections: CONTROLS; REQUESTFORM | `Id ; Typ ; X ; Y ; Breite ; Höhe ; Properties` | control / requestControl |
| Report: DATASET; Query: ELEMENTS | `Id ; Einrückung ; Typ ; Name ; Properties` | dataItem / column / queryElement |
| XMLport: ELEMENTS | `[{GUID}] ; Einrückung ; Knotenname ; Knotentyp ; Quelltyp ; Properties` | xmlNode |
| MenuSuite: MENUNODES | `Knotentyp ; [{GUID}] ; Properties` | menuNode |
| Report: LABELS | `Id ; Name ; Properties` | label |
| Report/Dataport (classic): DATAITEMS | Zeile mit `PROPERTIES { }` und `SECTIONS { }` bzw. `FIELDS { }` | dataItem / reportSection / column |
| Report/XMLport: REQUESTPAGE | `PROPERTIES { }` + `CONTROLS` im Page-Aufbau | requestControl |

  Ein Abschnitt wird nur dann zu `declarations`, wenn **jede** Zeile passt. Leere Abschnitte gelten
  als vollständig. Form-`MENUITEMS` bleiben mangels verifiziertem Aufbau `structural-only`.
- `ExportParseResult.unanalysedProperties` zählt Ausdrucks-Properties (Liste in `EXPRESSION_PROPERTIES`).

## Symbole
- `ObjectSymbol.elements: ElementSymbol[]` mit Art, Typ, Id, Einrückung, Name, Abschnittspfad, Position
  und optionalem `objectRef`.
- `symbols/object-refs.ts` liest eindeutige statische Verweise: `SourceTable`, `DataItemTable`,
  `RunObject`, `PagePartID`, `CardPageID` (Id oder Name), `LookupPageID`/`DrillDownPageID`,
  `LookupFormID`/`DrillDownFormID`, `TableNo`, MenuSuite `RunObjectType` + `RunObjectID`.
- Extraktion `partial`, sobald ein Abschnitt `structural-only` bleibt; die frühere Regel „nur Table und
  Codeunit vollständig“ entfällt.
- Paketschema 2, Plattformmodell `baseline-0.2` (alte Pakete werden `stale`).

## Binder
- Für alle Objektarten: statische Objektverweise → Navigation oder CAL0102 an der Property-Wertstelle.
- Für Nicht-Table/Codeunit: deklarierte Typen in `CODE` werden geprüft; CAL9002 nur, wenn das Objekt
  tatsächlich Trigger- oder Prozedurcode hat.

## Plattformmodell
`TargetProfile.objectTypes` je Generation; `events` ab NAV 2016. Prüfungen in `analyze.ts`
(`profileDiagnostics`) nur mit bestätigtem Profil.

## Parse-Cache
`ParseCache` (Schlüssel: Modellversion, Kodierung, Inhaltshash). Der Language Server hält einen Cache je
Projekt; nach jedem vollständigen Lauf werden nicht mehr genutzte Einträge entfernt.
