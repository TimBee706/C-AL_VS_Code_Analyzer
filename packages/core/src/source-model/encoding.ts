import * as iconv from 'iconv-lite';

/**
 * Code pages of C/SIDE text exports (WS-006). CP850 (OEM, DOS Latin 1) is what the Classic client
 * writes on Western European systems; CP1252 (ANSI) occurs when exports were converted or written
 * by other tools. Both are single-byte encodings.
 */
export type ConfigEncoding = 'cp850' | 'cp1252';
/** `utf8` is never configured: it is used for files that are detectably stored as UTF-8 (CAL0008). */
export type SourceEncoding = ConfigEncoding | 'utf8';

export const SUPPORTED_ENCODINGS: readonly ConfigEncoding[] = ['cp850', 'cp1252'];

export function isSupportedEncoding(value: string): value is ConfigEncoding {
  return (SUPPORTED_ENCODINGS as readonly string[]).includes(value.toLowerCase());
}

/**
 * Decode raw export bytes. CP850/CP1252 are single-byte encodings: every byte maps to exactly one
 * BMP character, so decoded UTF-16 offsets equal raw byte offsets.
 */
export function decode(bytes: Uint8Array, encoding: SourceEncoding = 'cp850'): string {
  return iconv.decode(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), encoding);
}

export function encode(text: string, encoding: SourceEncoding = 'cp850'): Buffer {
  const unencodable = findUnencodable(text, encoding);
  if (unencodable.length > 0) {
    const first = unencodable[0];
    throw new Error(
      `Text contains ${unencodable.length} character(s) not representable in ${encoding}; first is U+${first.codePoint
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')} at offset ${first.offset}. Refusing lossy encoding (WS-010).`,
    );
  }
  return iconv.encode(text, encoding);
}

export interface UnencodableChar {
  /** UTF-16 offset in the text. */
  offset: number;
  codePoint: number;
  char: string;
}

const repertoires = new Map<string, Set<number>>();

function repertoire(encoding: ConfigEncoding): Set<number> {
  let rep = repertoires.get(encoding);
  if (!rep) {
    const all = Buffer.alloc(256);
    for (let i = 0; i < 256; i++) all[i] = i;
    const text = iconv.decode(all, encoding);
    rep = new Set<number>();
    for (const ch of text) if (ch !== '\uFFFD') rep.add(ch.codePointAt(0)!);
    repertoires.set(encoding, rep);
  }
  return rep;
}

/** Characters that cannot be saved in the code page without loss (WS-010). Never replace them silently. */
export function findUnencodable(text: string, encoding: SourceEncoding = 'cp850'): UnencodableChar[] {
  if (encoding === 'utf8') return [];
  const rep = repertoire(encoding);
  const result: UnencodableChar[] = [];
  let offset = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (!rep.has(cp)) result.push({ offset, codePoint: cp, char: ch });
    offset += ch.length;
  }
  return result;
}

/**
 * Heuristic (WS-007): bytes above 0x7F that all form well-formed UTF-8 multi-byte sequences
 * suggest a UTF-8 file. CP850 cannot be told apart from other single-byte code pages reliably,
 * so this only ever produces a heuristic warning and never changes how the file is decoded.
 * Returns the byte offset of the first UTF-8 sequence, or undefined.
 */
export function detectUtf8Suspicion(bytes: Uint8Array): { offset: number; sequences: number; bom?: boolean } | undefined {
  let first = -1;
  let sequences = 0;
  let i = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { offset: 0, sequences: 1, bom: true }; // UTF-8 BOM
  while (i < bytes.length) {
    const b = bytes[i];
    if (b < 0x80) {
      i++;
      continue;
    }
    let len = 0;
    if (b >= 0xc2 && b <= 0xdf) len = 2;
    else if (b >= 0xe0 && b <= 0xef) len = 3;
    else if (b >= 0xf0 && b <= 0xf4) len = 4;
    else return undefined; // not a UTF-8 lead byte: consistent with a single-byte code page
    if (i + len > bytes.length) return undefined;
    for (let k = 1; k < len; k++) if ((bytes[i + k] & 0xc0) !== 0x80) return undefined;
    if (first < 0) first = i;
    sequences++;
    i += len;
  }
  return sequences > 0 ? { offset: first, sequences } : undefined;
}
