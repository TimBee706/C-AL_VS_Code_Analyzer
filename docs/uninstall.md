# Deinstallation

C/AL Workbench schreibt nur in das Projekt und nur nach Ihrer Zustimmung oder auf Ihren Befehl. Es gibt
keinen globalen Zustand, keine globalen Einstellungen, keine Hintergrunddienste und keine Downloads.

## VS-Code-Extension entfernen
1. Erweiterungen → *C/AL Workbench* → **Deinstallieren**. VS Code entfernt Extension, Language Server und Sprachzuordnung.
2. Optional, je Projekt, Dateien entfernen, die das Werkzeug angelegt hat:

| Datei/Ordner | Angelegt durch | Entfernen |
|---|---|---|
| `.calpackages/` | Symbolpakete erstellen, Projekt bauen | gefahrlos (Cache, enthält `.cal-workbench` als Marker) |
| `.calbuild/` | Projekt bauen, `calcheck check` (Deklarations-Cache `cache/`) | gefahrlos (Buildbericht, Cache) |
| `calconfig.json` | Projekt einrichten / `calcheck init` | nur wenn das Projekt nicht mehr mit dem Werkzeug geprüft wird; ist versionierte Projektkonfiguration |
| `cal.ruleset.json` | Regel konfigurieren / Ruleset öffnen | wie `calconfig.json` |
| `cal.baseline.json` | `calcheck baseline` | wie `calconfig.json`; vorher `analysis.baseline` entfernen |
| `.vscode/settings.json` → `files.encoding`, `files.autoGuessEncoding` | Projekt einrichten, CP850-Hinweis | Schlüssel bei Bedarf entfernen; **CP850 weiter verwenden**, solange Sie die Exporte bearbeiten |
| `.vscode/tasks.json` → Task `calcheck: build` | calcheck als Standard-Buildtask verwenden | Taskeintrag entfernen |

Die C/AL-Quelldateien werden vom Werkzeug nie verändert und bleiben unberührt.

## CLI entfernen
Das CLI ist eine einzelne Datei (`calcheck-<version>.cjs`), ein globales npm-Paket
(`npm uninstall -g calcheck`) oder der Ordner `packages/cli` im Repository. In VS-Code-Terminals
stellt die Extension `calcheck` bereit; das endet mit der Deinstallation der Extension (oder Einstellung
`calWorkbench.cli.addToTerminalPath: false`). Es werden keine Dateien außerhalb der geprüften Projekte angelegt.

## Nachweis
`packages/vscode/test/s10-release.test.ts` prüft, dass Extension und Language Server keinen globalen
Zustand, keine globalen Einstellungen und keine Dateien im Home-/Temp-Verzeichnis verwenden. Alle
Schreibstellen der Extension liegen im Projekt (Einrichtung, Pakete, Build, Ruleset, tasks.json).
