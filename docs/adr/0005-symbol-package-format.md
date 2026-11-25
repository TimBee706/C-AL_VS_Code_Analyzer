# ADR-0005: Format und Veröffentlichung der Symbolpakete

Status: angenommen (S01)

## Entscheidung
```
.calpackages/
  .cal-workbench                  Werkzeugmarker (nur markierte Ordner werden geschrieben/gelöscht)
  manifest.json                   Schema-, Tool-, Modell-, Profil-, Konfigurationsversion, Quelleninventar mit SHA-256, Status, Coverage
  generations/<16 hex>/symbols.json   Objekte mit Feldern, Prozeduren, globalen Variablen, Positionen
```
- Generation = erste 16 Zeichen des semantischen Hashes über sortierte Inhalte (ohne Zeitstempel, PKG-011). Gleicher Inhalt → gleiche Generation, kein erneutes Schreiben.
- Veröffentlichung: Staging-Ordner → `rename` zur Generation → temporäres Manifest → `rename` über `manifest.json`. Abbruch vor dem Manifesttausch lässt den vorherigen Stand gültig (PKG-006). Aktuelle und vorherige Generation bleiben erhalten.
- Schreibsperre `.lock` (exklusives Anlegen, PID + Zeit; verwaiste Sperren nach Prozessende oder 10 min) für CLI und Editor gemeinsam.
- `stale` wird beim Lesen gegen das aktuelle Dateiinventar berechnet (geändert, hinzugefügt, gelöscht, Profil/Konfiguration/Tool geändert); `partial` bedeutet Extraktionslücken (PKG-008).
- Pakete sind Cache: `check`/`build` lesen immer alle Quelldateien (CLI-004). Inkrementelle Aktualisierung pro Datei folgt in S03 (PKG-007).
- Pakete enthalten absolute Datei-URIs und Quellnamen → vertraulich, nicht versionieren (PKG-012).
