import * as iconv from 'iconv-lite';

/** Encodings the source model can decode. Only CP850 is part of the S00/S01 contract (WS-006). */
export type SourceEncoding = 'cp850';

export const SUPPORTED_ENCODINGS: readonly SourceEncoding[] = ['cp850'];

export function isSupportedEncoding(value: string): value is SourceEncoding {
  return (SUPPORTED_ENCODINGS as readonly string[]).includes(value.toLowerCase());
}

/**
 * Decode raw export bytes. CP850 is a single-byte encoding: every byte maps to exactly one
 * BMP character, so decoded UTF-16 offsets equal raw byte offsets. Never falls back to UTF-8.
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

let cp850Repertoire: Set<number> | undefined;

function repertoire(): Set<number> {
  if (!cp850Repertoire) {
    const all = Buffer.alloc(256);
    for (let i = 0; i < 256; i++) all[i] = i;
    const text = iconv.decode(all, 'cp850');
    cp850Repertoire = new Set<number>();
    for (const ch of text) cp850Repertoire.add(ch.codePointAt(0)!);
  }
  return cp850Repertoire;
}

/** Characters that cannot be saved as CP850 without loss (WS-010). Never replace them silently. */
export function findUnencodable(text: string, _encoding: SourceEncoding = 'cp850'): UnencodableChar[] {
  const rep = repertoire();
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
export function detectUtf8Suspicion(bytes: Uint8Array): { offset: number; sequences: number } | undefined {
  let first = -1;
  let sequences = 0;
  let i = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { offset: 0, sequences: 1 }; // UTF-8 BOM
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
