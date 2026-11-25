import type { Reference, SymbolTarget } from '../binder/binder';
import { targetLocation } from '../binder/binder';
import type { Location, ObjectSymbol } from '../symbols/model';
import type { ProjectAnalysis } from './analyze';

/**
 * Stable identity of a binding target (S04 reference graph). Built-ins have no declaration in the
 * project and are not part of the graph.
 */
export function targetKey(t: SymbolTarget): string | undefined {
  switch (t.kind) {
    case 'field':
      return t.field.symbolId;
    case 'procedure':
      return t.procedure.symbolId;
    case 'variable':
      return t.variable.symbolId;
    case 'object':
      return t.object.symbolId;
    default:
      return undefined;
  }
}

export interface ReferenceHit {
  uri: string;
  file: string;
  reference: Reference;
}

/** All bound references to the target, in file order (Find All References). */
export function findReferences(analysis: ProjectAnalysis, target: SymbolTarget, includeDeclaration = true): Location[] {
  const key = targetKey(target);
  if (!key) return [];
  const out: Location[] = [];
  const seen = new Set<string>();
  const push = (loc: Location) => {
    const k = `${loc.uri}#${loc.range.start.line}:${loc.range.start.character}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(loc);
  };
  if (includeDeclaration) {
    const decl = targetLocation(target);
    if (decl) push(decl);
  }
  const files = [...analysis.files].sort((a, b) => (a.file.relativePath < b.file.relativePath ? -1 : a.file.relativePath > b.file.relativePath ? 1 : 0));
  for (const fa of files) {
    for (const r of fa.bind?.references ?? []) {
      if (targetKey(r.target) === key) push({ uri: fa.file.uri, range: r.range });
    }
  }
  return out;
}

/** Objects that reference `object` (incoming edges of the object graph). */
export function referencingObjects(analysis: ProjectAnalysis, object: ObjectSymbol): ObjectSymbol[] {
  const result = new Map<string, ObjectSymbol>();
  for (const fa of analysis.files) {
    const owner = fa.objects[0];
    if (!owner || owner === object) continue;
    for (const r of fa.bind?.references ?? []) {
      const t = r.target;
      const targetObject = t.kind === 'object' ? t.object : t.kind === 'field' || t.kind === 'procedure' ? t.object : undefined;
      if (targetObject === object) {
        result.set(owner.key, owner);
        break;
      }
    }
  }
  return [...result.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}
