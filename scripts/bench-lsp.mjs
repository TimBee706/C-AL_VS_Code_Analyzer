#!/usr/bin/env node
// Latency benchmark for the language server (S08, plan §9.3).
// Synthetic workspace only: S03 objects plus N copies of the table. Results are engineering
// numbers on the machine this runs on, not a performance promise for real projects.
//   node scripts/bench-lsp.mjs [--copies 500] [--runs 50]
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { cpus, tmpdir, totalmem } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(REPO, 'packages/language-server/package.json'));
const rpc = require('vscode-jsonrpc/node');
const iconv = require('iconv-lite');

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const COPIES = arg('copies', 500);
const RUNS = arg('runs', 50);

const root = mkdtempSync(path.join(tmpdir(), 'calwb-bench-'));
cpSync(path.join(REPO, 'fixtures/synthetic/s03-object-types'), root, { recursive: true });
const objects = path.join(root, 'Objects');
const table = iconv.decode(readFileSync(path.join(objects, 'TAB50000.TXT')), 'cp850');
for (let i = 0; i < COPIES; i++) writeFileSync(path.join(objects, `TAB${60000 + i}.TXT`), iconv.encode(table.replace('OBJECT Table 50000 CW Customer', `OBJECT Table ${60000 + i} T${i}`), 'cp850'));
const files = readdirSync(objects);
const bytes = files.reduce((s, f) => s + statSync(path.join(objects, f)).size, 0);

const cuPath = path.join(objects, 'COD50000.TXT');
const uri = pathToFileURL(cuPath).toString();
const text = iconv.decode(readFileSync(cuPath), 'cp850');
const pos = (needle, inner = 0) => {
  const lines = text.slice(0, text.indexOf(needle) + inner).split(/\r\n/);
  return { line: lines.length - 1, character: lines[lines.length - 1].length };
};

const proc = spawn(process.execPath, [path.join(REPO, 'packages/language-server/dist/server.js'), '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
const conn = rpc.createMessageConnection(new rpc.StreamMessageReader(proc.stdout), new rpc.StreamMessageWriter(proc.stdin));
let published = 0;
conn.onNotification('textDocument/publishDiagnostics', () => published++);
conn.onNotification('window/logMessage', () => undefined);
conn.onRequest('client/registerCapability', () => null);
conn.listen();

const t0 = performance.now();
await conn.sendRequest('initialize', { processId: process.pid, rootUri: pathToFileURL(root).toString(), workspaceFolders: [{ uri: pathToFileURL(root).toString(), name: 'bench' }], capabilities: {}, initializationOptions: { debounceMs: 300 } });
await conn.sendNotification('initialized', {});
await conn.sendNotification('textDocument/didOpen', { textDocument: { uri, languageId: 'cal', version: 1, text } });
while (published === 0) await new Promise((r) => setTimeout(r, 5));
const cold = performance.now() - t0;

const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
  return { p50: +q(50).toFixed(1), p95: +q(95).toFixed(1), max: +s[s.length - 1].toFixed(1) };
};
async function measure(method, params) {
  const times = [];
  for (let i = 0; i < RUNS; i++) {
    const s = performance.now();
    await conn.sendRequest(method, params);
    times.push(performance.now() - s);
  }
  return stats(times);
}

const doc = { textDocument: { uri } };
const results = {
  'completion (cached)': await measure('textDocument/completion', { ...doc, position: pos('Cust.MODIFY', 5) }),
  'hover (cached)': await measure('textDocument/hover', { ...doc, position: pos('Cust.MODIFY', 1) }),
  'definition (cached)': await measure('textDocument/definition', { ...doc, position: pos('Cust.MODIFY', 1) }),
  'signatureHelp (cached)': await measure('textDocument/signatureHelp', { ...doc, position: pos('UpdateSearchName(', 17) }),
  'semanticTokens (cached)': await measure('textDocument/semanticTokens/full', doc),
};
// After an edit: the answer must wait for the re-analysis of the changed text (debounce skipped).
const afterEdit = [];
for (let i = 0; i < Math.min(RUNS, 20); i++) {
  await conn.sendNotification('textDocument/didChange', { textDocument: { uri, version: 2 + i }, contentChanges: [{ text: text + ' '.repeat(i + 1) }] });
  const s = performance.now();
  await conn.sendRequest('textDocument/completion', { ...doc, position: pos('Cust.MODIFY', 5) });
  afterEdit.push(performance.now() - s);
}
results['completion after edit (re-analysis)'] = stats(afterEdit);

conn.dispose();
proc.kill();

const report = {
  date: new Date().toISOString(),
  machine: { cpu: cpus()[0]?.model, cores: cpus().length, memoryGiB: +(totalmem() / 2 ** 30).toFixed(1), node: process.version, platform: process.platform },
  workspace: { kind: 'synthetic (S03 + table copies)', files: files.length, bytes, profile: 'NAV2018' },
  runs: RUNS,
  coldStartToFirstDiagnosticsMs: +cold.toFixed(0),
  latencyMs: results,
};
console.log(JSON.stringify(report, null, 2));
