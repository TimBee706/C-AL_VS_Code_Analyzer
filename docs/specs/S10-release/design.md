# S10 — Design

## Robustheit
Fuzzing fand drei Ursachen für Stapelüberläufe, alle behoben:
1. Nach dem Tiefenlimit im Ausdrucksparser erzeugte jedes verbleibende `(` einen weiteren Aufruf-Postfix
   (unbegrenzte Kette). Jetzt: eine Meldung, Rest der Anweisung überspringen (`tooDeep()`).
2. Postfix-Ketten (`a.b.c…`, `f()()…`, `a[1][1]…`) und Unärketten (`NOT NOT …`) zählen gegen dasselbe Limit (256).
3. Lange Operatorketten (`a + b + …`) werden im Binder iterativ besucht; die Cops laufen über einen
   expliziten Stapel statt Rekursion.
Das Limit ist eine sichtbare Analysegrenze (Syntaxdiagnose), kein stilles Abschneiden.

## Mehrdeutige Objektnamen
Die Namenssuche liefert bei mehreren Treffern weiterhin kein Ziel (UX-007), die Meldung nennt jetzt
die Mehrdeutigkeit und die IDs (`IndexStore.namesakes`).

## Releaseskript
esbuild bündelt Extension, Server und CLI mit Metafile; daraus ergibt sich die exakte Liste der
ausgelieferten npm-Pakete für die Lizenzprüfung. Erlaubt: MIT, ISC, BSD-2/3, Apache-2.0, 0BSD,
BlueOak-1.0.0 (minimatch über vscode-languageclient). VSIX über `@vscode/vsce` 4.1.0 (gepinnt,
nur Dev-Abhängigkeit); die MIT-`LICENSE` liegt im Repository und als Kopie in `packages/vscode` (für die VSIX).

## Trade-offs
- Prüfsummen statt Signatur: Signieren braucht einen Schlüssel/Publisher und ist Teil der Veröffentlichung.
- Lasttest generiert gleichförmige Objekte; reale Projekte haben andere Verteilungen (§9.3 verlangt einen repräsentativen Workspace).
