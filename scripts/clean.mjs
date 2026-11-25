import { rmSync } from 'node:fs';
for (const p of ['core', 'cli', 'language-server', 'vscode']) {
  rmSync(new URL(`../packages/${p}/dist`, import.meta.url), { recursive: true, force: true });
  rmSync(new URL(`../packages/${p}/tsconfig.tsbuildinfo`, import.meta.url), { force: true });
}
