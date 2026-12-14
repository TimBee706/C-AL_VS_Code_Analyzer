# Changelog

## 0.3.11 — Preview (14.12.2026)

Testbericht zu 0.3.10 am NAV-2016/2018-Export: B16 und B2 bestätigt behoben, vier neue False
Positives bzw. Verdachtsfälle von `CAL0119` (B21, B22). Alle Tests nutzen die synthetischen
Beispiele aus dem Bericht.

**Wichtig für JSON-Konsumenten (seit 0.3.5):** `--format json` enthält Infos nur mit `--show-info`.

**Typprüfung (B21, B22)**
- B21: Im Trigger eines Datenelements gewinnt ein Feld des aktuellen Records vor einem Datenelement
  gleichen Namens (`"Field 4"` ist das Feld, nicht das Datenelement auf Tabelle "Field 4"). Die drei
  False Positives im Standardbericht entfallen. Ein wirklich zugewiesenes Datenelement bleibt `CAL0119`.
- B22: `CAL0119` meldet nur noch Record gegen Nicht-Record und Records verschiedener Tabellen.
  Paare einfacher Typen sind die neue Regel `CAL0122` (Info, konfigurierbar), weil die
  Konvertierungsregeln von C/SIDE nicht bestätigt sind. Gar nicht mehr gemeldet: Zahl, Datum, Zeit
  oder Boolean an Text/Code (C/SIDE formatiert), Integer↔Decimal, Date/Time↔DateTime.

**Query-Spalten (B20)**
- Zwei Spalten ohne Namen, die sich nur in Sonderzeichen unterscheiden (`Field 4`, `Field-4`), sind
  über `Qry.Field_4` nicht unterscheidbar. Das meldet `CAL0121` jetzt als mehrdeutig („give the
  columns a name“) statt eine der beiden zu nehmen.

**Language Server (B23, B17)**
- Die zuerst geprüften Dateien sind jetzt die Dateien, die beim Start des Bindens geöffnet sind,
  auch wenn VS Code `didOpen` erst nach `initialized` schickt (das ist der Normalfall). Es gibt nur
  noch einen Lauf statt zwei: die offene Datei wird zuerst gebunden und sofort veröffentlicht, der Rest
  folgt im selben Lauf. Synthetisch (9000 Dateien, 227 MB): erste Diagnose nach 20 s, Gesamtzeit
  71 s gegenüber 68 s ohne offene Datei (0.3.10: zweiter Lauf, mehr Gesamtzeit).
- Log: `<Datei> checked first (n finding(s)) while the project is analysed`.

**Speicher (B3)**
- Bei `Exit 5` hält calcheck den Speicher-Trace von Node zurück und gibt eine Zeile mit der wirklich
  geltenden Heap-Grenze aus (`--max-old-space-size` der Kommandozeile vor `NODE_OPTIONS`) und dem
  Vorschlag für einen größeren Wert.
- `--format json` schreibt bei `Exit 5` ein Statusobjekt auf stdout:
  `{"schemaVersion":1,"command":"check","status":"out-of-memory","heapLimitMb":…,"toolVersion":…}`.
- `calcheck doctor` schätzt den Bedarf jetzt mit 2,5 × Quellgröße + 100 MB und nennt die Schätzung
  ausdrücklich grob (250 MB Quellen liefen mit 700 MB).

**Dokumentation im Paket (B24)**
- Die VSIX und das npm-Paket enthalten jetzt `docs/` (`cli.md`, `agents.md`, `rules/core.md`,
  `rules/cops.md`). Die README der Extension hat neue Abschnitte zu Gate, Exitcodes 0–5, Speicher,
  Cache in CI und nicht modellierten Teilen.

Plattformmodell `baseline-0.14` (Binder geändert): der erste Lauf nach dem Update bindet neu.

## 0.3.10 — Preview (13.12.2026)

Testbericht zu 0.3.9 am NAV-2016/2018-Export (9101 Dateien, 250 MB): keine False Positives, 5 neue
korrekte Errors in XMLports, kein P1-Punkt mehr. Alle Tests nutzen die synthetischen Beispiele aus dem
Bericht.

**Wichtig für JSON-Konsumenten (seit 0.3.5):** `--format json` enthält Infos nur mit `--show-info`.

