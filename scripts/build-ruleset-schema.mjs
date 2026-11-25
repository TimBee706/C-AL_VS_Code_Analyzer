// Generates packages/vscode/schemas/cal.ruleset.schema.json from the rule catalogue (S06).
// Usage: node scripts/build-ruleset-schema.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = createRequire(import.meta.url)(path.join(repo, 'packages/core/dist/index.js'));
const target = path.join(repo, 'packages/vscode/schemas/cal.ruleset.schema.json');

const catalog = core.ruleCatalog({ preset: 'legacy-safe', enabled: true, analyzers: [...core.KNOWN_ANALYZERS] });
const schema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'C/AL Workbench ruleset',
  description: 'Project ruleset (cal.ruleset.json). Core rules can be raised but not lowered or disabled.',
  type: 'object',
  additionalProperties: false,
  properties: {
    $schema: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string' },
    rules: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'action'],
        properties: {
          id: {
            enum: catalog.map((r) => r.id),
            markdownEnumDescriptions: catalog.map((r) => `**${r.analyzer}** · ${r.title} (default ${r.defaultAction})`),
          },
          action: { enum: [...core.RULE_ACTIONS] },
          justification: { type: 'string' },
        },
      },
    },
  },
};
const text = JSON.stringify(schema, null, 2) + '\n';
if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(target, 'utf8');
  } catch {}
  if (current !== text) {
    console.error('cal.ruleset.schema.json is out of date. Run: node scripts/build-ruleset-schema.mjs');
    process.exit(1);
  }
} else writeFileSync(target, text);
