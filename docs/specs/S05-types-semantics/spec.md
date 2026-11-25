# S05 — Typmodell und semantische Checks

Status: implementiert (Preview). Basis: S04.

## Ziel
Deklarierte Typen werden für sichere, lokal beweisbare Fehler genutzt: falsche Argumentanzahl,
`VAR`-Verletzungen, unpassende Literale, falsche Option-Mitglieder, Indexfehler, Rückgaben ohne
Rückgabetyp und Datentypen, die es im Zielprofil nicht gibt. Alles, was das Typmodell nicht sicher
kennt, bleibt unbekannt und erzeugt keine Folgefehler.

## Anforderungen (IDs aus dem Plan)
| ID | Umsetzung in S05 |
|---|---|
| LNG-008 | Argumentanzahl für Benutzerprozeduren (auch `Proc;` und `x := Obj.Proc` ohne Klammern) und dokumentierte Record-Methoden (CAL0105); `VAR`-Argumente müssen Variablen/Felder/Array-Elemente sein (CAL0106); Literal-Zuweisungen (CAL0108, CAL0109); `EXIT(Wert)` ohne Rückgabetyp (CAL0110); Arrays und Indexzugriffe (CAL0111). |
| LNG-009 | Record-Methoden mit Feldargumenten (`SETRANGE`, `CALCFIELDS`, …) bleiben Sonderregeln; Arity-Tabelle `RECORD_METHOD_ARITY` mit variadischen Methoden statt erzwungener Signatur. Methoden ohne Eintrag werden nicht geprüft. |
| LNG-010 | Option-Mitglieder von Feldern und Option-Variablen (CAL0107); Text/Code-Längen (CAL0109); Text/Code-Indexzugriff liefert `Char`. |
| LNG-011 | Einfache `TableRelation` (`Tabelle`, `"Tabelle"."Feld"`) an Feldern und Elementen gebunden (CAL0101/CAL0102, Referenzen); bedingte Relationen und `CalcFormula` bleiben gezählte Grenze. Mitglieder von Page/Report/XMLport/Query-Variablen: Prozeduren gebunden, bekannte Built-ins akzeptiert, Unbekanntes als CAL9001. |
| LNG-014 | Profil-Gates für Datentypen und Attribute (CAL0013): Query/FilterPageBuilder ab NAV 2013, Notification ab NAV 2017, DotNet ab NAV 2009 R2, Form/Dataport bis NAV 2009 R2, `[TryFunction]` ab NAV 2016. Nur mit bestätigtem Profil. |

## Nicht-Ziele
- Vollständige Ausdruckstypisierung (Operatoren auf nicht-literalen Ausdrücken, implizite Konvertierungen).
- Signaturen globaler Systemfunktionen (`FORMAT`, `STRSUBSTNO`, …).
- Mitglieder von DotNet/Automation/RecordRef/Variant und Client-Objekten (`CurrPage`, `CurrReport`).
- `CalcFormula`, bedingte `TableRelation`, `RunPageLink`/`SubPageLink`.

## Grenzen
Die Plattformdaten (`baseline-0.3`) sind aus der dokumentierten Funktionsreferenz zusammengestellt
und nicht gegen echte Exporte bzw. C/SIDE geprüft. Profil-Gates decken nur gut dokumentierte Fälle ab.
