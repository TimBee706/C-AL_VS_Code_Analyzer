# Changelog

## 0.2.1 — Preview (26.11.2026)

**Falsche Meldungen behoben**
- `Field.SETRANGE(FieldName, …)` auf einer Systemtabelle (z. B. `Record 2000000041`) innerhalb von
  Tabellencode: `FieldName` wurde als Aufruf der eigenen Record-Methode `FIELDNAME` ohne Argument
  gelesen (falsches `CAL0105 FIELDNAME expects 1 argument(s), 0 given`, TAB711/TAB7903). Methoden eines
  Records außerhalb des Projekts bleiben Record-Methoden; ihre Feldargumente werden nicht mehr im
  eigenen Kontext aufgelöst, und `Rec.FieldName` ohne Klammern gilt dort als mögliches Feld.

**Language Server**
- Die Analyse gibt die Ereignisschleife spätestens alle 25 ms frei (auch beim Indizieren, bei
  Profilprüfungen und Cops). Hover, Vervollständigung und Abbrechen bleiben bei großen Projekten
  während der Erstanalyse bedienbar (synthetisch, 5000 Objekte: längste Blockade 144 ms → 50 ms).

## 0.2.0 — Preview (26.11.2026)

Rückmeldungen aus einem großen echten Navision-4.0-SP3-Projekt (5270 Objekte) eingearbeitet.

**Falsche Meldungen behoben**
- `TableRelation` mit `WHERE (...)` und `IF (...) ... ELSE ...` wird jetzt verstanden; vorher wurde der
  ganze Text inkl. Filter als Feldname gemeldet (CAL0101). Filterfelder, `FIELD(...)` und
  `IF`-Bedingungen werden zusätzlich geprüft.
- Systemtabellen (`Object`, `Field`, `Session`, `Date`, `Integer`, `Windows Language`, `AllObj`, Ids
  ab 2000000000 …) gelten als vorhanden. `Table7100`-Platzhalternamen von C/SIDE werden aufgelöst.
- Objekte außerhalb der Exportdateien: `CAL0102` ist jetzt eine **Warnung** und per Ruleset bis `None`
  einstellbar; mehrdeutige Namen sind der neue Fehler `CAL0112`.
- Automation-Eventtrigger mit negativer DISPID (`EVENT x@1::onreadystatechange@-609()`) werden geparst
  (vorher CAL0010/CAL0001-Folgefehler).
- In `WITH`-Blöcken verdeckt eine `LOCAL`-Prozedur des Records keine gleichnamige eigene Prozedur oder
  Variable mehr (falsches CAL0104), ebenso eine Variable namens wie eine Record-Methode (falsches CAL0105).
- UTF-8-Dateien werden als UTF-8 analysiert (Namen mit Umlauten passen wieder zusammen); `CAL0008`
  warnt weiterhin, weil C/SIDE sie falsch importieren würde.
- VS Code: „A C/AL run is already active for this project“ nach dem ersten Lauf behoben (Task-Ende wurde
  nie erkannt).

**Neu**
- Profile `NAV40`, `NAV40SP3`, `NAV50`, `NAV50SP1` (Classic).
- `sources.encoding: "cp1252"` zusätzlich zu `cp850`.
- `calconfig.json` → `platform.objects` (Objekte/Id-Bereiche, die in der Datenbank existieren) und
  `platform.functions` (zusätzliche Systemfunktionen).
- `calcheck check --files …`: nur geänderte Dateien prüfen, Rest des Projekts aus dem
  Deklarations-Cache (`.calbuild/cache/`).
- `calcheck baseline` und `analysis.baseline`: bekannte Funde ausblenden, nur neue melden.
- Ausgabefilter `--severity`, `--filter <glob>`, `--rule <id>` (ändern nie den Exitcode).
- `calcheck` ist in VS-Code-Terminals verfügbar (Extension bündelt die CLI); Release enthält
  zusätzlich `calcheck-<version>.tgz` für `npm install -g`. Befehl **C/AL: calcheck-Befehlszeile kopieren**.
- Language Server: `calWorkbench/reanalyze` mit `{ "wait": false }` (asynchron, Notification
  `calWorkbench/analysisFinished`), Request `calWorkbench/status`; Diagnosen nicht mehr doppelt unter
  zwei URI-Schreibweisen.
- Doku neu: Zweck und Grenzen (kein vollständiger Compiler), Trennung CLI/Extension/Language Server,
  [CLI-Referenz](docs/cli.md), [Agentenanleitung](docs/agents.md), Marketplace-README.

## 0.1.0 — Preview (25.11.2026)

Erste Vorschau von C/AL Workbench: datenbanklose statische Analyse für C/AL-Textexporte
(Dynamics NAV 2009–2018, RTC-Generation) in VS Code und als CLI `calcheck`. Kein Profil ist
`tested` – siehe [Releasegates](docs/release/gates.md) und [Kompatibilitätsmatrix](docs/compatibility/matrix.md).

- S00/S01: Monorepo, CP850-Quellmodell, vertikaler Durchstich (Pakete per F1, Feldreferenzprüfung, Definition).
- S02: Projekterkennung, Multi-Root, Dateiänderungen, Kodierungsschutz.
- S03: Exportparser und Symbole für alle Objektarten inkl. klassischer Forms/Dataports.
- S04: Binder für den Code aller Objektarten, Referenzen, Gliederung.
- S05: Typmodell und semantische Prüfungen (CAL0105–CAL0111), Profilgates für Datentypen.
- S06: Analyzer, Regelkatalog CC0001/CC0002/QC0001, Presets und Rulesets.
- S07: Headless-Workflow (`init`, `doctor`, `watch`, `--timeout`), Taskprovider, Agentenrezepte.
- S08: Completion, Signaturhilfe, semantische Tokens, Faltung, versionierte Diagnosen.
- S09: Projektübersicht, Projektbefehle, Standard-Buildtask, Statusleiste, vollständige deutsche Oberfläche.
- S10: Fuzz- und Lasttests (behoben: Stapelüberlauf bei sehr tiefen/langen Ausdrücken; mehrdeutige
  Objektnamen werden als mehrdeutig statt „fehlt“ gemeldet), Lizenzprüfung der Abhängigkeiten,
  versionierte Artefakte mit Prüfsummen, Deinstallationsanleitung, MIT-Lizenz.
