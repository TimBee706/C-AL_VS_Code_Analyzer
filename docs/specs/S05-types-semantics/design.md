# S05 — Design

## Plattformmodell (`platform-model/builtins.ts`, `baseline-0.3`)
- `RECORD_METHOD_ARITY`: `[min, max]` je Record-Methode, `Infinity` für variadische Listen.
- `OBJECT_VARIABLE_METHODS`: bekannte Methoden von Page/Form/Report/XMLport/Query/Dataport-Variablen
  (nicht abschließend; Unbekanntes ist Coverage, kein Fehler).

## Binder (`binder/binder.ts`)
- `visit()` umhüllt `visitExpression()`: Ein Bezeichner oder Member, der eine Prozedur bzw. Record-Methode
  ohne Klammern nennt, ist ein Aufruf ohne Argumente und wird auf Arity geprüft (C/AL kennt keine
  Funktionsreferenzen). Als Callee eines `call` wird `visitExpression()` direkt verwendet.
- `checkArity()` (CAL0105) für Benutzerprozeduren und `RECORD_METHOD_ARITY`; `isAssignable()` für `VAR` (CAL0106).
- `checkLiteralAssignment()` vergleicht nur Literale mit dem Zieltyp (CAL0108) und Text-/Code-Längen (CAL0109).
- Scope `Scope.procedure = { name, hasReturn }` für CAL0110.
- `index`: Dimensionen gegen `TypeRef.dimensions`, nicht indizierbare einfache Typen und Records (CAL0111).
- `X::Member`: Option-Mitglieder aus `OptionString` bzw. Option-Variablen (CAL0107); sonst gezählte Grenze.
- `objectVariableMember()`: Prozeduren des Zielobjekts (inkl. CAL0104 für `LOCAL`), sonst `OBJECT_VARIABLE_METHODS`, sonst CAL9001.
- `bindTableRelation()`: nur die einfachen Formen; bindet Tabelle/Feld, erzeugt Referenzen, zählt als gebundene Property.

Unbekannte Typen (`kind: 'unknown'`) unterdrücken jede Folgeprüfung (keine Kaskaden).

## Profil-Gates (`engine/analyze.ts`)
`collectTypeRefs()` sammelt alle deklarierten Typen (Globals, Parameter, Rückgaben, Locals von
Prozeduren und Triggern in allen Sektionen, Array-Elementtypen); `typeGate()` liefert die CAL0013-Meldung.
`[TryFunction]` wird an Prozedurattributen geprüft. Wie CAL0011/CAL0012 nur mit bestätigtem Profil.
