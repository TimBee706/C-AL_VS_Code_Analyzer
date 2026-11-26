import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { analyzeProject, parseExport, pathKey, validateConfig } from '@cal-workbench/core';
import { readCp850, S03, S03_CLASSIC } from '../../../test-support/fixtures';

/** Small deterministic PRNG (mulberry32) so a failing case can be replayed from its seed. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOISE = ['{', '}', '(', ')', '[', ']', ';', ':', ':=', "'", '"', 'BEGIN', 'END', 'IF', 'THEN', 'ELSE', 'CASE', 'OF', 'VAR', 'PROCEDURE', '@', '::', '.', ',', '\r\n', '\t', 'ä', '€', '//', '{ ', 'OBJECT Table 1 X', '=', 'WITH', 'DO', 'REPEAT', 'UNTIL'];

/** Mutates text with random deletions, insertions, duplications and truncation. */
function mutate(text: string, r: () => number): string {
  let s = text;
  const edits = 1 + Math.floor(r() * 8);
  for (let i = 0; i < edits; i++) {
    const at = Math.floor(r() * s.length);
    const kind = Math.floor(r() * 5);
    if (kind === 0) s = s.slice(0, at) + s.slice(at + 1 + Math.floor(r() * 40));
    else if (kind === 1) s = s.slice(0, at) + NOISE[Math.floor(r() * NOISE.length)] + s.slice(at);
    else if (kind === 2) s = s.slice(0, at) + s.slice(at, at + Math.floor(r() * 200)).repeat(2) + s.slice(at);
    else if (kind === 3) s = s.slice(0, at);
    else s = s.slice(0, at) + String.fromCharCode(Math.floor(r() * 0x3000)) + s.slice(at);
  }
  return s;
}

const FILES: [string, string][] = [
  [S03, 'Objects/TAB50000.TXT'],
  [S03, 'Objects/COD50000.TXT'],
  [S03, 'Objects/PAG50000.TXT'],
  [S03, 'Objects/REP50000.TXT'],
  [S03, 'Objects/XML50000.TXT'],
  [S03, 'Objects/QUE50000.TXT'],
  [S03, 'Objects/MEN1090.TXT'],
  [S03_CLASSIC, 'Objects/FOR50000.TXT'],
  [S03_CLASSIC, 'Objects/REP50000.TXT'],
];

