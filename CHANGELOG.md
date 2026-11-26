# Changelog

## 0.3.1 — Preview (26.11.2026)

Testlauf von 0.3.0 am echten Navision-4.0-SP3-Projekt: neue Fehlalarme der 0.3-Regeln behoben.
Alle Tests nutzen anonymisierte Minimalbeispiele.

**Gate-Qualität**
- Die neuen Prüfungen `CAL0113`, `CAL0114`, `CAL0115` und `CAL0116` laufen vorerst als **Warning**
  und sind per Ruleset frei einstellbar (`Error`, `Info`, `Hidden`, `None`). Sie werden erst nach
  Läufen gegen mehrere reale Repositories auf Error gestellt. Wer sie schon jetzt als Gate will,
  setzt sie im Ruleset auf `Error`.

**Falsche Meldungen behoben**
- `ACTION::OK`, `ACTION::LookupOK` usw. sind Optionen des Systemtyps ACTION (vorher CAL0116).
- Klassische Systemfunktionen `VARIANT2DATE`, `VARIANT2TIME`, `DATI2VARIANT`, `COPYSTREAM`,
  `CONTEXTURL`, `GETSTAMP`, `SETSTAMP` sind im Plattformmodell (Modellversion `baseline-0.6`).
- Codeunits mit `TableNo`: In `OnRun` sind Felder und Methoden von `Rec` auch unqualifiziert
  sichtbar (`TESTFIELD(Blocked,FALSE)`, `MODIFY`).
- Klassische Reports: `DataItemVarName=` deklariert die Datenelement-Variable (vorher CAL0115
  „Did you mean …“). Ist der Name eines Datenelements unbekannt (Tabelle nicht im Export), entfällt
  die Tippfehler-Prüfung CAL0115 für das Objekt.
- `CalcFormula`/`TableRelation`: `FIELD(FILTER(x))` und `FIELD(UPPERLIMIT(x))` prüfen das Feld `x`
  statt den ganzen Ausdruck (vorher CAL0101).
- Zuweisung an eine Prozedur (`Progressbar.BarSize := 50` auf eine Codeunit-Variable) ergibt nur
  noch einen CAL9001-Hinweis statt CAL0105 und CAL0114 an derselben Stelle.
- Eine Zeile eines zweidimensionalen Arrays darf als Argument übergeben werden
  (`FormatAddr.Customer(CustAddr[ColumnNo],Customer)`), vorher CAL0111.
- In eckigen Klammern stehende Eigenschaftswerte mit Anführungszeichen und Klammern
  (`InitValue=[!"#$…[\]^_{|}~]`) werden geparst (vorher CAL0001).

- Ein leerer `VAR`-Abschnitt mit einzelnem `;` und abgeschnittene MenuSuite-Namen mit offener
  Klammer (`Name=… (from Pric;`) werden geparst (vorher CAL0001/CAL0010).

**Weniger Folgemeldungen**
- Ein fehlendes `END` vor der nächsten Prozedur (auch `BEGIN BEGIN`) ergibt eine Meldung
  „'END' expected before 'PROCEDURE'“; die folgenden Prozeduren werden normal geprüft (vorher
  Dutzende Folgefehler).

**Erkennung erweitert**
- Menüpunkt-Trigger klassischer Forms (`Menu=MENUITEMS`, `OnPush`) werden wie Control-Trigger
  semantisch geprüft (Argumentanzahl, Felder, Methoden).
- `CAL0116` gilt auch für Namen in Anführungszeichen (`"Traced By SQLx"` in Tabellencode).
- Optionen der Systemtabellen `Object`, `AllObj`, `AllObjWithCaption` (Objekttyp), `Date`
  (Periodentyp) und `Field` (Class) sind modelliert: `Object.Type::Reportx` ergibt CAL0107.

**Neu**
- `calcheck … --timings` gibt die Zeit pro Phase (Cache laden, Parsen, Index, Binden, Cache
  speichern) auf stderr aus.

## 0.3.0 — Preview (26.11.2026)

Zweiter Testlauf am echten Navision-4.0-SP3-Projekt (5270 Objekte): Fehlalarme, stille
Fehlkonfigurationen und Erkennungslücken. Alle Tests nutzen anonymisierte Minimalbeispiele.

