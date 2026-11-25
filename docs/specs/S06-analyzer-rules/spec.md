# S06 — Analyzer, Regelkatalog und Konfiguration

Status: implementiert (Preview). Basis: S05.

## Ziel
Optionale Cops sind getrennt von Core-Diagnosen, über Presets und ein versionierbares Projekt-Ruleset
steuerbar und verhalten sich im Editor und in `calcheck` identisch. Konfigurationsfehler werden nie
still ignoriert, und Core-Fehler lassen sich nicht wegkonfigurieren.

## Anforderungen (IDs aus dem Plan)
| ID | Umsetzung in S06 |
|---|---|
| ANA-001 | Cops laufen nach der Bindung; `analysis.enabled: false` oder leere `analyzers` schalten nur Cops ab. |
| ANA-002 | Gruppen `CALCodeCop`, `CALQualityCop`, `CALCompatibilityCop`, `CALUICop` als stabile Namen. |
| ANA-003 | Eigene IDs (`CC`, `QC`), keine Microsoft-AL-Regel-IDs oder -Namen. |
| ANA-004 | Katalog mit ID, Gruppe, Kategorie, Titel, Beschreibung, Aktion je Preset, Profilbereich, Konfidenz, Beispielen, Hilfelink und Fixsicherheit (`no-fix`). |
| ANA-005 | Aktionen `Error`, `Warning`, `Info`, `Hidden`, `None`; Hidden wird im Editor und in der Textausgabe nicht angezeigt. |
| ANA-006 | Unbekannte IDs, Aktionen, Schlüssel, Duplikate, ungültiges JSON, URLs und Pfade außerhalb des Projekts → CAL0007 an der Stelle im Ruleset; CLI Exitcode 2. Unbekannte Analyzer in `calconfig.json` bereits seit S01. |
| ANA-007 | Produktdefault < Preset < Ruleset; die UI schreibt `calconfig.json`/`cal.ruleset.json`. |
| ANA-008 | Core-Regeln nur verschärfbar; CAL9xxx zusätzlich `Hidden` (Zähler bleiben). |
| ANA-009 | `calcheck rules`, Editorbefehle *Analyzer konfigurieren*, *Regel konfigurieren* (auch als Schnellkorrektur), *Ruleset öffnen*; JSON-Schema mit IntelliSense; Ruleset-Änderungen lösen Neuanalyse aus. |
| ANA-010 | Default `legacy-safe`: Cops nur als Info; `recommended`, `strict`; keine nicht implementierten Regeln. |
| ANA-011 | `warningsAsErrors` bleibt reines Gate (unverändert seit S01). |
| ANA-012 | Erstkatalog, von Timo am 25.11.2026 freigegeben: CC0001, CC0002 (heuristisch), QC0001. |

## Nicht-Ziele
- Unterdrückungen/Baseline (ANA-011 zurückgestellt), automatische Fixes.
- Namenskonventionen und weitere Regeln ohne belastbaren Nachweis.
- Remote-Rulesets, `includedRuleSets`, `generalAction`.
