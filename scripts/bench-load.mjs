#!/usr/bin/env node
// Load benchmark (S10, plan §9.3): cold `calcheck build` on a generated synthetic project.
// N tables plus N codeunits whose code reads fields of those tables. Measures wall time and peak
// memory of the CLI process. Synthetic numbers on this machine only, not a promise for real projects.
//   node scripts/bench-load.mjs [--objects 2000]
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir, totalmem } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const iconv = createRequire(path.join(REPO, 'packages/core/package.json'))('iconv-lite');
const i = process.argv.indexOf('--objects');
const N = i > 0 ? Number(process.argv[i + 1]) : 2000;

const root = mkdtempSync(path.join(tmpdir(), 'calwb-load-'));
cpSync(path.join(REPO, 'fixtures/synthetic/s03-object-types'), root, { recursive: true });
const objects = path.join(root, 'Objects');
const read = (f) => iconv.decode(readFileSync(path.join(objects, f)), 'cp850');
const write = (f, t) => writeFileSync(path.join(objects, f), iconv.encode(t, 'cp850'));
const table = read('TAB50000.TXT');
const cu = read('COD50000.TXT');
for (let k = 0; k < N / 2; k++) {
  const id = 60000 + k;
  write(`TAB${id}.TXT`, table.replace('OBJECT Table 50000 CW Customer', `OBJECT Table ${id} Load ${k}`));
  write(`COD${id}.TXT`, cu.replace('OBJECT Codeunit 50000 CW Customer Mgt.', `OBJECT Codeunit ${id} Load Mgt. ${k}`).replace(/Record 50000/g, `Record ${id}`));
}
const files = readdirSync(objects);
const bytes = files.reduce((s, f) => s + statSync(path.join(objects, f)).size, 0);

const cli = path.join(REPO, 'packages/cli/dist/main.js');
// Peak RSS of the CLI process via process.resourceUsage() in a preloaded exit hook (kilobytes).
const hook = path.join(mkdtempSync(path.join(tmpdir(), 'calwb-hook-')), 'rss.cjs');
writeFileSync(hook, "process.on('exit', () => process.stderr.write('MAXRSS ' + process.resourceUsage().maxRSS + '\\n'));\n");
const t0 = performance.now();
const r = spawnSync(process.execPath, ['-r', hook, cli, 'build', '--project', root, '--format', 'json'], { encoding: 'utf8', maxBuffer: 1 << 30 });
const wallMs = performance.now() - t0;
const result = JSON.parse(r.stdout);
const rss = /MAXRSS (\d+)/.exec(r.stderr);
const peakRssMiB = rss ? Math.round(Number(rss[1]) / 1024) : null;

console.log(
  JSON.stringify(
    {
      date: new Date().toISOString(),
      machine: { cpu: cpus()[0]?.model, cores: cpus().length, memoryGiB: +(totalmem() / 2 ** 30).toFixed(1), node: process.version, platform: process.platform },
      workspace: { kind: 'synthetic (S03 + generated tables and codeunits)', files: files.length, bytes, profile: 'NAV2018' },
      coldBuild: { exitCode: r.status, status: result.status, wallMs: Math.round(wallMs), peakRssMiB, objectsIndexed: result.coverage.objectsIndexed, errors: result.summary.errors, coverage: result.coverage.status },
    },
    null,
    2,
  ),
);
