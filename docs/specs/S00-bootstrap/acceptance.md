# S00 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22.23.5, `npm test` → **9 Testdateien, 53 Tests bestanden**.
CI (Windows/macOS, Node 24) wird mit dem Pull Request ausgeführt; Ergebnis dort.

| Fall | Ergebnis | Nachweis |
|---|---|---|
| A1 Tests ohne NAV/VS Code | erfüllt (Linux) | `npm ci && npm test` |
| A2 CP850-Roundtrip 256 Bytes | erfüllt | `packages/core/test/source-model.test.ts` |
| A3 Umlaute/ß | erfüllt | dto. |
| A4 `€` wird abgelehnt | erfüllt | dto. |
| A5 CRLF/LF/CR, UTF-16-Positionen | erfüllt | dto. |
| A6 Matrix mit 9 Profilen, ehrlicher Status | erfüllt | `docs/compatibility/matrix.md`, `platform-model/profiles.ts` |
| A7 Fixtures byte-identisch zu Quellen | erfüllt | `packages/core/test/fixtures.test.ts` |
| Editor öffnet CP850 (WS-008) | **offen**: E2E gegen VS Code 1.95.0 ist geschrieben, aber im Container nicht ausführbar (Download blockiert); läuft im CI-Job `vscode-e2e` | `packages/vscode/test-e2e/` |

## Offene Grenzen
- Keine echten Exportfixtures → alle Profile `planned` (Releaseblocker, sichtbar in der Matrix).
- Parser-Risiken laut ADR-0002 sind unbestätigt.
