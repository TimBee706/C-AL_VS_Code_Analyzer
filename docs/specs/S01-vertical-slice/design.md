# S01 — Design

## Analysephasen (§8)
`discoverSources` → `sourceFileFromBytes` (CP850) → `parseExport` (Außenformat; ruft `parseTrigger`/`parseCodeSection`) → `extractObjectSymbol` für **alle** Dateien → `ProjectIndex` (Duplikate blockiert) → `Binder` je Table/Codeunit → Coverage → optional `writePackages`.

## Diagnosevertrag (§7.3)
```ts
interface CalDiagnostic {
  id: string; category: 'core'|'style'|'quality'|'compatibility'|'ui'|'coverage';
  severity: 'error'|'warning'|'info'|'hidden'; message: string;
  uri: string; file: string /* relativ, '/' */; range: Range /* 0-basiert, UTF-16, Ende exklusiv */;
  confidence: 'certain'|'heuristic'; relatedInformation?; helpUri?;
}
```
Bereiche werden vor der Ausgabe gegen die Dokumentlänge geklemmt; `LineMap` wirft bei ungültigen Offsets.

## Buildvertrag (§7.4) – Erweiterungen
Zusätzlich zu den Pflichtfeldern: `command`, `summary {errors, warnings, infos}`, `configProblems`, `coverage.unresolvedNames`, `coverage.profileConfirmed`, `artifacts.packagesDirectory`, `artifacts.reportPath`.
`coverage.status = partial`, wenn Extraktionslücken, nicht unterstützte Konstrukte, fehlende externe Metadaten, unaufgelöste Namen, unbestätigtes Profil oder Dateilimit vorliegen.

## Exitcodes (CLI-005)
0 bestanden · 1 Fehler (oder Warnungen mit `--warnings-as-errors`, oder `partial` mit `--strict-coverage`) · 2 Konfiguration/I/O/Lock/intern · 3 Policy (fremdes Ausgabeverzeichnis) · 4 Abbruch (SIGINT).

## Language Server
- Startanalyse des ganzen Projekts, Diagnosen für alle Dateien (Problems).
- Änderungen: Debounce (Standard 300 ms), Generationenzähler verwirft veraltete Läufe, Overlays aller offenen Dokumente.
- Definition/Hover: vor der Antwort wird sichergestellt, dass die Analyse dem aktuellen Dokumenttext entspricht.
- URIs im VS-Code-Format (`vscode-uri`), damit Problems keine Doppel-URIs zeigt.
- S01 analysiert bei jeder Änderung das gesamte Projekt neu; abhängigkeitsbasierte Invalidierung ist S08.

## Extension
- Sprache `cal` wird nur Dateien zugeordnet, die unter einem Projekt mit `calconfig.json` liegen, `.txt` heißen und mit einem Objektkopf beginnen (UX-009).
- Nicht vertrauenswürdige Workspaces: Liveanalyse ja, Einrichtung und Paketerstellung (schreiben Dateien) nein (UX-013).
- Oberfläche Englisch + Deutsch (`package.nls.de.json`, `l10n/bundle.l10n.de.json`).

## Trade-offs
- Unaufgelöste einfache Namen sind `CAL9001`-Coverage statt Fehler (ADR-0004) – vermeidet falsche Fehler, solange das Built-in-Modell unvollständig ist.
- Option-Zugriffe `Typ::Wert` werden in S01 nur gezählt, nicht geprüft.
