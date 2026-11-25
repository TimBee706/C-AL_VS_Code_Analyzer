# ADR-0001: TypeScript-Monorepo mit npm Workspaces

Status: angenommen (S00, 25.11.2026)

## Kontext
Plan §2.2 legt ein TypeScript-Monorepo mit gemeinsamem Analysekern für CLI, LSP-Server und VS-Code-Client fest. Offen waren Paketmanager, Paketschnitt und Testwerkzeug.

## Entscheidung
- **npm Workspaces** (mit Node.js ausgeliefert, keine Zusatzinstallation unter Windows). `package-lock.json` ist eingecheckt, alle direkten Abhängigkeiten sind exakt gepinnt.
- Vier Pakete: `core` (alle Analysephasen aus §8 als Unterordner `source-model`, `export-parser`, `cal-parser`, `platform-model`, `symbols`, `binder`, `analyzers`, `engine`), `cli`, `language-server`, `vscode`. Der Plan erlaubt ausdrücklich, nicht jedes Verzeichnis sofort als eigenes npm-Paket zu veröffentlichen; die Ordnergrenzen innerhalb von `core` bleiben die fachliche Trennung.
- Abhängigkeitsrichtung: `vscode` → `language-server` → `core`, `cli` → `core`. `core` kennt weder VS Code noch LSP.
- TypeScript 5.9 (`module: node16`, CommonJS-Ausgabe), Build über Projektreferenzen (`tsc -b`); Extension und Server werden mit esbuild gebündelt.
- Tests mit Vitest 4.1 (Vitest 5.1 scheitert derzeit an einem npm-Peer-Dependency-Fehler `edgesOut`; `.npmrc` setzt `legacy-peer-deps=true` aus demselben Grund).
- Node.js: CI auf 22.x und 24.x, `engines.node >= 22.12`. Die aktive LTS-Linie zum Stichtag wird vor Release erneut geprüft.

## Konsequenzen
Ein Versionsstand (`TOOL_VERSION`) für CLI, Server und Extension. Wechsel auf pnpm oder weitere Paketaufteilung sind ohne Architekturänderung möglich.
