import { describe, expect, it } from 'vitest';
import { decode, encode, findUnencodable, LineMap, sourceFileFromBytes } from '@cal-workbench/core';

describe('CP850 decoding (WS-006, WS-007, WS-010)', () => {
  it('round-trips all 256 byte values without loss', () => {
    const bytes = Buffer.alloc(256);
    for (let i = 0; i < 256; i++) bytes[i] = i;
    const text = decode(bytes);
    expect(text.length).toBe(256); // single-byte: 1 byte = 1 UTF-16 unit
    expect(Buffer.compare(encode(text), bytes)).toBe(0);
  });

  it('decodes German umlauts and ß from their CP850 code points', () => {
    const bytes = Buffer.from([0x8e, 0x99, 0x9a, 0x84, 0x94, 0x81, 0xe1]);
    expect(decode(bytes)).toBe('ÄÖÜäöüß');
  });

  it('does not decode CP850 as UTF-8 or Windows-1252', () => {
    // 0x81 is ü in CP850 but undefined/control in Windows-1252 and invalid in UTF-8
    expect(decode(Buffer.from([0x81]))).toBe('ü');
  });

  it('reports characters that cannot be saved as CP850 instead of replacing them', () => {
    const issues = findUnencodable('Preis: 5 € — ok');
    expect(issues.map((i) => i.char)).toEqual(['€', '—']);
    expect(issues[0].offset).toBe(9);
    expect(() => encode('5 €')).toThrow(/not representable in cp850/);
  });

  it('hashes raw bytes separately from decoded text', () => {
    const f = sourceFileFromBytes(Buffer.from([0x53, 0x74, 0x72, 0x61, 0xe1, 0x65]), { uri: 'file:///x', relativePath: 'x.txt' });
    expect(f.text).toBe('Straße');
    expect(f.byteLength).toBe(6);
    expect(f.hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('LineMap (CLI-008, WS-009)', () => {
  it('maps offsets for CRLF, LF and CR without normalising', () => {
    const text = 'ab\r\ncd\nef\rgh';
    const m = new LineMap(text);
    expect(m.lineCount).toBe(4);
    expect(m.positionAt(0)).toEqual({ line: 0, character: 0 });
    expect(m.positionAt(4)).toEqual({ line: 1, character: 0 });
    expect(m.positionAt(7)).toEqual({ line: 2, character: 0 });
    expect(m.positionAt(10)).toEqual({ line: 3, character: 0 });
    expect(m.offsetAt({ line: 1, character: 1 })).toBe(5);
    expect(m.lineEndOffset(0)).toBe(2);
  });

  it('counts UTF-16 code units and rejects out-of-range positions', () => {
    const m = new LineMap('Straße := 1;');
    expect(m.positionAt(6)).toEqual({ line: 0, character: 6 });
    expect(() => m.positionAt(99)).toThrow(RangeError);
    expect(() => m.offsetAt({ line: 0, character: 99 })).toThrow(RangeError);
    expect(() => m.offsetAt({ line: 5, character: 0 })).toThrow(RangeError);
  });
});
