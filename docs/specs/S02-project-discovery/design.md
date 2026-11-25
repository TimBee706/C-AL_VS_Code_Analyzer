# S02 — Design

## Core
- `engine/config.ts`: `loadConfig` entfernt ein BOM, merkt sich `rawText` und bei JSON-Syntaxfehlern
  `syntaxErrorOffset`. `locateConfigProblem(text, path)` sucht die Schlüsselkette des Problems im Text,
  damit CAL0007 auf der richtigen Zeile steht (fällt auf Dateianfang zurück).
- `engine/discover.ts`: Unterverzeichnisse mit eigener `calconfig.json` werden übersprungen und als
  `nestedProjects` zurückgegeben (WS-012).
- `engine/analyze.ts`: `encodingDiagnostics` prüft Datenträger-Bytes auf UTF-8-Muster (CAL0008) und
  Overlays auf nicht kodierbare Zeichen (CAL0006, max. 20 je Datei). `configDiagnostics` erzeugt
  CAL0007 auf `calconfig.json`.
- `source-model/encoding.ts`: `findUnencodable`, `detectUtf8Suspicion`.

## CLI
Konfigurationsprobleme: Text auf stderr im Format `calconfig.json(Zeile,Spalte): error CAL0007: …`,
JSON auf stdout mit `configProblems[]` (0-basierte Ranges), Exit 2.

## Language Server
`class Project` je Wurzel: eigener Analyse-Snapshot, eigene Overlays (nur Dokumente, deren innerstes
Projekt dieses ist), eigene Generationszählung und Diagnosemenge. `refreshProjects()` läuft bei
Initialisierung, Workspace-Ordner-Änderungen und `calconfig.json`-Dateiereignissen. Definition/Hover
fragen das innerste Projekt der Datei.

## VS Code
- Beim Öffnen: Hinweis einmal je Ordner, wenn `files.encoding` ≠ `cp850`; Button setzt die
  Ordner-Einstellung (WorkspaceFolder-Ziel, keine globale Änderung).
- `onWillSaveTextDocument`: Warnung bei nicht speicherbaren Zeichen (kein Veto möglich).
- Workspace-Ordner-Änderungen starten den Client neu.
