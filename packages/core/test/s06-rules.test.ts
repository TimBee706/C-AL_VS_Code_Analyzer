import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { analyzeProject, COP_RULES, CORE_RULES, loadConfig, ruleCatalog } from '@cal-workbench/core';
import { copyFixture, REPO, S03, writeCp850 } from '../../../test-support/fixtures';

type Analysis = Awaited<ReturnType<typeof analyzeProject>>;

const OBJ = `OBJECT Codeunit 60000 T60000
{
  OBJECT-PROPERTIES
  {
    Date=25.11.26;
    Time=12:00:00;
  }
  PROPERTIES
  {
    OnRun=VAR
            UnusedLocal@1000 : Integer;
            j@1001 : Integer;
          BEGIN
            IF j > 0 THEN;
            IF Cust.GET('1') THEN;
            IF Cust.FINDFIRST THEN;
            IF Check THEN;
            t := 'much too long';
            x := 1;
          END;

  }
  CODE
  {
    VAR
      Cust@1000 : Record 50000;
      NeverUsed@1001 : Boolean;
      t@1002 : Text[5];

    LOCAL PROCEDURE Check@1() : Boolean;
    BEGIN
      EXIT(TRUE);
    END;

    BEGIN
    END.
  }
}
`;

/** S03 fixture + test codeunit, with the given `analysis` settings and optional ruleset text. */
function project(analysis: Record<string, unknown> = {}, ruleset?: string): string {
  const root = copyFixture(S03);
  writeCp850(path.join(root, 'Objects', 'COD60000.TXT'), OBJ.replace(/\r?\n/g, '\r\n'));
  if (ruleset !== undefined) writeFileSync(path.join(root, 'cal.ruleset.json'), ruleset);
  writeFileSync(
    path.join(root, 'calconfig.json'),
    JSON.stringify({
      schemaVersion: 1,
      target: { version: 'NAV2018', build: null },
      sources: { include: ['Objects/**/*.txt'], encoding: 'cp850' },
      analysis: { ...(ruleset !== undefined ? { ruleset: 'cal.ruleset.json' } : {}), ...analysis },
    }),
  );
  return root;
}
const rules = (entries: [string, string][]) => JSON.stringify({ name: 'Test', rules: entries.map(([id, action]) => ({ id, action })) }, null, 2);
const own = (a: Analysis) => a.diagnostics.filter((d) => d.file === 'Objects/COD60000.TXT');
const sev = (a: Analysis, id: string) => own(a).filter((d) => d.id === id).map((d) => d.severity);

