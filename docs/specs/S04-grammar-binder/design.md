# S04 — Design

## Binder (`binder/binder.ts`)
- `bind()` läuft für alle Objektarten: Objektverweise → `CODE` (Typen, Prozeduren) → Objekt-`PROPERTIES`-Trigger
  → `REQUESTPAGE`/`REQUESTFORM`-Properties → Felder/Schlüssel (Table) → Elemente (Trigger und `SourceExpr`).
- `buildObjectImplicits()` legt je Objektart die impliziten Variablen an (ADR-0004), einschließlich
  DataItem-Records (Report/Dataport) und XMLport-Knoten. `newScope()` startet jeden Scope mit ihnen.
- `objectRecordCtx()` / `elementRecordCtx()` bestimmen den impliziten Record: Table → sich selbst,
  Page/Form → `SourceTable`, Report/Dataport-Elemente → eigener bzw. nächster umschließender DataItem
  (im `DATASET` über die Einrückung).
- `bindSourceExpr()` parst den Wert mit `parseStandaloneExpression()` (neu im C/AL-Parser) und bindet ihn;
  gebundene Properties werden von `unanalysedProperties` abgezogen (`coverage.boundProperties`).
- Scope-Ausdrücke: `OBJECT_NAMESPACES` (Plattformmodell) erkennt `TYP::Name`; sonst wird die linke Seite gebunden.
- Trigger-Scopes tragen den Offset im Symbol (`trigger:ONVALIDATE@1234`), damit gleichnamige Locals
  verschiedener Trigger getrennt bleiben.

## Exportparser
Property-Namen dürfen `::` enthalten (XMLport-Trigger `Export::OnAfterGetRecord`).

## Referenzgraph (`engine/references.ts`)
- `targetKey()` = `symbolId` des Ziels (Feld, Prozedur, Variable, Objekt); Built-ins gehören nicht dazu.
- `findReferences(analysis, target, includeDeclaration)` sammelt alle gebundenen Referenzen projektweit.
- `referencingObjects(analysis, object)` liefert eingehende Kanten auf Objektebene.

## Language Server
- `textDocument/references`: Ziel an der Cursorposition – Referenz oder Deklaration (auch Locals, sobald sie verwendet werden).
- `textDocument/documentSymbol`: Objekt mit Feldern, globalen Variablen, Prozeduren und benannten Elementen.