**Falsche Meldungen behoben**
- Leerer `RDLDATA { }`-Block in Reports (vorher CAL0001, der Report wurde nicht geparst).
- Forms mit `MenuItems=MENUITEMS`, wenn die öffnende Klammer tief eingerückt in der nächsten Zeile
  steht (vorher „Unexpected content after the end of the object“). Dasselbe galt für verschachtelte
  Abschnitte in Zeilen.
- `A[i][j]` zählt wie `A[i,j]` (vorher CAL0111 und Folgefehler).
- Rückgabewert mit Export-Id: `PROCEDURE X@1(...) @1000 : Text[30];` (vorher CAL0010, Datei ungeparst).
- Feldnamen mit `=` (`Check = TRUE`) und in eckigen Klammern (`[DELETEALL;]`) – die Tabelle wird
  wieder indexiert, Zugriffe auf sie werden wieder geprüft.
- In `WITH Rec DO` hat die Record-Methode Vorrang vor einer eigenen Prozedur gleichen Namens
  (`SETFILTER` mit 3 Argumenten, vorher CAL0105).
- Leeres Option-Member über seine Ordnungszahl: `Type::"3"` (vorher CAL0107).

**Kein stilles Grün mehr**
- `sources.include` ohne Treffer und eine fehlende `analysis.baseline`-Datei sind Konfigurationsfehler
  (Exit 2).
- `--require-config`: ohne `calconfig.json` Exit 2 statt Exploration-Modus.
- Ein durch `--warnings-as-errors`/`--strict-coverage` gescheitertes Gate nennt den Grund
  (`Gate failed: …`, JSON `gateReasons`).
- `rebuild` löscht nur noch eigene Artefakte; fremde Dateien in `.calbuild/`/`.calpackages/` bleiben
  und werden genannt.

**Neue Prüfungen**
- `CAL0113` Doppelte Deklaration (Feldnummer, Feldname, Variable, Prozedur, Parameter/Lokale).
- `CAL0114` Prozedur ohne Rückgabewert als Wert verwendet (`IF Check THEN`, `x := Check;`).
- `CAL0115` Nicht deklarierter Name mit einem Tippfehler Abstand zu einem deklarierten
  (`CheckTokenz` → `CheckTokens`).
- `CAL0116` Nicht deklarierter Name in Tabellen und Codeunits ist ein Error, wenn der Scope sicher
  bekannt ist (kein `WITH` auf einen Record außerhalb des Exports oder auf eine Systemtabelle,
  Objekt vollständig extrahiert). In Pages, Forms, Reports, Dataports und XMLports bleibt es
  CAL9001-Info. Fehlende Systemfunktionen gehören in `platform.functions`; per Ruleset auf `Info`
  zurückstellbar. Klassische Funktionen wie `EXISTS`, `ERASE`, `ENVIRON`, `CREATE`, `YIELD` sind
  dafür ins Plattformmodell aufgenommen (Modellversion `baseline-0.5`).
- `CAL0108` auch für Literal-Argumente an Wertparameter (`Take('txt')` bei Integer-Parameter).
- `CalcFormula` wird wie `TableRelation` geprüft (Zieltabelle, Feld, linke Seite der `WHERE`-Filter,
  `FIELD(...)` der eigenen Tabelle).
- Felder der Systemtabellen `Object`, `Field`, `Integer`, `Date`, `AllObj`, `AllObjWithCaption`
  sind modelliert (z. B. `Object.NoSuchField`, `Object.ID := 'abc'`).

**Meldungen und Leistung**
- Identische Meldungen (gleiche Regel, Stelle, Text) werden nur einmal ausgegeben.
- Leere Datei → `CAL0003`; `CAL0008` nennt ein UTF-8-BOM; UTF-8-Dateien bekommen `CAL0006` für
  Zeichen, die CP850 nicht kennt (z. B. €).
- `CAL0102` meldet `Form181`-Platzhalternamen einheitlich als `Form 181`.
- Fehlende `schemaVersion` wird verständlich gemeldet.
- Der Cache speichert auch die Ergebnisse unveränderter Dateien: ein erneuter Volllauf prüft nur
  geänderte Dateien, solange sich keine Deklaration ändert (synthetisch 5000 Objekte: 1,6 s → 0,5 s).
  Der Cache ist rund 30 % kleiner.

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
