import { createHash } from 'node:crypto';
import { decode, detectUtf8Suspicion, SourceEncoding } from './encoding';
import { LineMap } from './line-map';

/**
 * One source document. Raw bytes, decoded text, position mapping and content hash are kept
 * separately (WS-006). The source file itself is never re-encoded or written by the analyser.
 */
export interface SourceFile {
  /** file:// URI (or editor URI for overlays). */
  uri: string;
  /** Absolute file system path, if the document comes from disk. */
  path?: string;
  /** Path relative to the project root, with forward slashes. */
  relativePath: string;
  encoding: SourceEncoding;
  /** SHA-256 of the raw bytes, hex. For overlays: hash of the UTF-16 text. */
  hash: string;
  byteLength: number;
  text: string;
  lineMap: LineMap;
  /** True when the text comes from an unsaved editor buffer rather than disk. */
  overlay: boolean;
}

export function sha256(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function sourceFileFromBytes(
  source: Uint8Array | (() => Uint8Array),
  meta: { uri: string; path?: string; relativePath: string; encoding?: SourceEncoding },
  hash?: string,
  byteLength?: number,
): SourceFile {
  // `source` may be a function: the bytes are then read only when the text is needed.
  let raw = typeof source === 'function' ? undefined : source;
  const bytes = (): Uint8Array => (raw ??= (source as () => Uint8Array)());
  // A file that is detectably UTF-8 (BOM, or only well-formed multi-byte sequences) is analysed as
  // UTF-8 so names match; CAL0008 tells the user that C/SIDE will not import it correctly.
  // Encoding detection, decoding and the line map are computed on first use (0.3.8): a file whose
  // result comes from the declaration cache needs none of them (R1 of the 0.3.7 run).
  const configured = meta.encoding ?? 'cp850';
  let encoding: SourceEncoding | undefined;
  let text: string | undefined;
  let lineMap: LineMap | undefined;
  const enc = (): SourceEncoding => (encoding ??= configured !== 'utf8' && detectUtf8Suspicion(bytes()) ? 'utf8' : configured);
  const txt = (): string => (text ??= decode(bytes(), enc()));
  return {
    uri: meta.uri,
    path: meta.path,
    relativePath: meta.relativePath,
    get encoding() {
      return enc();
    },
    hash: hash ?? sha256(bytes()),
    byteLength: byteLength ?? bytes().byteLength,
    get text() {
      return txt();
    },
    get lineMap() {
      return (lineMap ??= new LineMap(txt()));
    },
    overlay: false,
  };
}

/** Editor buffer overlay: text already decoded by the editor. */
export function sourceFileFromText(
  text: string,
  meta: { uri: string; path?: string; relativePath: string; encoding?: SourceEncoding },
): SourceFile {
  return {
    uri: meta.uri,
    path: meta.path,
    relativePath: meta.relativePath,
    encoding: meta.encoding ?? 'cp850',
    hash: sha256(Buffer.from(text, 'utf16le')),
    byteLength: text.length,
    text,
    lineMap: new LineMap(text),
    overlay: true,
  };
}