describe('S06 rule catalogue (ANA-002, ANA-004, ANA-012)', () => {
  it('has complete metadata, stable cop groups and no AL rule branding', () => {
    for (const r of COP_RULES) {
      expect(r.id).toMatch(/^(CC|QC)\d{4}$/);
      expect(['CALCodeCop', 'CALQualityCop']).toContain(r.analyzer);
      expect(r.title && r.description && r.examples.bad && r.examples.good).toBeTruthy();
      expect(Object.keys(r.actions).sort()).toEqual(['legacy-safe', 'recommended', 'strict']);
      expect(r.id).not.toMatch(/^AA/); // no Microsoft AL rule ids
    }
    const ids = [...CORE_RULES, ...COP_RULES].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps the ruleset JSON schema in sync with the catalogue', () => {
    const r = spawnSync(process.execPath, [path.join(REPO, 'scripts/build-ruleset-schema.mjs'), '--check'], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});

describe('S06 cops (CC0001, CC0002, QC0001)', () => {
  it('finds unused locals/globals and empty IF without side effects, but not the GET/FIND idiom', async () => {
    const a = await analyzeProject({ root: project() });
    const ids = own(a).map((d) => `${d.id}:${d.range.start.line + 1}`);
    expect(ids).toEqual(expect.arrayContaining(['CC0001:11', 'CC0002:14', 'QC0001:27']));
    expect(own(a).filter((d) => d.id === 'CC0002')).toHaveLength(1); // GET, FINDFIRST, Check are calls
    expect(own(a).filter((d) => d.id === 'CC0001')).toHaveLength(1); // j is used
    expect(own(a).find((d) => d.id === 'CC0002')!.confidence).toBe('heuristic');
  });

  it('reports nothing on the clean synthetic fixtures', async () => {
    for (const set of ['s01-basic', 's03-object-types', 's03-nav2009-classic']) {
      const a = await analyzeProject({ root: path.join(REPO, 'fixtures/synthetic', set), loaded: undefined });
      expect(a.diagnostics.filter((d) => d.category === 'style' || d.category === 'quality')).toEqual([]);
    }
  });
});

describe('S06 actions, presets and precedence (ANA-005, ANA-007, ANA-010)', () => {
  it('maps each action of the same rule: Error/Warning/Info/Hidden/None', async () => {
    const expected: Record<string, string[]> = { Error: ['error'], Warning: ['warning'], Info: ['info'], Hidden: ['hidden'], None: [] };
    for (const [action, severities] of Object.entries(expected)) {
      const a = await analyzeProject({ root: project({}, rules([['CC0001', action]])) });
      expect(sev(a, 'CC0001'), action).toEqual(severities);
    }
  });

  it('applies presets; the ruleset overrides the preset', async () => {
    expect(sev(await analyzeProject({ root: project() }), 'CC0001')).toEqual(['info']); // legacy-safe default
    expect(sev(await analyzeProject({ root: project({ preset: 'recommended' }) }), 'CC0001')).toEqual(['warning']);
    expect(sev(await analyzeProject({ root: project({ preset: 'strict' }) }), 'CC0001')).toEqual(['error']);
    expect(sev(await analyzeProject({ root: project({ preset: 'strict' }) }), 'CC0002')).toEqual(['warning']); // heuristic stays a warning
    const a = await analyzeProject({ root: project({ preset: 'strict' }, rules([['CC0001', 'Info']])) });
    expect(sev(a, 'CC0001')).toEqual(['info']);
    expect(a.rules.find((r) => r.id === 'CC0001')).toMatchObject({ effectiveAction: 'Info', source: 'ruleset' });
    expect(a.rules.find((r) => r.id === 'QC0001')).toMatchObject({ effectiveAction: 'Error', source: 'preset' });
  });

  it('disabled cops keep core errors (ANA-001, ANA-008)', async () => {
    for (const analysis of [{ enabled: false }, { analyzers: [] }]) {
      const a = await analyzeProject({ root: project(analysis, rules([['CC0001', 'Error']])) });
      expect(own(a).filter((d) => d.category === 'style' || d.category === 'quality')).toEqual([]);
      expect(sev(a, 'CAL0109')).toEqual(['warning']); // core still active
      expect(a.rules.find((r) => r.id === 'CC0001')).toMatchObject({ effectiveAction: 'None', source: 'analyzer-disabled' });
    }
    const onlyQuality = await analyzeProject({ root: project({ analyzers: ['CALQualityCop'] }) });
    expect(sev(onlyQuality, 'CC0001')).toEqual([]);
    expect(sev(onlyQuality, 'QC0001')).toEqual(['info']);
  });

  it('core rules can be raised, coverage hidden, but nothing lowered or disabled', async () => {
    const a = await analyzeProject({ root: project({}, rules([['CAL0109', 'Error'], ['CAL9001', 'Hidden']])) });
    expect(a.loaded.ruleset!.problems).toEqual([]);
    expect(sev(a, 'CAL0109')).toEqual(['error']);
    expect(sev(a, 'CAL9001').every((s) => s === 'hidden')).toBe(true);
    expect(a.coverage.unresolvedNames + a.coverage.unsupportedConstructs).toBeGreaterThan(0); // counters unchanged
    for (const [id, action] of [['CAL0101', 'Warning'], ['CAL0010', 'None'], ['CAL0109', 'Info'], ['CAL9001', 'None']]) {
      const loaded = loadConfig(project({}, rules([[id, action]])));
      expect(loaded.ruleset!.problems.map((p) => p.message).join(), `${id}=${action}`).toMatch(/core rule/);
    }
  });
});

describe('S06 ruleset validation (ANA-006)', () => {
  it('reports unknown ids, actions and settings with their position', () => {
    const text = `{\n  "name": "x",\n  "color": "red",\n  "rules": [\n    { "id": "CALSTYLE001", "action": "Warning" },\n    { "id": "CC0001", "action": "Loud" },\n    { "id": "CC0002", "action": "Info", "scope": "all" }\n  ]\n}\n`;
    const loaded = loadConfig(project({}, text));
    const msgs = loaded.ruleset!.problems.map((p) => [p.message, text.slice(p.start, p.end)]);
    expect(msgs).toEqual([
      [expect.stringMatching(/Unknown ruleset setting 'color'/), '"color"'],
      [expect.stringMatching(/Unknown rule id "CALSTYLE001"/), '"CALSTYLE001"'],
      [expect.stringMatching(/Unknown action "Loud"/), '"Loud"'],
      [expect.stringMatching(/Unknown rule setting 'scope'/), '"scope"'],
    ]);
    expect(loaded.ruleset!.rules.get('CC0002')).toBe('Info');
  });

  it('reports invalid JSON, duplicates and bad references', async () => {
    expect(loadConfig(project({}, '{ "rules": [ }')).ruleset!.problems[0].message).toMatch(/not valid JSON/);
    expect(loadConfig(project({}, rules([['CC0001', 'Info'], ['cc0001', 'Error']]))).ruleset!.problems[0].message).toMatch(/more than once/);
    for (const [ref, msg] of [
      ['https://example.invalid/r.json', /URL/],
      ['../outside.ruleset.json', /inside the project/],
      ['missing.ruleset.json', /not found/],
    ] as const) {
      const loaded = loadConfig(project({ ruleset: ref }));
      expect(loaded.problems.map((p) => `${p.path}: ${p.message}`).join()).toMatch(msg);
    }
    const a = await analyzeProject({ root: project({}, rules([['XX1', 'Warning']])) });
    const d = a.diagnostics.find((x) => x.file === 'cal.ruleset.json')!;
    expect(d).toMatchObject({ id: 'CAL0007', severity: 'error' });
  });

  it('is part of the configuration hash (snapshot changes with the ruleset)', () => {
    const h1 = loadConfig(project({}, rules([['CC0001', 'Info']]))).hash;
    const h2 = loadConfig(project({}, rules([['CC0001', 'Error']]))).hash;
    expect(h1).not.toBe(h2);
  });

  it('lists effective actions for agents and the editor (ANA-009)', () => {
    const cat = ruleCatalog({ preset: 'recommended', enabled: true, analyzers: ['CALCodeCop'] });
    expect(cat.find((r) => r.id === 'CC0002')).toMatchObject({ effectiveAction: 'Warning', defaultAction: 'Info', configurable: 'any' });
    expect(cat.find((r) => r.id === 'QC0001')).toMatchObject({ effectiveAction: 'None', source: 'analyzer-disabled' });
    expect(cat.find((r) => r.id === 'CAL0101')).toMatchObject({ effectiveAction: 'Error', configurable: 'raise-only', source: 'product' });
  });
});