**Konfigurationswechsel ohne Neubindung (B16)**
- Gespeicherte Ergebnisse enthalten die Meldungen vor den Regelaktionen. Ein Wechsel von Preset oder
  Ruleset (z. B. `legacy-safe` ↔ `gate-strict`) wendet nur die neuen Schweregrade an: Beispiel aus
  dem Bericht `0 bound` statt `4 bound`. Nur das Ein- oder Ausschalten von Cops prüft neu.

**Language Server (B17)**
- Ohne Cache prüft der Server zuerst die geöffneten Dateien und veröffentlicht deren Diagnosen, dann
  den Rest. Die Deklarationen werden danach sofort in den Cache geschrieben. Synthetisch (9000 Dateien,
  227 MB): erste Diagnose der offenen Datei nach 15 s statt nach dem vollen Lauf (66 s).
- Neue Einstellung `calWorkbench.languageServer.maxMemoryMB` (Standard 1536): Heap-Grenze des
  Servers. Der Server braucht live unter 1 GB, ohne Grenze wuchs der Prozess beim Kaltstart auf
  2,5 GB, weil Node spät aufräumt. Synthetisch kalt: Spitze 3,7 GB → 2,1 GB bei gleicher Laufzeit.
  0 nimmt den Node-Standard.

**Typprüfung (B7), neue Regeln als Warning**
- `CAL0119`: unverträgliche Typen in Zuweisungen, Argumenten und Vergleichen (Record gegen Nicht-Record,
  Records verschiedener Tabellen, Boolean gegen Text/Zahl/Datum, Text gegen Zahl/Datum, ...).
  Ergebnisse von Systemfunktionen (`COPYSTR`, `FORMAT`, `STRLEN`, `TODAY`, ...) und Record-Methoden
  (`FINDSET`, `COUNT`, `GETFILTER`, ...) haben jetzt einen Typ. Unsichere Fälle (Char, Option, Variant,
  Date/DateTime) werden nicht geprüft.
- `CAL0120`: Methode an Boolean, Integer, Decimal, Date, Time, DateTime (`Flag.FINDSET`).
- Beispiele `COD50002`/`COD50003`: alle 5 Zeilen gemeldet; ein Positivprojekt mit 25 gültigen
  Zuweisungen und Vergleichen bleibt ohne Meldung.

**Weitere Befunde**
- B2: Abhängigkeiten auf Feldebene. Ändert sich in einer Tabelle nur ein Feld oder eine Prozedur,
  bleiben Ergebnisse von Dateien gültig, die diesen Namen nie nachgeschlagen haben (gespeichert als
  kompakter Namensfilter je Datei). Ein Differenztest benennt jedes Tabellenfeld der Fixtures einzeln
  um und vergleicht mit `--no-cache`. Änderungen an Tabellenname, Eigenschaften oder Schlüsseln prüfen
  weiter alle Nutzer neu.
- B20: `CAL0121` (Warning): unbekannte Spalte, Prozedur oder Methode einer Query aus dem Export
  (vorher Info `CAL9001`). Der Namensabgleich unbenannter Spalten ist in `docs/rules/core.md` beschrieben.
- B11: Globale Prozeduren eines Reports nutzen die `SourceTable` der Request Page als impliziten
  Record (Rest von 23 Vorkommen auf dem Export).
- B19: Der Cache ist an Pfade relativ zum Projekt gebunden; ein kopiertes oder in CI
  wiederhergestelltes Projekt behält ihn.
- B3: Bei zu wenig Heap meldet `check`/`build`/`watch`/`baseline` „out of memory“ mit Exit `5`
  statt Exit `134` ohne Meldung (die Analyse läuft dazu in einem Kindprozess). `calcheck doctor`
  nennt Heap-Grenze und geschätzten Bedarf.
- B12: Die Coverage-Gruppe „properties and sections kept structurally“ ist nach Abschnitt bzw.
  Eigenschaft und Objektart aufgeteilt (`property SOURCEEXPR not analysed (Page)`,
  `embedded RDLDATA payload (Report)`, ...).
- B5: Eine bestandene Textausgabe mit CAL0115/CAL0116-Warnings endet mit einem Hinweis auf
  `gate-strict`. README: Abschnitt „Als Gate“, Exitcodes, Mindest-Heap, CI-Cache.
