# S08 — Design

## Scopes aus dem Binder
`bind()` liefert zusätzlich `scopes: CodeScope[]` – je Trigger und Prozedur der Quelltextbereich
(`start`, `end`), die sichtbaren Variablen in Auflösungsreihenfolge (implizit, Parameter,
Rückgabevariable, Locals), der implizite Datensatz und der Prozedurname. Sprachdienste suchen den
innersten Scope am Cursor (`scopeAt`) und nutzen damit dieselbe Sichtbarkeit wie die Diagnosen.

## `LanguageServices` (core, `engine/language-services.ts`)
- `completions(fa, offset) → { items, context, receiver? }`, `context` ∈ `names`, `members`,
  `option-members`, `objects`, `unknown-receiver`, `none`. Der Kontext wird textuell vor dem Cursor
  erkannt (`X::`, `X.Y::`, `X.`), der Receiver über die Scope-Variablen, Globals und impliziten
  Felder typisiert. Fehlender Typ → `unknown-receiver` mit leerer Liste.
- `signature(fa, offset)`: Rückwärtssuche nach der offenen Klammer (Strings/Kommentare/verschachtelte
  Klammern übersprungen), Kommazählung für den aktiven Parameter; nur Benutzerprozeduren.
- `semanticTokens(fa)`: aus `bind.references`, sortiert, ohne Überlappung.
- `foldingRanges(fa)`: Objekt, Abschnitte, Prozeduren, Zeilen-/Feldblöcke, Triggerwerte.

## LSP
- Neue Capabilities: `completionProvider` (Trigger `.` und `:`), `signatureHelpProvider` (`(`, `,`),
  `semanticTokensProvider` (full, Legende aus dem Kern), `foldingRangeProvider`.
- Jede Anfrage ruft `ensureFresh()`: Ist ein Debounce-Timer offen oder weicht ein Dokumenttext vom
  analysierten Overlay ab, wird sofort analysiert. Antworten verwenden nie Offsets eines alten Texts.
- `publishDiagnostics` sendet `version` des Dokuments, für das die Analyse lief. Ein Generationszähler
  verwirft Ergebnisse älterer Läufe.

## Trade-offs
- Vollanalyse pro Änderung statt Abhängigkeitsgraph: einfach und korrekt; auf 509 synthetischen
  Dateien ~110–140 ms. Ein echter repräsentativer Workspace fehlt noch – erst damit wird entschieden,
  ob inkrementelle Verbraucheranalyse nötig ist (§9.3).
- Completion-Kontext textuell statt aus einem fehlertoleranten Teil-AST: robust bei halbfertigem
  Code (`Cust.` ohne Semikolon), deckt aber keine verschachtelten Ausdrücke als Receiver ab
  (`GetCust().`, `a[i].`) – dort `unknown-receiver`, nie geratene Member.
