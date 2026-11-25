import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { REPO } from '../../../test-support/fixtures';

const src = (p: string) => readFileSync(path.join(REPO, p), 'utf8');

describe('S10 release hygiene', () => {
  it('bundled third-party licenses are allowed, notices are current, versions agree', () => {
    const r = spawnSync(process.execPath, [path.join(REPO, 'scripts/release.mjs'), '--check'], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/all licenses allowed, notices current/);
  }, 60000);

  it('clean uninstall: no global state, global settings or files outside the project', () => {
    for (const f of ['packages/vscode/src/extension.ts', 'packages/language-server/src/server.ts']) {
      const s = src(f);
      expect(s, f).not.toMatch(/globalState|globalStorageUri|globalStoragePath|ConfigurationTarget\.Global\b|os\.homedir|homedir\(\)|tmpdir\(\)/);
    }
    const ignore = src('packages/vscode/.vscodeignore');
    for (const p of ['src/**', 'test/**', 'test-e2e/**', 'node_modules/**']) expect(ignore).toContain(p);
  });
});
