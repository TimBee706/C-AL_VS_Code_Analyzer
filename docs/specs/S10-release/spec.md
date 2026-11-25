# S10 — Performance, Kompatibilität und Release

Status: implementiert; **1.0 nicht freigegeben** (Preview 0.1.0, siehe [Releasegates](../../release/gates.md)). Basis: S09.

## Anforderungen (Plan §9, §10.2 S10, §11)
| Bereich | Umsetzung |
|---|---|
| RTC-Matrix | [matrix.md](../../compatibility/matrix.md) für alle neun Profile und fünf Bereiche aktualisiert; ehrlich `experimental`, Blocker benannt. |
| Fuzztests (§9.1) | 360 deterministische Mutationen über alle Objektarten durch die volle Analyse; pathologische Tiefe/Länge; 500 zufällige Konfigurationen. |
| Lasttests (§9.3) | `scripts/bench-load.mjs`: Kaltbuild mit 2 009 und 10 009 synthetischen Dateien, Zeit und Spitzenspeicher. |
| E2E | Suite seit S09 erweitert; **nicht ausgeführt** (Download im Container blockiert, CI blockiert). |
| Lizenz/Attribution | Lizenzprüfung aller gebündelten Pakete gegen eine Erlaubnisliste, `THIRD-PARTY-NOTICES.md` (Repo und VSIX); Projektlizenz MIT (Entscheidung Timo, 25.11.2026); `release.mjs --check` prüft gleiche Lizenz in allen Paketen. |
| Versionierte Artefakte | `scripts/release.mjs`: Einzeldatei-CLI, VSIX, Notices, `SHA256SUMS`, `release.json`; Versionsgleichheit geprüft. |
| Deinstallation | [uninstall.md](../../uninstall.md); Test gegen globalen Zustand und Schreiben außerhalb des Projekts. |

## Given/When/Then
- Given zufällig beschädigte Exporte, When analysiert, Then keine Ausnahme, Diagnosen innerhalb des Texts, jede Datei < 5 s.
- Given 20 000 verschachtelte Klammern oder eine Kette aus 30 000 Membern/Aufrufen/Operatoren, Then eine Diagnose „analysis limit reached“, kein Stapelüberlauf.
- Given zwei Tabellen mit gleichem Namen und `DATABASE::"Name"`, Then CAL0102 nennt die Mehrdeutigkeit mit beiden IDs.
- Given eine nicht erlaubte Lizenz in einem gebündelten Paket, Then `release.mjs --check` schlägt fehl (Teil von `npm test`).

## Nicht-Ziele
- Veröffentlichung im Marketplace oder auf npm (braucht Lizenzentscheidung, Publisher; nicht automatisch).
- `tested`/`verified` ohne echte Exporte.
