import { build } from 'esbuild';

const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node20', sourcemap: true, logLevel: 'info' };

await build({ ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', external: ['vscode'] });
await build({ ...common, entryPoints: ['../language-server/src/server.ts'], outfile: 'dist/server.js' });
// Bundled CLI: the extension puts bin/ on the PATH of integrated terminals, so `calcheck` works
// for agents (Copilot CLI, Claude Code, ...) running in a VS Code terminal without npm install.
await build({ ...common, sourcemap: false, entryPoints: ['../cli/src/main.ts'], outfile: 'dist/calcheck.js' });