- Doku: Stempel ab dem ersten Lauf, Kosten einer geänderten Change-Time, `[TryFunction]`-Hinweis bei
  CAL0114.

**Nicht geändert**
- Kaltlauf-Zeit (B13, B18): in 0.3.9 nicht schneller als 0.3.8 (der Bericht misst +11 %; die Aussage
  „Laufzeit gleich geblieben“ im Changelog zu 0.3.9 galt nur synthetisch). Paralleles Binden ist der
  nächste Schritt.
- B8 (`Proc := Wert` bei VAR-Parameter) bleibt Info, bis das C/SIDE-Verhalten geklärt ist.
- Modell-Version `baseline-0.13`: der erste Lauf nach dem Update bindet alles neu.

## 0.3.9 — Preview (10.12.2026)

Testbericht zu 0.3.8 am NAV-2016/2018-Export (9101 Dateien, 250 MB): keine False Positives, aber der
Language Server war auf diesem Export nicht benutzbar. Alle Tests nutzen die synthetischen Beispiele
aus dem Bericht.

**Wichtig für JSON-Konsumenten (seit 0.3.5):** `--format json` enthält Infos nur mit `--show-info`.

**Editor / Language Server (B1)**
- Der Language Server nutzt denselben Deklarations-Cache wie die CLI (`.calbuild/cache`). Er schreibt
  ihn nach dem ersten Lauf und danach höchstens alle 5 Minuten sowie beim Beenden.
- Nach einer Änderung werden nur die geänderte Datei und die Dateien, die ihre Deklarationen nutzen,
  neu gebunden. Syntaxbäume und Bindungen hält er nur für geöffnete Dateien. Andere Dateien werden
  bei Bedarf neu gebunden (Gehe zu Definition, Referenzen).
- Diagnosen werden nur noch gesendet, wenn sie sich geändert haben. Dateien ohne Meldung bekommen beim
  Start keine leere Nachricht mehr.
- Synthetisch (9000 Dateien, 227 MB): mit vorhandenem Cache erste Analyse in 2,2 s, Änderung bis zur
  neuen Diagnose 1,3 s, Spitze 1,4 GB RSS. Ohne Cache 69 s und 2,4 GB statt Absturz.

**Speicher (B3)**
- Der kalte Lauf hält die Syntaxbäume nicht mehr für alle Dateien: Deklarationen werden direkt nach
  dem Parsen übernommen, die Datei wird vor dem Binden noch einmal geparst. Synthetisch: Heap 4 GB →
  0,4 GB. Der Lauf geht jetzt mit `--max-old-space-size=1000` durch, die Laufzeit ist gleich geblieben.

**Inkrementelle Läufe (B2)**
- Ein Ergebnis bleibt gültig, solange sich keine Deklaration ändert, die die Datei beim Binden
  nachgeschlagen hat (vorher: irgendeine Deklaration im Projekt). Ein Feld umbenennen bindet die
  Tabelle und die Dateien, die sie nutzen, statt aller Dateien. Synthetisch: 2 statt 9000 Dateien,
  2,3 s statt Vollbindung. Das Ergebnis ist identisch mit `--no-cache`.

**Zeitstempel (B4)**
- Der Stempel enthält zusätzlich die Change-Time (ctime). Das Dateisystem setzt sie bei jedem
  Schreiben, auch wenn ein Werkzeug die Änderungszeit zurücksetzt. Eine solche Datei wird wieder
  gelesen.

**Gate (B5)**
- Neues Preset `gate-strict` (`analysis.preset` oder `calcheck init --preset gate-strict`): `CAL0115`
  und `CAL0116` (nicht deklarierter Name) sind dann Errors, die Cops bleiben wie bei `legacy-safe`.
  Der Standard bleibt Warning.

**Fehlende Meldungen (B6)**
- `CAL0105` prüft die Argumentzahl von Systemfunktionen auch ohne verdeckende Prozedur (`MESSAGE;`,
  `UPPERCASE(Txt,1)`, `COPYSTR(…,4 Argumente)`, `FORMAT(…,4 Argumente)`), auch ohne Klammern
  (`IF STRLEN = 0`). Dazu kommen die Record-Methoden `INSERT`, `SETRECFILTER`, `CLEARMARKS`,
  `MARKEDONLY`, `MARK`, `LOCKTABLE` und `COPY`.

