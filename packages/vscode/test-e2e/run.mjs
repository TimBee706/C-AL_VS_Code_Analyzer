// End-to-end test in a real VS Code instance (§9.1). Requires network access to download VS Code;
// runs in CI (see .github/workflows/ci.yml). Usage: npm run build && node packages/vscode/test-e2e/run.mjs
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const workspace = mkdtempSync(path.join(tmpdir(), 'calwb-e2e-'));
cpSync(path.join(repo, 'fixtures/synthetic/s01-basic'), workspace, { recursive: true });
// What `C/AL: Projekt einrichten` writes after consent (WS-008: VS Code opens the exports as CP850).
mkdirSync(path.join(workspace, '.vscode'), { recursive: true });
writeFileSync(path.join(workspace, '.vscode/settings.json'), JSON.stringify({ 'files.encoding': 'cp850', 'files.autoGuessEncoding': false }, null, 2));

const version = process.env.VSCODE_TEST_VERSION ?? '1.95.0';
try {
  await runTests({
    version,
    extensionDevelopmentPath: path.resolve(here, '..'),
    extensionTestsPath: path.resolve(here, 'suite.cjs'),
    launchArgs: [workspace, '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes'],
  });
} catch (e) {
  console.error('E2E failed:', e);
  process.exit(1);
}
