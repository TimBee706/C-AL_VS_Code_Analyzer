# C/AL Workbench (Preview)

Datenbanklose Entwicklungsumgebung für C/AL-Textexporte (Dynamics NAV, RTC-Generation) in VS Code,
mit eigenständigem CLI `calcheck` für Terminal, CI und KI-Agenten.

> **Produktgrenze:** C/AL Workbench analysiert Textexporte statisch. Es erzeugt keine ausführbaren
> NAV-Objekte, benötigt keine NAV-Datenbank und ersetzt nicht die abschließende Prüfung durch den
> Microsoft-Compiler. Status: **Preview** – siehe [Kompatibilitätsmatrix](docs/compatibility/matrix.md).

## Schnellstart (Deutsch)

Voraussetzung: Node.js 22 LTS oder neuer.

```bash
npm ci
npm run build
npm test
```

### CLI

```bash
node packages/cli/dist/main.js init    --project <Exportordner> --target NAV2018 # calconfig.json anlegen (nie überschreiben)
node packages/cli/dist/main.js doctor  --project <Exportordner>              # Umgebung, Konfiguration, Kodierung, Pakete
node packages/cli/dist/main.js check   --project <Exportordner>              # prüfen, schreibt nichts
node packages/cli/dist/main.js symbols --project <Exportordner>              # Symbolpakete nach .calpackages/
node packages/cli/dist/main.js build   --project <Exportordner> --format json # Pakete + .calbuild/report.json
node packages/cli/dist/main.js symbols --status --project <Exportordner>
node packages/cli/dist/main.js rules   --project <Exportordner>              # Regeln mit wirksamer Aktion
node packages/cli/dist/main.js watch   --project <Exportordner>              # bei jeder Änderung neu prüfen
```

In VS Code stehen dieselben Läufe als Tasks **calcheck: check**, **calcheck: build** und **calcheck: rebuild**
(Gruppe *Build*, Problem-Matcher `$calcheck`) und als Befehle **C/AL: Projekt prüfen / bauen / vollständig neu
bauen** zur Verfügung. **C/AL: Projektübersicht öffnen** (auch per Klick in der Statusleiste) zeigt Profil,
Kodierung, Quellordner, Symbolstatus, Analyzer, letzten Build und Abdeckung samt Einschränkungen.
**calcheck als Standard-Buildtask verwenden** ergänzt `tasks.json` nach Vorschau; ein vorhandener
Standard-Buildtask bleibt Standard.

Regeln: Core-Diagnosen (Syntax, Bindung, Typen) sind immer aktiv. Optionale Cops (`CALCodeCop`,
`CALQualityCop`) steuert `analysis` in `calconfig.json` (Preset `legacy-safe`, `recommended`, `strict`)
und ein Projekt-Ruleset `cal.ruleset.json` mit `Error`/`Warning`/`Info`/`Hidden`/`None` –
siehe [Cops](docs/rules/cops.md). Im Editor: **C/AL: Analyzer konfigurieren**, **Regel konfigurieren**
(auch als Schnellkorrektur an jeder Diagnose) und **Ruleset öffnen**.

Im Editor: Diagnosen beim Tippen, Vervollständigung (Variablen, Felder, Methoden, Optionswerte nach
`::`, Objekte nach `DATABASE::`), Signaturhilfe für eigene Prozeduren, semantische Hervorhebung,
Faltung, Hover, Gehe zu Definition, Referenzen und Gliederung – alles auf dem ungespeicherten Text.
Latenz (synthetisch gemessen): [S08-Abnahme](docs/specs/S08-language-services/acceptance.md).

Exitcodes: `0` ok · `1` Quelltext-/Analysegate verletzt · `2` Konfiguration/I/O/Tool · `3` blockierte
Policyaktion · `4` Abbruch. JSON erscheint ausschließlich auf stdout.

### VS Code

1. Extension aus `packages/vscode` starten (F5 im Extension-Development-Host oder `npm run package -w cal-workbench-vscode`).
2. Exportordner öffnen, **F1 → C/AL: Projekt einrichten** (NAV-Version wählen, Vorschau bestätigen).
3. **F1 → C/AL: Symbolpakete erstellen** – Fortschritt, Abbruch und Abschlussmeldung mit echten Zählwerten.
4. Exportdateien zeigen Hervorhebung, Live-Diagnosen in *Probleme*, Hover, *Gehe zu Definition*, *Alle Referenzen suchen* und Gliederung – in allen Objektarten. Typprüfungen (Argumentanzahl, `VAR`, Literale, Option-Mitglieder, Arrays) und Versionsgates je Zielprofil laufen live und in `calcheck`.

Konfiguration: `calconfig.json` im Projektstamm ([Schema](packages/vscode/schemas/calconfig.schema.json)).
Generierte Ordner `.calpackages/` und `.calbuild/` enthalten Quellnamen und Signaturen: als vertrauliche
Projektartefakte behandeln und nicht versionieren.

## Release, Lizenz und Deinstallation

- Status: **0.1.0 Preview** – keine 1.0-Freigabe, offene Gates in [docs/release/gates.md](docs/release/gates.md).
- Artefakte: `npm run release` erzeugt `artifacts/<version>/` mit Einzeldatei-CLI `calcheck-<version>.cjs`
  (nur Node.js 22.12+ nötig), `cal-workbench-<version>.vsix`, `THIRD-PARTY-NOTICES.md`, `SHA256SUMS`, `release.json`.
- Lizenzen gebündelter Pakete: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Projektlizenz: noch nicht festgelegt.
- Deinstallation und vom Werkzeug angelegte Dateien: [docs/uninstall.md](docs/uninstall.md). Änderungen: [CHANGELOG.md](CHANGELOG.md).

## Technical reference (English)

| Package | Purpose |
|---|---|
| `packages/core` | Source model (CP850, positions), export parser, C/AL parser, platform model, symbols, binder, packages, engine |
| `packages/cli` | `calcheck` headless entry point |
| `packages/language-server` | LSP server: overlays, diagnostics, definition, hover, references, outline |
| `packages/vscode` | VS Code client: commands, TextMate grammar, setup, language client |

- Specs per step: [`docs/specs/`](docs/specs) · ADRs: [`docs/adr/`](docs/adr) · Core rules: [`docs/rules/core.md`](docs/rules/core.md) · Cops: [`docs/rules/cops.md`](docs/rules/cops.md)
- Diagnostic and build JSON contracts: [`docs/specs/S01-vertical-slice/design.md`](docs/specs/S01-vertical-slice/design.md)
- Agent usage (Copilot CLI, Claude Code): [`docs/agents.md`](docs/agents.md)
- Fixtures are synthetic; provenance: [`fixtures/synthetic/PROVENANCE.md`](fixtures/synthetic/PROVENANCE.md)

License: not yet decided (release gate, see plan §2.2). Until then all rights reserved.
