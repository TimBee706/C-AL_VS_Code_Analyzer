# S07 — Headless-Build, Pakethärtung und Agenten

Status: implementiert (Preview). Basis: S06.

## Ziel
Ein frischer Exportordner lässt sich ohne VS Code einrichten, prüfen und bauen. Ergebnisse sind
maschinenlesbar und unterscheiden Befunde, Konfigurations-/Infrastrukturfehler und Abbruch eindeutig.
Agenten bekommen einen dokumentierten, sicheren Ablauf.

## Anforderungen (IDs aus dem Plan)
| ID | Umsetzung in S07 |
|---|---|
| CLI-001 | Alle Befehle: `init`, `doctor`, `symbols`, `check`, `build`, `rebuild`, `watch`, `rules list` (auch `rules`, `rules <id>`). |
| CLI-002 | Gemeinsame Optionen unverändert; neu `--target`, `--dry-run` (init), `--timeout`. |
| CLI-003 | `init` überschreibt nie (Exit 3); `rebuild` löscht weiterhin nur markierte werkzeugeigene Ordner (seit S01, Test besteht). |
| CLI-004 | Jeder Lauf liest die Quellen; Pakete sind Cache. Gelöschte Quellen und Profilwechsel → `stale` mit Grund (CLI-Test). |
| CLI-005 | Warnungen → 0, Befunde → 1, Konfiguration/I/O/Tool → 2, `init` auf vorhandener Konfiguration → 3, Abbruch/Timeout → 4. |
| CLI-006 | unverändert (S01/S05); `watch` übernimmt `--strict-coverage`/`--warnings-as-errors` je Lauf. |
| CLI-007 | JSON nur auf stdout; `watch --format json` als NDJSON-Protokoll `calcheck-watch/1` (siehe design.md). |
| CLI-009 | VS-Code-Taskprovider `calcheck` (check, build) mit Problem-Matcher `$calcheck`; nie Standardtask; in nicht vertrauenswürdigen Arbeitsbereichen nur `check`. |
| CLI-010 | `docs/agents.md`: sicherer Ablauf, Rezepte für Claude Code, Copilot CLI und CI; keine erfundenen Agentenbefehle. |
| CLI-011 | Abbruch und Timeout melden `status: "cancelled"` mit `reason`, nie `passed`; interne Fehler → `tool-error`. |
| PKG-008 | Paketstatus über CLI geprüft: `complete` nur ohne Extraktionslücken, `stale` nach Änderungen. |

## Nicht-Ziele
- Installer/npm-Veröffentlichung des CLI (Release, S10).
- Live-Ausführung der Rezepte in Copilot CLI/Claude Code (manuell, noch offen).
