# ADR-0003: CP850-Quellmodell und Editor-Encoding

Status: angenommen (S00-Spike); Editorteil durch CI-E2E abzusichern

## Entscheidung
- Dekodierung ausschließlich über `iconv-lite` mit explizitem `cp850`; kein UTF-8-Fallback, keine automatische Erkennung (WS-006, WS-007).
- `SourceFile` hält Rohbytegröße, SHA-256 der Rohbytes, dekodierten Text und `LineMap` getrennt. Quelldateien werden vom Analysekern nie geschrieben.
- CP850 ist ein Einbyte-Zeichensatz, jedes Byte ergibt genau ein BMP-Zeichen. Daher gilt: UTF-16-Offset = Byteoffset. Separate Byteoffsets im JSON sind für CP850 identisch und werden erst mit weiteren Encodings ausgegeben.
- Zeilenenden CRLF, LF und CR werden erkannt, nie normalisiert (WS-009). Positionen sind nullbasiert, UTF-16, Ende exklusiv (CLI-008).
- `findUnencodable()` meldet nicht in CP850 darstellbare Zeichen (z. B. `€`, Gedankenstrich) mit Offset; `encode()` verweigert verlustbehaftetes Schreiben (WS-010). Die Editor-Warnung vor dem Speichern folgt in S02.
- VS Code: Die Einrichtung schreibt nach Zustimmung `"files.encoding": "cp850"` und `"files.autoGuessEncoding": false` in `.vscode/settings.json` des Projekts. `cp850` ist ein eingebautes VS-Code-Encoding. Der E2E-Test prüft gegen VS Code 1.95.0 (Mindestversion), dass `Straße` korrekt geladen wird. Spracheigene Encoding-Overrides (`[cal]`) werden bewusst nicht verwendet, da VS Code die Sprache erst nach dem Dekodieren bestimmt.

## Bekanntes Risiko
CP858 (CP850 mit `€` auf 0xD5) ist in manchen Installationen üblich und nicht byteweise unterscheidbar. Wird als eigenes Encoding erst nach Nachweis ergänzt.
