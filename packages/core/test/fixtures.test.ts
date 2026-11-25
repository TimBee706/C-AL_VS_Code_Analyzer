import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';
import { REPO } from '../../../test-support/fixtures';

describe('fixture provenance', () => {
  it('committed CP850 fixtures are byte-identical to their reviewable UTF-8 sources', () => {
    const r = spawnSync(process.execPath, [path.join(REPO, 'scripts/build-fixtures.mjs'), '--check'], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});
