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
  bytes: Uint8Array,
  meta: { uri: string; path?: string; relativePath: string; encoding?: SourceEncoding },
): SourceFile {
  // A file that is detectably UTF-8 (BOM, or only well-formed multi-byte sequences) is analysed as
  // UTF-8 so names match; CAL0008 tells the user that C/SIDE will not import it correctly.
  const configured = meta.encoding ?? 'cp850';
  const encoding: SourceEncoding = configured !== 'utf8' && detectUtf8Suspicion(bytes) ? 'utf8' : configured;
  const text = decode(bytes, encoding);
  return {
    uri: meta.uri,
    path: meta.path,
    relativePath: meta.relativePath,
    encoding,
    hash: sha256(bytes),
    byteLength: bytes.byteLength,
    text,
    lineMap: new LineMap(text),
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
