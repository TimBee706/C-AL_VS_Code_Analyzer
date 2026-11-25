// Converts the reviewable UTF-8 fixture sources (fixtures/synthetic/source/**/*.utf8) into
// byte-exact CP850 + CRLF export files under fixtures/synthetic/<set>/. Run: node scripts/build-fixtures.mjs
// With --check it only verifies that the committed CP850 files match the sources.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const iconv = require('iconv-lite');
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = path.join(repo, 'fixtures/synthetic/source');
const outRoot = path.join(repo, 'fixtures/synthetic');
const check = process.argv.includes('--check');
let mismatches = 0;

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

for (const file of walk(srcRoot)) {
  const rel = path.relative(srcRoot, file);
  if (rel.endsWith('.utf8')) {
    const target = path.join(outRoot, rel.slice(0, -'.utf8'.length));
    const text = readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n');
    const bytes = iconv.encode(text, 'cp850');
    if (iconv.decode(bytes, 'cp850') !== text) throw new Error(`${rel}: not representable in CP850`);
    if (check) {
      let existing;
      try { existing = readFileSync(target); } catch { existing = undefined; }
      if (!existing || !existing.equals(bytes)) { console.error(`mismatch: ${path.relative(repo, target)}`); mismatches++; }
    } else {
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, bytes);
      console.log(`wrote ${path.relative(repo, target)} (${bytes.length} bytes)`);
    }
  } else if (!check) {
    const target = path.join(outRoot, rel);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(file, target);
  }
}
if (check && mismatches) process.exit(1);
