# S09 — Produkt-UX, Onboarding und Tasks

Status: implementiert (Preview), VS-Code-E2E nicht ausgeführt (siehe acceptance.md). Basis: S08.

## Ziel
Von der frischen Installation bis zum ersten Symbolpaket ohne JSON-Handarbeit; alle F1-Befehle des
Plans vorhanden; der Projektzustand ist auf einen Blick sichtbar, eingeschränkte Analyse klar
erkennbar; bestehende Tasks und Einstellungen bleiben unberührt.

## Anforderungen (IDs aus dem Plan)
| ID | Umsetzung in S09 |
|---|---|
| UX-001 | Alle zwölf F1-Befehle: neu **Projektübersicht öffnen**, **Projekt prüfen**, **Projekt bauen**, **Projekt vollständig neu bauen**, **Buildbericht öffnen**; zusätzlich **calcheck als Standard-Buildtask verwenden**. Schreibende Befehle sind in nicht vertrauenswürdigen Arbeitsbereichen aus der Befehlspalette ausgeblendet. |
| UX-009 | unverändert (seit S01): Sprache `cal` nur für `.txt` unter einem Projekt mit Objektkopf; Test prüft, dass das Manifest `.txt` nicht global beansprucht. |
| UX-010 | Projektübersicht (Webview) mit Profil, Kodierung, Quellordnern, Symbolstatus, Analyzern/Ruleset, letztem Build, letzter Prüfung der Sitzung und Abdeckung, jeweils mit direkter Aktion. Einschränkungen (kein Projekt, ungültige Konfiguration, Profil offen, Ruleset ungültig, Pakete nicht aktuell, Abdeckung unvollständig, nicht vertrauenswürdig) stehen oben mit der konkreten Ursache; Konfigurationsfehler verlinken auf die Datei. Statusleiste zeigt Profil und Warnsymbol bei Einschränkungen, Klick öffnet die Übersicht. |
| UX-011 | Prüfen/Bauen laufen als `calcheck`-Task im Task-Terminal (Problem-Matcher `$calcheck`), mit Fortschrittsmeldung und Abbrechen; danach eine Ergebnismeldung. Live-Diagnosen bleiben im Editor, Log im Output `C/AL`. |
| UX-012 | Standard-Buildtask: Vorschau und modale Zustimmung; `tasks.json` wird nur ergänzt (Kommentare, andere Tasks, Formatierung bleiben); ein vorhandener Standard-Buildtask bleibt Standard; unlesbare Dateien werden nicht geändert; parallel geänderte Dateien werden nicht überschrieben. |
| UX-013 | Untrusted: Übersicht, Prüfen und Analyse verfügbar; Einrichten, Pakete, Bauen, Analyzer-/Task-Änderungen gesperrt (Befehl, Taskprovider, Übersicht-Buttons). Keine Downloads, keine Projektcodeausführung. |
| Übersetzung | Alle Manifest- und UI-Texte englisch und deutsch; Test erzwingt Vollständigkeit und keine veralteten Einträge. |
| Theme | Übersicht nutzt ausschließlich VS-Code-Themevariablen (Test), keine `contributes.colors`; semantische Tokens mit Standardtypen (S08). |

## Verhalten (Given/When/Then)
- Given ein Exportordner ohne `calconfig.json`, When die Übersicht geöffnet wird, Then sie zeigt „Erkundungsmodus“ und den Button **Projekt einrichten**.
- Given ein eingerichtetes Projekt ohne Pakete, When die Übersicht geöffnet wird, Then Symbolstatus `missing` mit Grund und Aktion **Symbolpakete erstellen**.
- Given ein Build und danach ein geändertes Profil, Then die Übersicht nennt „Profile changed from NAV2018 to NAV2017“ und markiert den Bericht als anderes Profil.
- Given eine `tasks.json` mit Kommentaren und eigenem Standard-Buildtask, When **calcheck als Standard-Buildtask verwenden**, Then wird nur der calcheck-Task eingefügt, der eigene bleibt Standard.
- Given ein nicht vertrauenswürdiger Arbeitsbereich, Then sind schreibende Aktionen deaktiviert, **Projekt prüfen** bleibt verfügbar.

## Nicht-Ziele
- Eigene Settings-UI: Einstellungen sind die versionierte `calconfig.json` (über Einrichtung und Analyzer-Befehle) und zwei VS-Code-Settings (`liveAnalysis.debounceMs`, `statusBar.enabled`).
- Persistenz von `check`-Ergebnissen (nur der Build schreibt einen Bericht).