**Analysegrenzen (B9–B12)**
- Query-Spalten ohne Namen werden über ihre DataSource gefunden (`Qry.Field_4`, `Qry.Sum_Field2`).
  Verglichen werden nur Buchstaben und Ziffern, weil die genaue Namensregel nicht dokumentiert ist (B9).
- XMLport-Tabellenknoten ohne `VariableName` sind unter dem Tabellennamen als Record-Variable
  bekannt. Der Knotenname bleibt wie bisher gültig (B10).
- Trigger und Controls einer Report-Request-Page mit `SourceTable` haben deren Record als impliziten
  Record (B11).
- Die Methoden von Dialog, File, BigText, InStream und OutStream sind bekannt (B12).
- Neu `coverage.breakdown` im JSON und `--coverage-detail` im Text: Die Abdeckungszähler werden nach
  Konstrukten aufgeschlüsselt, z. B. `unsupportedConstructs: methods of TESTPAGE` (B12).

**Hilfe (B15)**
- `calcheck --help` erklärt bei `--format`, dass JSON Infos nur mit `--show-info` enthält.
- Der Cache wird beim ersten Lauf mit 0.3.9 neu aufgebaut (neues Format und Plattformmodell
  baseline-0.12).

## 0.3.8 — Preview (10.12.2026)

Testlauf von 0.3.7 am selben NAV-2016/2018-Export: Der Cache-Lauf (R1) verbrachte rund 6,5 s in
`parse`, obwohl nichts geparst wurde.

**Wichtig für JSON-Konsumenten (seit 0.3.5):** `--format json` enthält Infos nur mit `--show-info`.

**Schnellerer Cache-Lauf (R1)**
- Eine Datei, deren Größe und Änderungszeit dem Deklarations-Cache entsprechen, wird nicht mehr
  gelesen und nicht gehasht. Muss sie doch gebunden werden (z. B. weil sich eine Deklaration in
  einer anderen Datei geändert hat), wird sie dann gelesen. Dateien, die in den letzten 2 Sekunden
  geändert wurden, bekommen keinen Zeitstempel im Cache. `--no-cache` erzwingt einen vollen Lauf.
- Bei einem Cache-Treffer wird die Datei nicht mehr dekodiert (cp850), es wird keine Zeilentabelle
  aufgebaut und keine UTF-8-Prüfung gemacht. Das geschieht erst, wenn die Datei geparst werden muss.
- Das Wiederherstellen der Ergebnisse aus dem Cache ist schneller.
- Synthetisches Projekt mit 9000 Dateien und 227 MB: Phase `parse` im Cache-Lauf 2,9 s → 0,4 s,
  gesamt 4,6 s → 1,9 s. Ausgabe unverändert (byte-gleiches JSON). Den größten Rest macht jetzt das
  Laden des Caches (`cache-load`) aus.
- `--timings`: Die Zeile `work:` nennt zusätzlich die Dateien, die wegen unveränderter Größe und
  Änderungszeit nicht gelesen wurden. Neue Zeile `parse phase:` mit den Millisekunden für Lesen,
  Hashen, Cache-Abfrage, Dekodieren und Parsen.
- Der Cache wird beim ersten Lauf mit 0.3.8 neu aufgebaut (neue Version).

**Meldungen**
- `CAL0114`: Der `[TryFunction]`-Hinweis erscheint nur noch, wenn nach `Try` ein neues Wort beginnt
  (`TryCreate`, `Try_Post`), nicht bei `Tryout` oder `Trying` (N8).

## 0.3.7 — Preview (10.12.2026)

Testlauf von 0.3.6 am selben NAV-2016/2018-Export: 48 Errors und 182 Warnings, nach Prüfung keine
False Positives mehr unter Errors und Warnings.

**Wichtig für JSON-Konsumenten (seit 0.3.5):** `--format json` enthält Infos nur mit `--show-info`.

