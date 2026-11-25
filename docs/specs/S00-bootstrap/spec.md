# S00 — Bootstrap, Verträge und Machbarkeit: Spezifikation

Anforderungen: WS-006, WS-007, WS-008, WS-009, WS-010, CLI-008, §2.2, §3.1–§3.4, §9.1, §9.2, §10.1

## Verhalten
- Das Repository ist ein TypeScript-Monorepo; Kern-, CLI- und LSP-Tests laufen mit `npm ci && npm test` ohne NAV, ohne VS Code und ohne Netzwerk.
- Exportdateien werden als CP850 dekodiert; Rohbytes, Text, Positionsabbildung und Hash sind getrennt.
- Alle neun RTC-Profile sind im Plattformmodell und in der Kompatibilitätsmatrix mit ehrlichem Status angelegt.
- Die Parsertechnologie ist per ADR entschieden; Exportdialekte und offene Risiken sind inventarisiert.
- Es gibt synthetische, provenienzdokumentierte Fixtures (Tabelle, Codeunit, Page) als CP850-Bytes mit CRLF.

## Nichtziele
Echte Kundenexporte, Profilnachweise (`tested`), Editor-Speicherwarnung (S02), Lizenzentscheidung (Releasegate).

## Abnahmefälle
- **A1** Given ein frischer Checkout, When `npm ci && npm test`, Then alle Tests laufen ohne NAV/VS Code.
- **A2** Given alle 256 Bytewerte, When CP850 dekodiert und wieder kodiert, Then sind die Bytes identisch.
- **A3** Given die Bytes `8E 99 9A 84 94 81 E1`, When dekodiert, Then ergibt sich `ÄÖÜäöüß`.
- **A4** Given Text mit `€`, When kodiert werden soll, Then wird mit Position abgelehnt statt `?` zu schreiben.
- **A5** Given CRLF-, LF- und CR-Zeilenenden, When Offsets in Positionen umgerechnet werden, Then stimmen Zeile/Spalte (UTF-16) und es wird nichts normalisiert.
- **A6** Given die Matrix, Then enthält sie alle neun Profile, keines ohne Nachweis über `planned`.
- **A7** Given die UTF-8-Fixturequellen, When `build-fixtures --check`, Then sind die eingecheckten CP850-Dateien byte-identisch.
