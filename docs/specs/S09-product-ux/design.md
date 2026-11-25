# S09 — Design

## Datenmodell der Übersicht (core, `engine/overview.ts`)
`projectOverview(root, { trusted })` liest nur Dateien (Konfiguration, Ruleset, Quellinventar,
Paketmanifest, `.calbuild/report.json`) und analysiert keinen Code – die Übersicht öffnet schnell und
funktioniert auch ohne Vertrauen. `limitations[]` hat feste IDs; die Extension übersetzt sie, die
englische Meldung ist Rückfall und trägt bei Paketen den konkreten Grund aus `symbolPackageStatus`.
Ein unlesbarer Bericht gilt als „kein Build“, nie als bestanden.

## Webview (`packages/vscode/src/overview-html.ts`)
Reine Funktion `renderOverview(overview, { t, trusted, nonce, cspSource, language, lastCheck })` ohne
`vscode`-Import (Vitest). CSP `default-src 'none'`, Skript und Stil nur mit Nonce. Buttons senden
`{ command, arg }`; die Extension führt nur Befehle aus `OVERVIEW_ACTIONS` aus, schreibende nur mit
Vertrauen, `openConfig` nur für existierende Dateien innerhalb des Projekts.

## Befehle und Tasks
`runProjectTask(check|build|rebuild)` startet den vorhandenen `calcheck`-Task (S07) über
`tasks.executeTask`, zeigt eine abbrechbare Fortschrittsmeldung (Abbrechen → `terminate`) und wertet
den Exitcode aus (0/1/2/4). `rebuild` fragt modal nach und löscht nur markierte werkzeugeigene Ordner.
Vor Build/Rebuild werden ungespeicherte Dateien angeboten zu speichern.

## tasks.json (`packages/vscode/src/tasks-json.ts`)
JSONC wird mit ausgeblendeten Kommentaren geparst (Offsets bleiben gleich). Der neue Task wird als
Text am Anfang des `tasks`-Arrays eingefügt – kein Neuschreiben der Datei. Fälle: neu anlegen,
Default hinzufügen, nur zur Build-Gruppe hinzufügen (anderer Default vorhanden), schon vorhanden,
unlesbar. Vor dem Schreiben wird geprüft, ob sich die Datei seit der Vorschau geändert hat.

## Trade-offs
- Statusleiste und Übersicht lesen Dateien statt Live-Ergebnisse des Language Servers: einfacher und
  konsistent mit CLI; die Live-Diagnosen stehen weiterhin im Problems-Fenster.
- Ergebnis der letzten Prüfung nur pro Sitzung (kein neues Artefakt auf der Platte).
