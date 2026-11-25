# S09 — Abnahme

Testlauf: 25.11.2026, Linux-Container, Node 22 → **183/183 Tests bestanden** (`npm test`), Typecheck sauber.
VS-Code-E2E (`packages/vscode/test-e2e/run.mjs`, um Tasks, Befehle und Übersicht erweitert) **nicht
ausgeführt**: der Container erreicht update.code.visualstudio.com nicht, GitHub Actions ist durch die
Kontoabrechnung blockiert.

| Abnahmekriterium (Plan S09) | Ergebnis | Nachweis |
|---|---|---|
| Frische Installation bis erstem Paket ohne JSON-Handarbeit | erfüllt auf Logikebene: Übersicht/Statusleiste führen zu **Projekt einrichten** (Profil per Auswahl, Vorschau, Zustimmung) und danach zu **Symbolpakete erstellen**; nicht in echter VS-Code-Instanz durchgespielt | `s09-ux.test.ts` „a fresh folder offers setup“, `s09-overview.test.ts` |
| Keine globale TXT-Übernahme | erfüllt (seit S01), Manifest-Test | `s09-ux.test.ts` |
| Bestehende Tasks bleiben erhalten | erfüllt: Kommentare, fremde Tasks und deren Default bleiben; Datei sonst byteweise gleich | `s09-ux.test.ts` „keeps existing tasks …“ |
| Eingeschränkte Analyse klar erkennbar | erfüllt: benannte Einschränkungen oben in der Übersicht, Warnsymbol in der Statusleiste; S03 zeigt ehrlich „Abdeckung unvollständig“ (10 nicht unterstützte Konstrukte) | `s09-overview.test.ts` |
| Fehlerhilfe führt zur tatsächlichen Ursache | erfüllt: Konfigurationsfehler mit Pfad und Link zur Datei, Paketstatus mit konkretem Grund (z. B. Profilwechsel), Task-Fehler verweisen auf das Terminal und `calconfig.json` | `s09-overview.test.ts` „names the actual cause“ |
| Alle F1-Befehle, Übersetzung, Trust, Theme | erfüllt auf Manifest-/Renderebene (Tests); Sichtprüfung der Themes offen | `s09-ux.test.ts` |

## Offen
- E2E-Lauf und Sichtprüfung in Light/Dark/High-Contrast (braucht CI oder einen Rechner mit VS Code).
