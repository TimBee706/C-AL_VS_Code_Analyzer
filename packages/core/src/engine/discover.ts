import { existsSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import picomatch from 'picomatch';
import type { CalConfig } from './config';

export interface DiscoveredFile {
  absolutePath: string;
  /** Relative to the project root with forward slashes. */
  relativePath: string;
}

export const MAX_FILES = 200_000;

/**
 * Recursive discovery with include/exclude globs (WS-001). Folder names carry no identity.
 * Symbolic links are not followed, which rules out link loops and escapes (WS-005).
 */
export function discoverSources(root: string, config: CalConfig): { files: DiscoveredFile[]; skippedLinks: string[]; nestedProjects: string[]; truncated: boolean } {
  const opts = { dot: true, nocase: true };
  const include = picomatch(config.sources.include, opts);
  const alwaysExcluded = [
    `${config.packages.directory.replace(/\\/g, '/')}/**`,
    `${config.build.directory.replace(/\\/g, '/')}/**`,
    '.git/**',
    'node_modules/**',
  ];
  const exclude = picomatch([...config.sources.exclude, ...alwaysExcluded], opts);
  const excludeDir = (rel: string) => exclude(`${rel}/`) || exclude(`${rel}/x`);
  const files: DiscoveredFile[] = [];
  const skippedLinks: string[] = [];
  const nestedProjects: string[] = [];
  let truncated = false;

  const walk = (dir: string, rel: string) => {
    if (truncated) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      const abs = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        skippedLinks.push(childRel);
        continue;
      }
      if (e.isDirectory()) {
        if (excludeDir(childRel)) continue;
        // A nested folder with its own calconfig.json is a separate project (WS-011): never mix it in.
        if (existsSync(path.join(abs, 'calconfig.json'))) {
          nestedProjects.push(childRel);
          continue;
        }
        walk(abs, childRel);
      } else if (e.isFile()) {
        if (include(childRel) && !exclude(childRel)) {
          if (files.length >= MAX_FILES) {
            truncated = true;
            return;
          }
          files.push({ absolutePath: abs, relativePath: childRel });
        }
      }
    }
  };
  walk(root, '');
  return { files, skippedLinks, nestedProjects, truncated };
}
