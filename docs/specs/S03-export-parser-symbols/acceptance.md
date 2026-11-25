# S03 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22 → **90/90 Tests bestanden** (`npm test`).

| Abnahmekriterium (Plan S03) | Ergebnis | Nachweis |
|---|---|---|
| Objektart-Fixtures bestehen | erfüllt (synthetisch): Table, Page ×2, Report, XMLport, Query, MenuSuite, Codeunit; Form, klassischer Report, Dataport | `s03-object-types.test.ts` |
| Profil-Fixtures bestehen | erfüllt (synthetisch): jedes der 9 Profile ohne Fehler; erwartete CAL0012 bei NAV 2013–2015 | dto. „every RTC profile …“ |
| Unbekannte Regionen erhalten | erfüllt: unbekannter Abschnitt und unpassende Zeilen bleiben `structural-only`, gezählt | dto. |
| Mehrere Objekte pro Datei melden | erfüllt (CAL0002, seit S01) | `export-parser.test.ts` |
| Konkurrierende Paketläufe ohne Korruption | erfüllt: drei parallele Läufe, Manifest und Paket konsistent | `s03-object-types.test.ts`, `packages.test.ts` |
| Abbruch ohne Artefaktkorruption | erfüllt: Abbruch während der Bindung lässt vorherige Generation gültig | dto. |
| Strukturelle Abdeckung je RTC-Profil | **nur synthetisch**; echte Exporte fehlen → Blocker | [Matrix](../../compatibility/matrix.md) |

## Coverage der Fixtures
- `s03-object-types` (NAV2018): 0 Fehler, 0 Warnungen, alle Objekte `complete`, Coverage `partial`
  (ungebundene `SourceExpr`/`SourceField`/`DataSource`, Payload `RDLDATA`, Code in Pages/Reports nicht gebunden).
- `s03-nav2009-classic` (NAV2009R2): 0 Fehler, Form/Dataport mit Hinweis „classic-client semantics not modelled“.

## Kompatibilitätsstatus
Exportstruktur aller Profile von `planned` auf `experimental` (Teile implementiert, Lücken bekannt).
`tested` erst mit echten Exporten.
