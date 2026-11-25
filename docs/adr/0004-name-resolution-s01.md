# ADR-0004: Namensauflösung und Umgang mit Unbekanntem

Status: angenommen (S01), erweitert in S04. Die Vorrangregeln sind durch eigene Tests festgeschrieben
(`s04-binder.test.ts`), aber **nicht** gegen das Verhalten des C/SIDE-Compilers verglichen; das bleibt
offen, bis Referenzergebnisse vorliegen (Plan §3.2, `verified`).

## Entscheidung
Reihenfolge für einfache Namen in Code aller Objektarten:
1. Felder/Prozeduren/Recordmethoden der `WITH`-Kontexte (innerster zuerst),
2. lokale Variablen, Parameter, benannter Rückgabewert,
3. globale Variablen,
4. implizite Variablen des Objekts (siehe unten),
5. Mitglieder des impliziten Records (eigene Tabelle, `SourceTable` einer Page/Form, eigener DataItem),
6. eigene Prozeduren,
7. Objekttyp-Namensräume (`CODEUNIT`, `PAGE`, `REPORT`, `XMLPORT`, `QUERY`, `FORM`, `DATAPORT`) als Empfänger,
8. Systemfunktionen des Plattformmodells.

Implizite Variablen und Records (S04):

| Objektart | Implizite Variablen | Impliziter Record |
|---|---|---|
| Table | `Rec`, `xRec`, `CurrFieldNo` | eigene Tabelle |
| Codeunit | `Rec` im `OnRun` bei `TableNo` | – |
| Page / Form | `Rec`, `xRec` (bei `SourceTable`), `CurrPage` / `CurrForm` | `SourceTable` in Objekt-, Control- und Action-Triggern, Prozeduren und `SourceExpr` |
| Report | DataItem-Namen als Records, `CurrReport`, `RequestOptionsPage` | DataItem in seinen Triggern und Spalten |
| XMLport | Table-Knoten als Records, Text-Knoten als Text, `currXMLport` | – |
| Query | `CurrQuery` | – |
| Dataport | DataItem-Namen als Records, `CurrDataport`, `CurrFile` | DataItem |

Klassische DataItems ohne `Name` heißen wie ihre Tabelle. Request-Page-Controls haben keinen impliziten Record.

`TYP::"Name"` (`CODEUNIT::"Sales-Post"`, `DATABASE::Customer`) ist ein statischer Objektverweis:
Navigation oder `CAL0102`. Andere `::`-Ausdrücke sind Option-Zugriffe; die linke Seite wird gebunden,
das Mitglied erst in S05 geprüft.

Nicht auflösbare **einfache Namen** sind im Preview eine Analysegrenze (`CAL9001`, info), kein Fehler –
das Built-in-Modell ist noch nicht `tested`. Das gilt auch für `SourceExpr`. **Member-Zugriffe** auf eine
vollständig extrahierte Tabelle oder Codeunit, die weder Feld, Prozedur noch Built-in sind, sind sichere
Fehler (`CAL0101`/`CAL0103`). Fehlt das referenzierte Objekt, gibt es genau einen Fehler (`CAL0102`)
und keine Folgefehler. Unbekannte, dynamische und externe Typen (`RecordRef`, `FieldRef`, `Variant`,
DotNet, Automation, `CurrPage` usw.) propagieren als `unknown` und werden gezählt.

Gequotete Namen sind nie Built-ins (`"FIND"` ist ein Name, nicht die Methode). Namen werden
fallunabhängig verglichen, die Originalschreibweise bleibt erhalten.
