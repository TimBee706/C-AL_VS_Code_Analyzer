# S07 — Design

## Einrichtung (`engine/setup.ts`)
`detectObjectFolders()` und `proposeConfig()` sind aus der Extension in den Kern gewandert; Editor
(*Projekt einrichten*) und `calcheck init` schlagen dieselbe Konfiguration vor. `.` steht für Exporte
direkt im Projektstamm (`*.txt`). `init` schreibt mit `wx` (nie überschreiben) und ändert keine
VS-Code-Einstellungen; das bleibt dem Editorbefehl vorbehalten.

## doctor
Prüfungen `node`, `project`, `config`, `profile`, `ruleset`, `sources`, `encoding` (Stichprobe von bis zu
200 Dateien auf UTF-8-Muster), `packages` (Status und Writer-Lock), `write-access`. Status je Prüfung
`ok`/`warning`/`error`; Exit 2 bei mindestens einem `error`, sonst 0. Analysiert keinen Code.

## watch — NDJSON-Protokoll `calcheck-watch/1`
Eine Zeile pro Ereignis, jedes mit `schema`, `time` (ISO 8601) und `event`:

| event | Felder |
|---|---|
| `started` | `root`, `toolVersion` |
| `result` | `run` (ab 1), `exitCode` (wie `check`), `result` (vollständiges Build-Ergebnis §7.4) |
| `error` | `run`, `exitCode` (2), `kind` (`configuration` mit `problems[]` oder `internal` mit `message`) |
| `stopped` | `runs` |

Dateiänderungen (rekursives `fs.watch`) werden 300 ms entprellt; Paket-, Build-, `.git`- und
`node_modules`-Ordner sind ausgenommen. Eine Änderung während eines Laufs bricht ihn ab und startet neu.
Die Konfiguration wird je Lauf neu gelesen. Ctrl+C/SIGTERM beendet mit `stopped` und Exit 0.

## Timeout
`--timeout <s>` bricht über denselben `AbortController` wie Ctrl+C ab; Ergebnis `status: "cancelled"`,
`reason: "timeout"`, Exit 4. Bereits veröffentlichte Pakete bleiben unverändert (PKG-006).

## Taskprovider (VS Code)
`CustomExecution` mit Pseudoterminal ruft den Kern im Prozess auf und gibt das CLI-Textformat
(`formatTextDiagnostic`, gemeinsam mit dem CLI) aus; der Problem-Matcher `$calcheck` liest es.
Taskdefinition `{ "type": "calcheck", "command": "check" | "build", "warningsAsErrors"?, "strictCoverage"? }`.
`build` ist in der Gruppe *Build*, aber nie `isDefault`.
