# Changelog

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
