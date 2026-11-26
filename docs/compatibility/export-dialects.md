# Inventar der Exportdialekte

| Dialekt | Erkennung | Status | Anmerkung |
|---|---|---|---|
| Klassischer TXT-Export (C/SIDE „Export als TXT“), CP850, ein Objekt je Datei | `OBJECT <Typ> <Id> <Name>` in Zeile 1 | unterstützt (synthetisch getestet) | Standardeingang (§3.4) |
| Sammelexport mehrerer Objekte in einer Datei | mehr als ein Objektkopf | erkannt, abgewiesen (`CAL0002`) | Ein Objekt je Datei ist Vorgabe (WS-003) |
| `ExportToNewSyntax` (Txt2Al-Vorstufe, NAV 2016+) | `OBJECT`-Kopf, Abweichungen in Properties/IDs | **nicht verifiziert** | Keine stillschweigende Gleichbehandlung; Erkennung folgt mit echten Beispielen |
| Exporte ohne `@`-IDs (ältere Builds, NAV 2009) | fehlende `@nnn` | vom Parser toleriert, unverifiziert | Fixtures erforderlich |
| UTF-8 / CP1252 / CP858 | nicht automatisch unterscheidbar | nicht unterstützt | WS-007: keine falsche Sicherheit |

## Offene Fragen an echte Exporte
1. Verschachtelung von `{ }`-Kommentaren in C/SIDE.
2. Umbruchregeln für lange Schlüssel- und Property-Werte.
3. Form-/Dataport-Abschnitte (`SECTIONS`, `REQUESTFORM`) in NAV 2009.
4. Kennzeichen von `ExportToNewSyntax`-Dateien.
5. Zeilenaufbau von Report-`LABELS`, Form-`MENUITEMS` und Dataport-`FIELDS` (S03 nimmt einen Aufbau an; `MENUITEMS` seit 0.3.1 wie Form-Controls `{ Id ; MenuItem ; Eigenschaften }`).
6. Schreibweise von Trennzeichen-Properties in Dataports (z. B. `FieldSeparator`), die selbst `;` enthalten können.
7. Ob NAV 2009 R2 Reports `REQUESTPAGE` und `RDLDATA` neben `SECTIONS` exportiert.
