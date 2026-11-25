# S10 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22 → **189/189 Tests bestanden** (`npm test`), Typecheck sauber.
`node scripts/release.mjs` erzeugt alle Artefakte; das Einzeldatei-CLI prüft S03 aus einem fremden
Ordner ohne `node_modules` (Exit 0).

| Abnahmekriterium (Plan S10) | Ergebnis | Nachweis |
|---|---|---|
| Sämtliche Releasegates erfüllt | **nein** – 4 Blocker offen (echte Fixtures, E2E, Projektlizenz, repräsentativer Workspace) | [gates.md](../../release/gates.md) |
| Ohne Nachweis kein „vollständig unterstützt“ | erfüllt: alle Profile `experimental`, Status „Preview“ überall | [matrix.md](../../compatibility/matrix.md), README |
| Last-/Fuzztests ohne Hänger/unbeschränkten Speicher | erfüllt auf synthetischen Daten; drei Stapelüberläufe gefunden und behoben | `s10-robustness.test.ts` |
| Versionierte VSIX/CLI-Artefakte | erfüllt (lokal, unsigniert, mit SHA-256) | `scripts/release.mjs`, `s10-release.test.ts` |
| Lizenz/Attribution | Abhängigkeiten erfüllt (14 Pakete, alle erlaubt); Projektlizenz offen | `THIRD-PARTY-NOTICES.md` |
| Saubere Deinstallation | erfüllt: kein globaler Zustand, Anleitung für Projektdateien | [uninstall.md](../../uninstall.md), `s10-release.test.ts` |

## Lastmessung (synthetisch, `scripts/bench-load.mjs`)
Xeon 2,1 GHz, 4 Kerne, Node 22, Kaltbuild `calcheck build`, NAV2018:

| Dateien | Bytes | Zeit | Spitzenspeicher (RSS) | Ergebnis |
|---|---|---|---|---|
| 2 009 | 4,2 MB | 1,4 s | 228 MiB | passed, 0 Fehler |
| 10 009 | 20,9 MB | 5,2 s | 711 MiB | passed, 0 Fehler |

Gleichförmige generierte Objekte; kein Nachweis für reale Projekte. Rohdaten: `docs/benchmarks/s10-load-*.json`.
