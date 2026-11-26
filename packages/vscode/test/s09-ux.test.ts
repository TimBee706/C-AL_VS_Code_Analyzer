import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import * as path from 'node:path';
import { projectOverview } from '@cal-workbench/core';
import { copyFixture, REPO, S03 } from '../../../test-support/fixtures';
import { esc, OVERVIEW_ACTIONS, renderOverview, WRITING_ACTIONS } from '../src/overview-html';
import { parseJsonc, planDefaultBuildTask } from '../src/tasks-json';

const EXT = path.join(REPO, 'packages/vscode');
const t = (m: string, ...a: (string | number)[]) => m.replace(/\{(\d+)\}/g, (_, i) => String(a[Number(i)]));
const render = (root: string, trusted = true) => renderOverview(projectOverview(root, { trusted }), { t, trusted, nonce: 'N0NCE', cspSource: 'vscode-resource:', language: 'de' });

describe('S09 default build task in tasks.json (UX-012)', () => {
  it('creates tasks.json with calcheck: build as default when there is none', () => {
    const plan = planDefaultBuildTask(undefined);
    expect(plan.status).toBe('create');
    const json = parseJsonc((plan as { text: string }).text) as { tasks: { type: string; group: unknown; problemMatcher: string[] }[] };
    expect(json.tasks).toEqual([expect.objectContaining({ type: 'calcheck', command: 'build', group: { kind: 'build', isDefault: true }, problemMatcher: ['$calcheck'] })]);
  });

  it('keeps existing tasks, comments and an existing default build task', () => {
    const existing = `// See https://go.microsoft.com/fwlink/?LinkId=733558
{
  "version": "2.0.0",
  /* team tasks */
  "tasks": [
    {
      "label": "deploy",
      "type": "shell",
      "command": "echo // not a comment",
      "group": { "kind": "build", "isDefault": true }, // ours
    },
  ],
}
`;
    const plan = planDefaultBuildTask(existing);
    expect(plan).toMatchObject({ status: 'add-not-default', existingDefault: 'deploy' });
    const text = (plan as { text: string }).text;
    expect(text).toContain('// See https://go.microsoft.com/fwlink/?LinkId=733558');
    expect(text).toContain('/* team tasks */');
    expect(text).toContain('"command": "echo // not a comment"');
    const json = parseJsonc(text) as { tasks: { label: string; group: unknown }[] };
    expect(json.tasks.map((x) => x.label)).toEqual(['calcheck: build', 'deploy']);
    expect(json.tasks[0].group).toBe('build');
    expect(json.tasks[1].group).toEqual({ kind: 'build', isDefault: true });
    expect(text.replace(/\s*\{\n\s*"type": "calcheck"[\s\S]*?"\$calcheck"\n\s*\]\n\s*\},/, '')).toBe(existing); // nothing else changed
  });

  it('becomes the default when no other default exists; handles empty and missing task lists', () => {
    for (const existing of ['{ "version": "2.0.0", "tasks": [] }', '{\n  "version": "2.0.0"\n}\n', '{}']) {
      const plan = planDefaultBuildTask(existing);
      expect(plan.status).toBe('add-default');
      const json = parseJsonc((plan as { text: string }).text) as { version?: string; tasks: { group: unknown }[] };
      expect(json.tasks).toHaveLength(1);
      expect(json.tasks[0].group).toEqual({ kind: 'build', isDefault: true });
    }
  });

  it('never writes twice or into an unreadable file', () => {
    const once = (planDefaultBuildTask(undefined) as { text: string }).text;
    expect(planDefaultBuildTask(once).status).toBe('already-present');
    expect(planDefaultBuildTask('{ "tasks": [ ').status).toBe('unparsable');
    expect(planDefaultBuildTask('{ "tasks": {} }').status).toBe('unparsable');
  });
});

