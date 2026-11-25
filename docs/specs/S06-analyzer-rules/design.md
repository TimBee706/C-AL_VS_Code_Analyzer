# S06 — Design

## Katalog (`analyzers/rules.ts`)
`COP_RULES` mit Metadaten und Aktion je Preset; `CORE_RULES` aus `diagnostics.ts`.
`coreActionAllowed()` erlaubt bei Core-Regeln nur gleiche oder höhere Schwere (CAL9xxx auch `Hidden`).

## Ruleset (`engine/ruleset.ts`)
`loadRuleset()` wird von `loadConfig()` aufgerufen, wenn `analysis.ruleset` gesetzt ist. Fehler am
Verweis (URL, außerhalb, fehlt) landen in `loaded.problems` (Ort `analysis.ruleset` in calconfig.json),
Fehler im Inhalt in `ruleset.problems` mit Offsets. Die gültigen Regeln gehen in den Konfigurations-Hash
und damit in die Snapshot-ID.

`ruleCatalog(settings, ruleset)` liefert je Regel `effectiveAction` und `source`
(`product`/`preset`/`ruleset`/`analyzer-disabled`) – dieselbe Funktion nutzen Analyse, CLI und Editor.

## Cops (`analyzers/cops.ts`)
`runCops()` arbeitet auf dem geparsten Objekt: Prozeduren und Trigger aus allen Sektionen,
Namenssuche (Wortgrenzen, gequotet, Groß-/Kleinschreibung egal) im Rumpf bzw. Objekttext.
CC0002 meldet nur Bedingungen ohne Aufrufe, Member, Scope- und Indexzugriffe und ohne Prozedur- oder
Systemfunktionsnamen.

## Analyse (`engine/analyze.ts`)
Nach der Bindung: Cops für aktive Regeln ausführen, dann `applyRuleActions()` auf alle Dateidiagnosen
(`None` entfernt, sonst Schwere aus der Aktion; Core-Regeln ohne Ruleset-Eintrag bleiben unverändert).
Ruleset-Probleme werden als CAL0007 auf der Ruleset-Datei ausgegeben. `ProjectAnalysis.rules` enthält den Katalog.

## CLI / LSP / VS Code
- `calcheck rules [<id>]` (Text/JSON). Ungültiges Ruleset → `tool-error`, Exit 2.
- LSP: `codeActionProvider` mit „Configure rule …“ → Clientbefehl `calWorkbench.configureRule`.
- VS Code: Befehle schreiben `calconfig.json`/`cal.ruleset.json` (2-Space-JSON), Watcher `**/*.ruleset.json`,
  Schema `schemas/cal.ruleset.schema.json` (generiert mit `scripts/build-ruleset-schema.mjs`, per Test geprüft).
