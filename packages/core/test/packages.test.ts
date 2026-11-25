import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  acquireLock,
  createSymbolPackages,
  PackageLockedError,
  PackagePolicyError,
  readManifest,
  readSymbolPackage,
  removeToolOwnedDirectory,
  symbolPackageStatus,
} from '@cal-workbench/core';
import { copyFixture, editCp850 } from '../../../test-support/fixtures';

describe('symbol packages (PKG-001..PKG-012)', () => {
  it('writes manifest + generation with inventory, hashes, identities and coverage (PKG-003)', async () => {
    const root = copyFixture();
    const { written } = await createSymbolPackages(root);
    const dir = path.join(root, '.calpackages');
    const m = readManifest(dir)!;
    expect(m).toMatchObject({ schemaVersion: 1, targetProfile: 'NAV2018', status: 'complete', objectCount: 3 });
    expect(m.sources.map((s) => s.path)).toEqual(['Codeunits/COD50000.TXT', 'Pages/PAG50000.TXT', 'Tables/TAB50000.TXT']);
    expect(m.sources[2].objects).toEqual(['Table:50000']);
    expect(m.sources[2].sha256).toMatch(/^[0-9a-f]{64}$/);
    const pkg = readSymbolPackage(dir, m)!;
    expect(pkg.objects.find((o) => o.key === 'Table:50000')!.fields).toHaveLength(6);
    expect(written.wroteGeneration).toBe(true);
    // no staging leftovers, lock released
    expect(readdirSync(dir).sort()).toEqual(['.cal-workbench', 'generations', 'manifest.json']);
  });

  it('is deterministic: same sources give the same semantic hash and generation (PKG-011)', async () => {
    const root = copyFixture();
    const a = await createSymbolPackages(root);
    const bytes1 = readFileSync(path.join(root, '.calpackages/generations', a.written.manifest.generation, 'symbols.json'));
    const b = await createSymbolPackages(root);
    expect(b.written.manifest.semanticHash).toBe(a.written.manifest.semanticHash);
    expect(b.written.wroteGeneration).toBe(false);
    const bytes2 = readFileSync(path.join(root, '.calpackages/generations', b.written.manifest.generation, 'symbols.json'));
    expect(bytes2.equals(bytes1)).toBe(true);
  });

  it('detects stale packages after edits, additions and deletions (PKG-008, CLI-004)', async () => {
    const root = copyFixture();
    await createSymbolPackages(root);
    expect(symbolPackageStatus(root).status).toBe('complete');
    editCp850(path.join(root, 'Tables/TAB50000.TXT'), 'CW Customer', 'CW Kunde');
    const s = symbolPackageStatus(root);
    expect(s.status).toBe('stale');
    expect(s.reasons).toContain('1 source file(s) changed.');
    const { rmSync } = await import('node:fs');
    rmSync(path.join(root, 'Pages/PAG50000.TXT'));
    expect(symbolPackageStatus(root).reasons).toContain('1 source file(s) deleted.');
  });

  it('marks packages partial when files could not be extracted', async () => {
    const root = copyFixture();
    editCp850(path.join(root, 'Tables/TAB50000.TXT'), 'ERROR(Text000);', 'ERROR(Text000;');
    const { written } = await createSymbolPackages(root);
    expect(written.manifest.status).toBe('partial');
  });

  it('blocks concurrent writers with a lock (PKG-006)', async () => {
    const root = copyFixture();
    const dir = path.join(root, '.calpackages');
    mkdirSync(dir);
    writeFileSync(path.join(dir, '.cal-workbench'), '{}');
    const release = acquireLock(dir);
    await expect(createSymbolPackages(root)).rejects.toBeInstanceOf(PackageLockedError);
    release();
    await expect(createSymbolPackages(root)).resolves.toBeDefined();
  });

  it('keeps the previous generation in effect when cancelled (PKG-006)', async () => {
    const root = copyFixture();
    const first = await createSymbolPackages(root);
    editCp850(path.join(root, 'Tables/TAB50000.TXT'), 'CW Customer', 'CW Kunde');
    const controller = new AbortController();
    controller.abort();
    await expect(createSymbolPackages(root, { signal: controller.signal })).rejects.toThrow();
    expect(readManifest(path.join(root, '.calpackages'))!.generation).toBe(first.written.manifest.generation);
  });

  it('refuses to write into or delete foreign directories (§9.2)', async () => {
    const root = copyFixture();
    mkdirSync(path.join(root, '.calpackages'));
    writeFileSync(path.join(root, '.calpackages', 'important.txt'), 'user data');
    await expect(createSymbolPackages(root)).rejects.toBeInstanceOf(PackagePolicyError);
    expect(() => removeToolOwnedDirectory(root, '.calpackages')).toThrow(PackagePolicyError);
    expect(() => removeToolOwnedDirectory(root, '..')).toThrow(PackagePolicyError);
    expect(existsSync(path.join(root, '.calpackages', 'important.txt'))).toBe(true);
  });
});
