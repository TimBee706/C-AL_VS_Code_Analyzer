# C/AL Workbench (Preview)

**C/AL-Fehler in VS Code finden, bevor die Objekte in die Classic-Datenbank importiert werden.**

C/AL Workbench ist eine Analyse- und Entwicklungsumgebung für C/AL-Textexporte (Navision 4.0 bis
Dynamics NAV 2018). Der Hauptzweck: **agentengestützte C/AL-Entwicklung in VS Code**. Du oder ein
KI-Agent (GitHub Copilot CLI, Claude Code, …) bearbeitet die exportierten `.txt`-Objekte, und
C/AL Workbench meldet Syntaxfehler, unbekannte Felder und Prozeduren, falsche Argumentanzahl,
fehlerhafte `TableRelation`s und mehr – statt dass diese Fehler erst beim Import und Kompilieren in
C/SIDE auffallen. Es wird weder eine NAV-Datenbank noch eine NAV-Installation benötigt.

> **Kein vollständiger Compiler.** C/AL Workbench findet viele Kompilierfehler früh, aber nicht alle,
> und kann in seltenen Fällen Code bemängeln, der sich kompilieren lässt. Der Import und das
> Kompilieren in C/SIDE bleiben Pflicht. Falsche oder fehlende Meldungen bitte als
> [GitHub-Issue](https://github.com/TimBee706/C-AL_VS_Code_Analyzer/issues) melden – am besten mit
> einem kurzen, anonymisierten Codeausschnitt.

## Die Werkzeuge – und wer sie benutzt

| Werkzeug | Für wen | Wie |
|---|---|---|
| **`calcheck` (CLI)** | **KI-Agenten** (Copilot CLI, Claude Code, …), Skripte, CI – und du im Terminal | `calcheck check` / `build` / `rules` / `baseline`; Ausgabe im Problem-Matcher-Format oder als JSON; Exitcode `1` bei Fehlern. **Das ist die Schnittstelle für Agenten.** |
| **VS Code-Extension** | **Du** im Editor | Live-Diagnosen beim Tippen, Hover, Gehe zu Definition, Referenzen, Gliederung, Vervollständigung, F1-Befehle `C/AL: …`, Tasks `calcheck: check/build`. Agenten können diese Befehle nicht bedienen. |
| Language Server | Editoren, fortgeschrittene Agenten-Setups | Dieselbe Analyse per LSP (`server.js --stdio`), inkl. `calWorkbench/reanalyze` (auch asynchron) und `calWorkbench/status`. Für Agenten optional. |

Die Extension bringt `calcheck` mit und stellt es in jedem integrierten VS-Code-Terminal bereit – ein
Agent, der dort läuft, kann `calcheck` sofort aufrufen. Außerhalb von VS Code:
`npm install -g calcheck-<version>.tgz` (Release-Artefakt). Voraussetzung: Node.js 22.12 oder neuer.

## Schnellstart

**In VS Code:** Exportordner öffnen → **F1 → C/AL: calconfig.json anlegen (Projekt einrichten)** →
NAV-Version (z. B. *Navision 4.0 SP3*) und Codepage (CP850 ist der C/SIDE-Standard) wählen →
Vorschau bestätigen. Danach erscheinen Diagnosen in *Probleme*; **C/AL: Projekt prüfen** prüft alles.

**Im Terminal / für Agenten:**

```bash
cd <Exportordner>
calcheck init --target NAV40SP3        # calconfig.json anlegen (überschreibt nie)
calcheck check                          # ganzes Projekt prüfen
calcheck check --files Table/TAB50000.txt Codeunit/COD50010.txt   # nur geänderte Dateien (schnell)
calcheck check --format json            # Ergebnis als JSON für Agenten
calcheck baseline                       # bekannte Altlasten festhalten, danach nur neue Funde
```

Ausgabe: `Datei(Zeile,Spalte): error CAL0101: Meldung` (wie der Problem-Matcher `$calcheck`).
Exitcodes: `0` bestanden · `1` Fehler im Code · `2` Konfiguration/I/O · `3` blockierte Aktion ·
`4` Abbruch/Timeout · `5` zu wenig Speicher (Heap-Grenze; `calcheck doctor` nennt grob den Bedarf, etwa
2,5 × Quellgröße + 100 MB ohne Cache; mit `--format json` steht ein Statusobjekt auf stdout).

**Als Gate (CI, Agenten):** `calcheck init --preset gate-strict` oder `"analysis": { "preset":
"gate-strict" }` macht nicht deklarierte Namen (`CAL0115`/`CAL0116`) zu Errors, sodass das Gate
scheitert; der Standard `legacy-safe` meldet sie nur als Warning. Für Agenten:
`calcheck check --files <geänderte Dateien> --format json --require-config` (rund 1 s mit Cache).
Der Cache `.calbuild/cache` darf mitkopiert oder in CI wiederhergestellt werden (Pfad egal, seit
0.3.10).

**Errors und Warnings:** Der Exitcode `1` entsteht nur durch Errors. Neue Prüfungen
(`CAL0113`–`CAL0122`) kommen zuerst als Warning; Prüfungen, die auf einem unsicheren Modell beruhen
(z. B. Namen in Forms, Pages und Reports, deren impliziter Record nicht sicher bekannt ist), nur als
Info `CAL9001`. Warnings lassen das Gate nur mit `--warnings-as-errors` scheitern oder wenn sie im
Ruleset auf `Error` gestellt sind. Details je Regel: [Core-Regeln](docs/rules/core.md).

Weiterlesen:

* [CLI-Referenz und Konfiguration](docs/cli.md) – alle Befehle, Optionen, JSON-Format, `calconfig.json`
* [Anleitung für Agenten](docs/agents.md) – Arbeitsschleife und Text für `AGENTS.md` / `CLAUDE.md` / `copilot-instructions.md`
* [Core-Regeln](docs/rules/core.md) · [Cops](docs/rules/cops.md) · [Kompatibilitätsmatrix](docs/compatibility/matrix.md)
* [Marketplace-Beschreibung der Extension](packages/vscode/README.md)

## Unterstützte Versionen

Navision 4.0 / 4.0 SP3, Dynamics NAV 5.0 / 5.0 SP1 (Classic) und Dynamics NAV 2009 – 2018. Die Prüfung
berücksichtigt die Version (Objektarten, Datentypen, Events). Systemtabellen (`Object`, `Field`,
`Session`, `Date`, `Integer`, `Windows Language`, Ids ab 2000000000 …) sind bekannt. Objekte, die
in der Datenbank existieren, aber nicht exportiert wurden, meldet `CAL0102` als **Warnung**; sie
lassen sich in `calconfig.json` unter `platform.objects` deklarieren oder per Ruleset/Baseline
ausblenden.

Status: **Preview**. Noch kein Profil ist gegen echte Kundenexporte als `tested` markiert – siehe
[Releasegates](docs/release/gates.md).

## Entwicklung

```bash
npm ci
npm run build
npm test
```

| Paket | Inhalt |
|---|---|
| `packages/core` | Quellmodell (Codepages, Positionen), Exportparser, C/AL-Parser, Plattformmodell, Symbole, Binder, Engine |
| `packages/cli` | `calcheck` |
| `packages/language-server` | LSP-Server |
| `packages/vscode` | VS Code-Extension (bündelt Server und `calcheck`) |

`npm run release` erzeugt `artifacts/<version>/`: Einzeldatei-CLI `calcheck-<version>.cjs`,
npm-Paket `calcheck-<version>.tgz`, `cal-workbench-<version>.vsix`, `THIRD-PARTY-NOTICES.md`,
`SHA256SUMS`, `release.json`. Specs: [`docs/specs/`](docs/specs) · ADRs: [`docs/adr/`](docs/adr) ·
Änderungen: [CHANGELOG.md](CHANGELOG.md) · Deinstallation: [docs/uninstall.md](docs/uninstall.md).

Lizenz: [MIT](LICENSE). Lizenzen gebündelter Pakete: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