- `--timings` zeigt bei `check` zusätzlich eine Zeile `work:` mit gelesenen Dateien (MB), Treffern
  im Deklarations-Cache, geparsten, wiederverwendeten und gebundenen Dateien. Damit lässt sich ein
  langsamer Cache-Lauf (R1) einordnen: Bei `0 parsed` ist die Phase `parse` nur Lesen, Dekodieren
  und Hashen der Dateien. An einem synthetischen Projekt mit 9000 Dateien sind 0.3.5 und 0.3.6 im
  Cache-Lauf gleich schnell; der Code des Cache-Laufs hat sich seit 0.3.5 nicht geändert.
- `CAL0114` an einer Prozedur, deren Name mit `Try` beginnt, weist auf ein möglicherweise fehlendes
  `[TryFunction]` hin.

## 0.3.6 — Preview (10.12.2026)

Testlauf von 0.3.5 am selben NAV-2016/2018-Export (Errors 219 → 48, Warnings 892 → 193). Alle Tests
nutzen anonymisierte Minimalbeispiele aus dem Testbericht.

**Wichtig für JSON-Konsumenten (seit 0.3.5):** `calcheck check --format json` enthält Infos nur noch
mit `--show-info` oder `--severity info`. `summary` und Exit-Code zählen weiter alles. Wer Infos
(`CAL9001`, `CC0001`, …) aus dem JSON liest, muss `--show-info` ergänzen.

**Falsche Meldungen behoben**
- `CAL0116`: `HASTABLECONNECTION`, `CHANGEUSERPASSWORD`, `SETUSERPASSWORD`, `DATAFILEINFORMATION`,
  `COPYCOMPANY`, `LASTUSEDROWVERSION`, `MINIMUMACTIVEROWVERSION` und `DATABASE.` als Empfänger
  (`DATABASE.USERSECURITYID`) sind bekannt (N1).
- `CAL0116`: Das Argument von `Rec."SECURITYFILTERING"("SECURITYFILTERING")` wird nicht mehr als
  undeklarierter Name gemeldet (N2).
- `CAL0116`: Ein Name, der in derselben Prozedur schon als fehlendes Feld (`CAL0101`) gemeldet wurde,
  wird unqualifiziert nicht noch einmal gemeldet (`Cmp2."Missing Fld" := "Missing Fld"`, N4).
- `CAL9001`: In Query-Triggern sind die Spalten bekannt, ebenso `SETFILTER`/`SETRANGE` ohne
  `CurrQuery.` (N7).

**Fehlende Meldung behoben**
- `CAL0105`: Der Rückfall auf die Systemfunktion bzw. Record-Methode gilt nur, wenn deren
  Argumentzahl passt. `Clear(Txt, 1, 2)` neben `LOCAL PROCEDURE Clear(Rec; Other)` wird wieder
  gemeldet (N3).

**Ausgabe und Release**
- JSON: Jeder Diagnostic-Eintrag hat dieselbe Schlüsselreihenfolge, ob frisch analysiert oder aus dem
  Cache (N6).
- `CHANGELOG.md` liegt jetzt neben den Release-Dateien, im npm-Paket und in der VSIX (N5).
- Plattformmodell `baseline-0.11`: Der Cache wird einmal neu aufgebaut.

**Offen**
- Die zwei `CAL0114` an `TryCreate…` ohne `[TryFunction]` im Export: bitte gegen die Original-Quelle
  prüfen.
- Aufschlüsselung der partial-Coverage nach Konstrukten.

## 0.3.5 — Preview (07.12.2026)

Testlauf von 0.3.4 an einem großen NAV-2016/2018-Export (9100 Objekte). Alle Tests nutzen
anonymisierte Minimalbeispiele aus dem Testbericht.

**P1: Falsche Meldungen behoben**
- `CAL0114`: Eine Prozedur mit `[TryFunction]` ohne Rückgabewert liefert implizit Boolean
  (`IF TryDo(Rec) THEN`).
- `CAL0010`: Der Parser kennt `FOREACH x IN Liste DO …`, Vergleiche als Elemente von `IN [...]`
  (`TRUE IN [a = 1, b = 2]`) und Schlüsselwörter als Membernamen (`DateTimeKind.Local`). Eine leere
  `;`-Zeile am Ende eines VAR-Blocks wird übersprungen. Nach einem Syntaxfehler gibt es pro Anweisung
  nur noch eine Meldung, und ein `LOCAL` mitten in einer Anweisung beendet den Trigger nicht mehr: Der
  Rest der Prozedur wird weiter geprüft.
