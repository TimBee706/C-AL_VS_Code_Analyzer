# Fixture-Provenienz

| Set | Inhalt | Herkunft | Rechte |
|---|---|---|---|
| `s01-basic` | Table 50000, Codeunit 50000, Page 50000, `calconfig.json` | Für dieses Projekt synthetisch geschrieben (25.11.2026) nach dem allgemein dokumentierten Aufbau von C/SIDE-Textexporten (NAV 2013–2018-Stil mit `@`-IDs). Keine Arbeitgeber-, Kunden- oder Microsoft-Objekte. | Projekteigen, frei verwendbar |

## Erzeugung

Die prüfbaren Quellen liegen als UTF-8 unter `source/` (Endung `.utf8`). `node scripts/build-fixtures.mjs`
erzeugt daraus byte-genaue CP850-Dateien mit CRLF. Der Test `fixtures.test.ts` stellt sicher, dass die
eingecheckten Bytes exakt den Quellen entsprechen (`--check`).

## Grenzen

- Die Fixtures sind **nicht** gegen echte Exporte verifiziert. Sie belegen den Analysekern, nicht die
  Kompatibilität mit einem bestimmten NAV-Build. Profile bleiben daher in der Matrix `planned`.
- Benötigt werden rechtmäßig verwendbare, anonymisierte Echt-Exporte je RTC-Profil (mindestens je eine
  Tabelle, Codeunit, Page/Form, Report, XMLport, MenuSuite). Fehlen sie, ist das ein sichtbarer Releaseblocker.
