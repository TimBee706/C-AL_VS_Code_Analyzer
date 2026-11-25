# ADR-0004: Namensauflösung im Durchstich und Umgang mit Unbekanntem

Status: angenommen für S01; Vorrangregeln werden in S04 (LNG-006) gegen Referenzverhalten belegt

## Entscheidung
Reihenfolge für einfache Namen in Table-/Codeunit-Code:
1. Felder/Prozeduren/Recordmethoden der `WITH`-Kontexte (innerster zuerst),
2. lokale Variablen, Parameter, benannter Rückgabewert,
3. globale Variablen,
4. implizite Variablen (`Rec`, `xRec`, `CurrFieldNo` in Tabellen; `Rec` im `OnRun` einer Codeunit mit `TableNo`),
5. implizite Record-Mitglieder der eigenen Tabelle,
6. eigene Prozeduren,
7. Systemfunktionen des Plattformmodells.

Nicht auflösbare **einfache Namen** sind im Preview eine Analysegrenze (`CAL9001`, info, `coverage.unresolvedNames`), kein Fehler – das Built-in-Modell ist noch nicht `tested`. **Member-Zugriffe** auf eine vollständig extrahierte Tabelle oder Codeunit, die weder Feld, Prozedur noch Built-in sind, sind sichere Fehler (`CAL0101`/`CAL0103`). Fehlt das referenzierte Objekt, gibt es genau einen Fehler an der Deklaration (`CAL0102`) und keine Folgefehler. Unbekannte Typen propagieren als `unknown`.

Nur Table und Codeunit werden im Durchstich gebunden; andere Objektarten werden nach Identität indiziert und als Coveragegrenze ausgewiesen (`CAL9002`).