- Plattformmodell: Systemoptionstypen (`CLIENTTYPE::`, `TEXTENCODING::`, `DEFAULTLAYOUT::`,
  `REPORTFORMAT::`, `TABLECONNECTIONTYPE::`, `OBJECTTYPE::`, `TRANSACTIONTYPE::`, `SECURITYFILTER::`
  u. a.), `DEBUGGER`, `SESSION`, `TASKSCHEDULER`, `SID`, `DELETEENCRYPTIONKEY`, die Anweisung `BREAK`
  sowie `SETASCENDING`/`GETASCENDING` und das gequotete `Rec."SECURITYFILTERING"(…)`.
- Deklarationen: Query-Spalten als erstes Argument von `SETRANGE`, `SETFILTER`, `GETFILTER`,
  `COLUMNCAPTION` usw. und als Member nach `READ`; `VariableName=` von XMLport-Knoten; die Parameter
  `Index` und `Data` von `OnControlAddIn`; Report-Datenelemente mit leerer Namensspalte heißen wie ihre
  Tabelle (bisher blieben sie unbekannt, und Feldprüfungen in Reports fielen weg).
- `CAL0116` nennt bei `X::Member` die Option „Systemoptionstyp“ statt nur „Systemfunktion“ und rät
  keinen ähnlichen Namen mehr (`IsClientType`).

**P2**
- `CAL0105`: Eine eigene Prozedur mit dem Namen einer Systemfunktion oder einer Methode bzw. Prozedur
  des impliziten Records gewinnt nur noch bei passender Argumentzahl (`LOCAL PROCEDURE Clear()` und
  `CLEAR(Txt)`; Page-Prozedur `AutofillQtyToReceive()` ruft die gleichnamige Tabellenprozedur). Nach
  einer falschen Argumentzahl folgen keine `CAL0106`/`CAL0108` mehr. „An integer value“.
- `CAL0001`: `]]` in eckig geklammerten Feldnamen (`[p_tag[alpha]]{0}]`), Key-Zeilen ohne Felder
  (`{ No ; }`) und Objektköpfe in eckigen Klammern (`OBJECT [XMLport 50000 Name ]`).
- `CC0002`: Unqualifizierte Record-Methoden (`IF FINDFIRST THEN;`, `IF INSERT THEN;`) gelten als
  Seiteneffekt.

**P3**
- `CAL0102`: Systemtabellen von NAV 2013–2018 per Name (`"Aggregate Permission Set"` u. a.);
  `Table0` bekommt eine eigene Meldung.
- `CAL0006`: eine Meldung pro Zeile statt pro Zeichen.
- `CC0001`/`QC0001`: Markervariablen wie `"+++ ISV +++"` sind ausgenommen.
- CLI: Die JSON-Ausgabe enthält Infos nur noch mit `--show-info` bzw. `--severity info` (wie die
  Textausgabe; `summary` zählt weiter alles). `CAL9001` erscheint einmal pro Datei und Name mit der
  Anzahl. Die Reihenfolge der Diagnostics ist zwischen Läufen stabil. `--severity=error` geht auch.
  docs/cli.md nennt die Zählweise der Positionen (Text ab 1, JSON ab 0).
- `build`: `symbols.json` wird kompakt geschrieben (ohne Einrückung).
- Plattformmodell `baseline-0.10`: Der Cache wird einmal neu aufgebaut.

**Nicht umgesetzt**
- `init` schlägt noch keine `platform.objects` vor.
- Eine geänderte `calconfig.json` entwertet den Ergebnis-Cache weiterhin komplett.

## 0.3.4 — Preview (03.12.2026)

Testlauf von 0.3.3 am echten Navision-4.0-SP3-Projekt. Alle Tests nutzen anonymisierte Minimalbeispiele.

**Falsche Meldungen behoben**
- `CAL0118`: Ein Optionsmitglied, das wie eine Zahl heißt, ist ein Name und kein Zahlenwert
  (`"Rounding Factor"::"1000"` bei `None,1,1000,1000000`, `"Order Rhythm"::"28"` bei `7,14,21,28`).
  Erst wird nach dem Namen gesucht, dann der Zahlenbereich geprüft. `Kind::7` ohne Anführungszeichen
  bleibt ein Syntaxfehler.