describe('S09 project overview page (UX-010, UX-013, theme)', () => {
  it('shows all overview facts with direct actions', () => {
    const html = render(copyFixture(S03));
    for (const label of ['Target profile', 'Encoding', 'Source roots', 'Symbol packages', 'Analyzers', 'Last build', 'Last check', 'Coverage']) expect(html).toContain(`<th>${label}</th>`);
    expect(html).toContain('NAV2018');
    expect(html).toContain('CP850');
    for (const cmd of ['calWorkbench.checkProject', 'calWorkbench.buildProject', 'calWorkbench.rebuildProject', 'calWorkbench.openBuildReport', 'calWorkbench.createSymbolPackages', 'calWorkbench.configureAnalyzers']) expect(html).toContain(`data-command="${cmd}"`);
    const used = [...html.matchAll(/data-command="([^"]+)"/g)].map((m) => m[1]);
    expect(used.every((c) => (OVERVIEW_ACTIONS as readonly string[]).includes(c))).toBe(true);
  });

  it('a fresh folder offers setup; limitations are visible', () => {
    const root = copyFixture(S03);
    rmSync(path.join(root, 'calconfig.json'));
    const html = render(root);
    expect(html).toContain('data-command="calWorkbench.setupProject"');
    expect(html).toContain('data-limit="no-config"');
  });

  it('untrusted: writing actions are disabled, checking stays available', () => {
    const html = render(copyFixture(S03), false);
    for (const a of WRITING_ACTIONS) for (const m of html.matchAll(new RegExp(`<button data-command="${a.replace('.', '\\.')}"[^>]*>`, 'g'))) expect(m[0]).toContain('disabled');
    expect(html).toMatch(/<button data-command="calWorkbench\.checkProject" class="primary">/);
    expect(html).toContain('data-limit="untrusted"');
  });

  it('uses only theme colours and a strict content security policy', () => {
    const html = render(copyFixture(S03));
    const css = /<style[^>]*>([\s\S]*?)<\/style>/.exec(html)![1];
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|\b(white|black|red|green|blue|yellow|orange|gray|grey)\b(?!-)/i); // white-space is fine
    expect(css.match(/(?:^|[;{\s])(?:color|background|border(?:-left)?)\s*:\s*([^;]+)/g)!.every((d) => /var\(--vscode-|transparent|none|inherit|1px solid var|3px solid var/.test(d))).toBe(true);
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("script-src 'nonce-N0NCE'");
    expect(esc('<b a="1">&\'')).toBe('&lt;b a=&quot;1&quot;&gt;&amp;&#39;');
  });
});

describe('S09 F1 commands and translation (UX-001)', () => {
  const pkg = JSON.parse(readFileSync(path.join(EXT, 'package.json'), 'utf8'));
  const en = JSON.parse(readFileSync(path.join(EXT, 'package.nls.json'), 'utf8'));
  const de = JSON.parse(readFileSync(path.join(EXT, 'package.nls.de.json'), 'utf8'));

  it('contributes every command of UX-001 with its German title', () => {
    const titles = Object.fromEntries((pkg.contributes.commands as { command: string; title: string }[]).map((c) => [de[c.title.slice(1, -1)], c.command]));
    for (const title of ['calconfig.json anlegen (Projekt einrichten)', 'Projektübersicht öffnen', 'Symbolpakete erstellen', 'Symbolpakete neu erstellen', 'Symbolstatus anzeigen', 'Projekt prüfen', 'Projekt bauen', 'Projekt vollständig neu bauen', 'Buildbericht öffnen', 'Analyzer konfigurieren', 'Regel konfigurieren', 'Ruleset öffnen'])
      expect(titles[title], title).toBeDefined();
    const src = readFileSync(path.join(EXT, 'src/extension.ts'), 'utf8');
    for (const c of pkg.contributes.commands as { command: string }[]) expect(src, c.command).toContain(`registerCommand('${c.command}'`);
  });

  it('every manifest string and every UI message has a German translation', () => {
    const manifest = JSON.stringify(pkg);
    const keys = [...manifest.matchAll(/"%([^%"]+)%"/g)].map((m) => m[1]);
    expect(keys.filter((k) => !(k in en) || !(k in de))).toEqual([]);
    const bundle = JSON.parse(readFileSync(path.join(EXT, 'l10n/bundle.l10n.de.json'), 'utf8'));
    const messages = new Set<string>();
    for (const f of readdirSync(path.join(EXT, 'src'))) {
      const s = readFileSync(path.join(EXT, 'src', f), 'utf8');
      for (const m of s.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) messages.add(m[1].replace(/\\'/g, "'"));
    }
    expect(messages.size).toBeGreaterThan(100);
    expect([...messages].filter((m) => !(m in bundle))).toEqual([]);
    expect(Object.keys(bundle).filter((k) => !messages.has(k))).toEqual([]); // no stale entries
  });

  it('does not claim .txt globally and declares limited untrusted support', () => {
    expect(JSON.stringify(pkg.contributes.languages)).not.toContain('.txt');
    expect(pkg.capabilities.untrustedWorkspaces.supported).toBe('limited');
    expect(pkg.contributes.colors).toBeUndefined(); // no hard-wired colours
    const palette = pkg.contributes.menus.commandPalette as { command: string; when: string }[];
    expect(palette.find((m) => m.command === 'calWorkbench.buildProject')?.when).toBe('isWorkspaceTrusted');
    expect(palette.find((m) => m.command === 'calWorkbench.checkProject')).toBeUndefined();
  });
});
