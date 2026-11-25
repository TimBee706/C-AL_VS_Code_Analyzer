import { describe, expect, it } from 'vitest';
import { validateConfig, defaultConfig } from '@cal-workbench/core';

describe('calconfig.json validation (ANA-006, §7.1)', () => {
  it('accepts the documented example', () => {
    const { problems, config } = validateConfig({ ...defaultConfig(), target: { version: 'NAV2018', build: null } });
    expect(problems).toEqual([]);
    expect(config.target.version).toBe('NAV2018');
  });

  it('reports typos, unknown profiles, encodings and unsafe paths instead of ignoring them', () => {
    const { problems } = validateConfig({
      schemaVersion: 1,
      target: { version: 'NAV2019' },
      sources: { encoding: 'utf-8', exlude: [] },
      packages: { directory: '../outside' },
      analysis: { analyzers: ['CodeCop'] },
    });
    const paths = problems.map((p) => p.path);
    expect(paths).toEqual(expect.arrayContaining(['target.version', 'sources.exlude', 'sources.encoding', 'packages.directory', 'analysis.analyzers']));
  });
});