- `CAL0105`: Außerhalb von Tabellen gewinnt eine eigene Prozedur gegen eine Methode oder Prozedur des
  impliziten Records gleichen Namens (Codeunit mit `TableNo`: `LOCAL PROCEDURE Reset(VAR ...)`,
  `GetItem(ItemNo)` neben einer Tabellenprozedur `GetItem` mit zwei Parametern). Felder des Records
  gewinnen weiterhin. Abgeleitet aus Standardcode, in C/SIDE nicht geprüft.
- `CalcFormula`/`TableRelation`: Ein Feldname mit zwei Leerzeichen (`FIELD(Contact  No.)`) wird jetzt
  gefunden.

**Erkennung**
- `CAL0116` gilt wieder in Forms, Pages und Reports, aber nur wenn der Name sicher in keinem der
  möglichen impliziten Records vorkommt: Quelltabelle, alle Datenelement-Tabellen und die Tabelle der
  Request-Form müssen Tabellen des Exports sein, und der Name ist keine Record-Methode. Damit werden
  `"Insert Datex"`, `"Serial Nox"` oder `CloseActionx` in einer Page ohne SourceTable wieder gemeldet.
  Liegt ein Datenelement auf einer Systemtabelle (z. B. `Integer`) oder außerhalb des Exports, oder
  geht es um Matrix-Records von Unterformularen, bleibt es bei der Info `CAL9001`. Das ist ein
  bewusster Kompromiss gegen Fehlalarme (siehe docs/rules/core.md).

**Meldungen und CLI**
- `CAL9001` bei `X.Proc := Wert` nennt den Grund („its only parameter 'Object' is VAR“ bzw. die
  Parameterzahl).
- `calcheck rebuild` schreibt den Deklarations-Cache wieder; das nächste `check` ist nicht mehr kalt.
- `--help` sagt, dass `watch` kein `--timeout` annimmt.
- README: Abschnitt zu Errors, Warnings und Infos und wann sie das Gate scheitern lassen.

## 0.3.3 — Preview (26.11.2026)

Testlauf von 0.3.2 am echten Navision-4.0-SP3-Projekt. Alle Tests nutzen anonymisierte Minimalbeispiele.

**Wichtig für Gates:** `CAL0113`–`CAL0118` sind Warnings. Ein Gate, das nur auf Errors prüft, sieht
sie nicht. Sie lassen den Lauf nur scheitern mit `--warnings-as-errors` oder wenn sie im Ruleset auf
`Error` gestellt werden.

**Verhaltensänderung**
- `CAL0116` (nicht deklarierter Name) gilt wieder nur in Tabellen und Codeunits. In Forms, Pages und
  Reports sind die impliziten Namen (Matrix-Records, Request-Form-Rec, Trigger-Parameter,
  Datenelement-Records in Prozeduren) noch nicht vollständig modelliert. Dort wird ein unbekannter
  Name wieder als Info `CAL9001` gemeldet. Tippfehler (`CAL0115`) werden dort weiter gefunden.
  Grundsatz ab jetzt: Regeln, die auf einem unsicheren Modell beruhen, kommen zuerst als Info.

**Falsche Meldungen behoben**
- `CloseAction` ist impliziter Parameter von `OnQueryCloseForm` und `OnQueryClosePage`
  (Typ ACTION, `CloseAction = ACTION::LookupOK`).
- Argumente einer Methode auf einem Empfänger unbekannten Typs
  (`CurrForm.Ctrl.MatrixRec.SETFILTER("Period Start",...)`) erzeugen keine Namensmeldungen mehr.
- Codeunit mit `TableNo`: `Rec` und seine Felder und Methoden (`FIELDCAPTION(Blocked)`) sind in allen
  Prozeduren sichtbar, nicht nur in `OnRun`.
- Export-Parser: In Werten in eckigen Klammern ist `]]` ein maskiertes `]`
  (`InitValue=[!"#$%&'()+,-./:;<=>[\]]^_{}~]`).

**Aus deinen Antworten und Beispielen**
- Menüpunkte klassischer Forms (`Menu=MENUITEMS { { ID=48; ... OnPush=... } }`) wurden nicht
  erkannt, weil C/SIDE dort keine Positionsspalten schreibt. Ihr Code wird jetzt geprüft
  (Ursache für L-Form, FOR11102049).
