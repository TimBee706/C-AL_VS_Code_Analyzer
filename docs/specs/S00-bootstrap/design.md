# S00 — Design

- Monorepo und Toolchain: [ADR-0001](../../adr/0001-typescript-monorepo.md)
- Parser: [ADR-0002](../../adr/0002-parser-technology.md)
- Encoding: [ADR-0003](../../adr/0003-cp850-source-model.md)

## Datenverträge
```ts
interface SourceFile { uri; path?; relativePath; encoding: 'cp850'; hash /* sha256 raw bytes */; byteLength; text; lineMap: LineMap; overlay: boolean }
interface Position { line: number; character: number }   // zero-based, UTF-16
interface Range { start: Position; end: Position }        // end exclusive
```
`LineMap.positionAt/offsetAt` werfen `RangeError` statt Positionen zu erfinden (§7.3).

## Fehlerfälle
- Nicht darstellbares Zeichen beim Kodieren → Exception mit Codepoint und Offset.
- Datei > 64 MiB oder unlesbar → `CAL0005`, Datei als Extraktionslücke.

## Trade-offs
- Ein Paket `core` statt acht npm-Pakete: weniger Versionierungsaufwand, Ordnergrenzen bleiben fachliche Trennung.
- Vitest 4.1 statt 5.1 wegen npm-Peer-Dependency-Fehler (`legacy-peer-deps`).
- Plattformmodell zunächst als profilübergreifende Basis (`baseline-0.1`), Versionsgates in S05.