describe('S10 fuzzing: parser, binder and rules never throw or hang (§9.1)', () => {
  it('survives 360 seeded mutations of every object type, each within a time bound', async () => {
    const MUTATIONS = 40;
    let slowest = 0;
    for (const [root, rel] of FILES) {
      const file = path.join(root, rel);
      const original = readCp850(file);
      for (let n = 0; n < MUTATIONS; n++) {
        const seed = n * 7919 + rel.length;
        const text = mutate(original, rng(seed));
        const started = performance.now();
        let analysis;
        try {
          analysis = await analyzeProject({ root, overlays: new Map([[pathKey(file), { text, uri: `file://${file}` }]]) });
        } catch (e) {
          throw new Error(`analysis threw for ${rel}, seed ${seed}: ${(e as Error).stack}`);
        }
        const ms = performance.now() - started;
        slowest = Math.max(slowest, ms);
        expect(ms, `${rel} seed ${seed}`).toBeLessThan(5000);
        // every diagnostic stays inside the text it describes
        for (const d of analysis.diagnostics.filter((x) => x.file === rel)) {
          expect(d.range.start.line, `${rel} seed ${seed} ${d.id}`).toBeGreaterThanOrEqual(0);
          expect(d.range.end.line, `${rel} seed ${seed} ${d.id}`).toBeLessThanOrEqual(text.split(/\r\n|\r|\n/).length);
        }
      }
    }
    expect(slowest).toBeLessThan(5000);
  }, 120000);

  it('handles pathological nesting and very long lines without stack overflow', async () => {
    const deep = (n: number) => `OBJECT Codeunit 60000 Deep\r\n{\r\n  PROPERTIES\r\n  {\r\n    OnRun=BEGIN\r\n            x := ${'('.repeat(n)}1${')'.repeat(n)};\r\n            ${'BEGIN '.repeat(n)}${'END; '.repeat(n)}\r\n          END;\r\n  }\r\n  CODE\r\n  {\r\n    BEGIN\r\n    END.\r\n  }\r\n}\r\n`;
    const file = path.join(S03, 'Objects/COD50001.TXT');
    const analyse = (text: string) => analyzeProject({ root: S03, overlays: new Map([[pathKey(file), { text, uri: `file://${file}` }]]) });
    for (const n of [100, 2000, 20000]) {
      const started = performance.now();
      expect(() => parseExport(deep(n))).not.toThrow();
      const a = await analyse(deep(n)); // full parse of the trigger code, binder and rules
      expect(a.files.some((f) => f.file.relativePath === 'Objects/COD50001.TXT')).toBe(true);
      expect(performance.now() - started, `nesting ${n}`).toBeLessThan(10000);
    }
    const longLine = `OBJECT Codeunit 60000 Long\r\n{\r\n  PROPERTIES\r\n  {\r\n    OnRun=BEGIN\r\n            x := ${Array.from({ length: 50000 }, (_, i) => `a${i}`).join(' + ')};\r\n          END;\r\n  }\r\n}\r\n`;
    expect(() => parseExport(longLine)).not.toThrow();
    await analyse(longLine);
    for (const chain of ['Cust' + '.Name'.repeat(30000), 'x' + '()'.repeat(30000), 'a' + '[1]'.repeat(30000), 'NOT '.repeat(30000) + 'b', '-'.repeat(30000) + '1']) {
      await analyse(longLine.replace(/x := [^;]*;/, `x := ${chain};`));
    }
    for (const junk of ['', '{', '}'.repeat(10000), 'OBJECT', 'OBJECT Table', '\u0000'.repeat(1000), 'OBJECT Table 1 T\r\n{'.repeat(500)]) expect(() => parseExport(junk)).not.toThrow();
  });

  it('configuration validation rejects arbitrary JSON values with problems instead of throwing', () => {
    const r = rng(42);
    const values: unknown[] = [null, 0, 'x', [], {}, { schemaVersion: 2 }, { target: [] }, { sources: { include: 'x' } }, { analysis: { ruleset: 5 } }, { packages: { directory: '../out' } }];
    const any = (depth: number): unknown => {
      const k = Math.floor(r() * 7);
      if (depth > 3 || k === 0) return [null, true, 1, -1, 'NAV2018', '..', '**/*.txt'][Math.floor(r() * 7)];
      if (k < 4) return Object.fromEntries(Array.from({ length: Math.floor(r() * 4) }, () => [['schemaVersion', 'target', 'sources', 'packages', 'build', 'analysis', 'version', 'include', 'x'][Math.floor(r() * 9)], any(depth + 1)]));
      return Array.from({ length: Math.floor(r() * 3) }, () => any(depth + 1));
    };
    for (let i = 0; i < 500; i++) values.push(any(0));
    for (const v of values) {
      const res = validateConfig(v);
      expect(res.config.sources.encoding).toBe('cp850');
      if (typeof v !== 'object' || v === null || Array.isArray(v)) expect(res.problems.length).toBeGreaterThan(0);
    }
  });
});

describe('S10 load findings', () => {
  it('a reference by an ambiguous object name says so instead of "not part of the project"', async () => {
    const { copyFixture, editCp850, readCp850: rd, writeCp850 } = await import('../../../test-support/fixtures');
    const root = copyFixture(S03);
    editCp850(path.join(root, 'Objects/COD50000.TXT'), "EXIT('');", 'EXIT(FORMAT(DATABASE::"CW Customer"));');
    const table = rd(path.join(root, 'Objects/TAB50000.TXT'));
    writeCp850(path.join(root, 'Objects/TAB60000.TXT'), table.replace('OBJECT Table 50000 CW Customer', 'OBJECT Table 60000 CW Customer'));
    const a = await analyzeProject({ root });
    const msgs = a.diagnostics.filter((d) => d.id === 'CAL0112').map((d) => d.message);
    expect(msgs.length).toBeGreaterThan(0);
    expect(msgs.every((m) => /is ambiguous: 2 objects have this name \(50000, 60000\)/.test(m))).toBe(true);
  });
});
