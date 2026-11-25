# ADR-0002: Handgeschriebener Recursive-Descent-Parser in zwei Ebenen

Status: angenommen (S00-Spike, 25.11.2026)

## Kontext
C/AL-Textexporte bestehen aus zwei Sprachen: dem äußeren Objektformat (Abschnitte, Zeilen `{ … ; … }`, `Name=Wert`-Properties mit mehrzeiligen `[…]`-Werten) und eingebettetem C/AL-Code (Trigger-Properties, `CODE`-Abschnitt). Geschweifte Klammern sind außen Struktur, im Code Kommentare. Das Ende eines Triggers (`END;`) ist nur durch C/AL-Parsing bestimmbar. Gefordert sind Fehlererholung (LNG-016), exakte Positionen (LNG-002) und kein regexbasierter Semantikanalysator (§2.2).

## Betrachtete Optionen
1. Parsergenerator (ANTLR, Chevrotain, tree-sitter): einheitliche Grammatik, aber Kontextwechsel zwischen Außenformat und Code sowie die nicht-kontextfreie Erkennung des Triggerendes erfordern Lexer-Modi bzw. externe Scanner. Zusätzliche Laufzeit-/Lizenzabhängigkeit, Fehlererholung schwer zu steuern.
2. **Handgeschriebener Scanner für das Außenformat + handgeschriebener Recursive-Descent-Parser mit lazy Tokenstrom für C/AL.**

## Entscheidung
Option 2. Der Exportscanner ruft für jeden Trigger und den `CODE`-Abschnitt den C/AL-Parser ab der aktuellen Position auf; der Parser tokenisiert *lazy* und meldet die Endposition des letzten konsumierten Tokens zurück. Lexerfehler hinter dieser Position werden verworfen. Alle Knoten tragen absolute UTF-16-Offsets des dekodierten Texts.

Fehlererholung: Synchronisation auf `;` bzw. `END` auf gleicher Blocktiefe; Rekursionstiefe auf 256 begrenzt (Fuzz-/DoS-Schutz). Ein Syntaxfehler markiert nur die Datei als Extraktionslücke; andere Objekte bleiben vollständig.

## Offene Risiken (gegen echte Exporte zu prüfen)
- `{ }`-Kommentare werden nicht verschachtelt (Pascal-Semantik) – Verhalten von C/SIDE unbestätigt.
- Feldnamen mit `;` oder Property-Werte mit `;` außerhalb von `[ ]`/`( )`/`" "` würden falsch getrennt.
- Zeilenumbrüche in sehr langen Schlüssel-Feldlisten.
- NAV-2009-Exporte ohne `@`-IDs, Forms/Dataports mit klassischen `SECTIONS`.