- `RDLDATA` endet auch mit `END_OF_RDLDatA` (Groß-/Kleinschreibung egal); das war der Parse-Rest in
  REP50070.
- `Attachment.HASVALUE` in einem Datenelement `Attachment`, dessen Tabelle ein BLOB-Feld
  `Attachment` hat: gemeint ist das Feld, kein CAL0101 mehr (REP5181).
- `Progressbar.BarSize := 1;` kompiliert in NAV: Zuweisung an eine Prozedur mit genau einem
  Wertparameter gilt als Aufruf, der Wert wird gegen den Parameter geprüft. Andere Fälle bleiben
  ein Info-Hinweis.

**Neue Prüfung**
- `CAL0118` (Warning, konfigurierbar): Zahlenwert jenseits des OptionStrings eines eigenen Feldes oder
  einer Optionsvariablen (`Type::"7"` bei fünf Werten). Zahlenwerte für leere Optionen bleiben gültig,
  Systemtabellen akzeptieren weiter jeden Zahlenwert.

**CLI**
- `calcheck watch --timeout` wurde still ignoriert und bricht jetzt mit einer klaren Meldung ab
  (Exit 2). `--timeout` gilt für `check`, `symbols`, `build` und `rebuild`.

## 0.3.2 — Preview (26.11.2026)

Testlauf von 0.3.1 am echten Navision-4.0-SP3-Projekt. Alle Tests nutzen anonymisierte Minimalbeispiele.

**Verhaltensänderung seit 0.3.1 (zur Erinnerung)**
- `CAL0113`–`CAL0117` sind Warnings. Ein Gate nur auf Errors sieht sie nicht; sie wirken mit
  `--warnings-as-errors` oder wenn sie im Ruleset auf `Error` gestellt werden.

**Falsche Meldungen behoben**
- Optionen von Systemtabellen (nicht im Export): Namen hängen von der Sprache der Installation ab.
  Deutsche Namen der Tabelle Date (`"Period Type"::Jahr`, `Tag`, `Woche`, `Monat`, `Quartal`) und
  Zahlenwerte (`Object.Type::"9"`) werden akzeptiert; ein unbekannter Name ist die neue Warning
  `CAL0117` statt Error `CAL0107`.
- Zahlenwerte jenseits des OptionStrings (`"Cross-Reference Type"::"4"` bei vier Optionen) sind
  gültig: C/SIDE schreibt so Werte ohne Namen. Ein Zahlenwert für einen benannten Wert bleibt CAL0107.
- `DIALOG.CONFIRM`, `DIALOG.STRMENU`, `SYSTEM.ENVIRON` sind bekannt.
- Implizite Trigger-Parameter in Forms, Pages und Reports: `Steps` (OnNextRecord), `Which`
  (OnFindRecord), `Text` (OnLookup, OnFormat, OnAfterInput, OnInputChange), `BelowxRec`
  (OnInsertRecord, OnNewRecord).
- Argumente einer unbekannten Methode (`R.SETCURRENTKEYS(Code)`) erzeugen keine Folgemeldungen
  CAL0115/CAL0116 mehr; die Methode selbst bleibt CAL0101.

**Erkennung**
- Tippfehler in Report-Code werden wieder erkannt (CAL0115), auch wenn ein Datenelement auf einer
  Systemtabelle (z. B. `Integer`) liegt. 0.3.1 hatte die Prüfung für solche Reports abgeschaltet.
- `CAL0116` gilt jetzt auch in Forms, Pages und Reports (alle Datenelement-Namen bekannt, Objekt
  vollständig): `"Insert Datex"` in `OnAfterGetRecord` wird gemeldet.

**Meldungstexte**
- Verweis auf ein Objekt mit doppelter Objekt-ID: CAL0102 nennt die doppelten Dateien statt
  „not part of the analysed files“.
- CAL9001 bei `Codeunit.Prozedur := Wert` sagt, dass C/SIDE die Zeile vermutlich nicht kompiliert.
- CAL0101 in `TableRelation`/`CalcFormula` zitiert den Feldnamen wie im Quelltext (Leerzeichen).
- `calcheck rules` ohne `calconfig.json` gibt keinen Hinweis auf den Explorationsmodus mehr aus.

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
