import type { Reference, SymbolTarget } from '../binder/binder';
import { Binder, targetLocation } from '../binder/binder';
import { parseExport } from '../export-parser/parser';
import type { FileAnalysis } from './analyze';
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

/** Object that owns the target (undefined: a variable, only referenced in its own file). */
function ownerObject(t: SymbolTarget): ObjectSymbol | undefined {
  return t.kind === 'object' || t.kind === 'field' || t.kind === 'procedure' ? t.object : undefined;
}

/** Can the file reference something of `object`? Decided by the lookups its binding recorded (0.3.9). */
function mayReference(fa: FileAnalysis, object: ObjectSymbol): boolean {
  if (fa.objects[0] === object || !fa.deps) return true;
  return fa.deps.includes(object.key) || fa.deps.includes(`N:${object.type}:${object.name.toUpperCase()}`);
}

/**
 * References of a file. A file whose binding was released or reused from the cache (CLI, language
 * server on large projects) is parsed and bound again for this call only.
 */
function referencesOf(analysis: ProjectAnalysis, fa: FileAnalysis): Reference[] {
  if (fa.bind) return fa.bind.references;
  const sym = fa.objects[0];
  if (fa.objects.length !== 1 || analysis.index.get(sym.type, sym.id) !== sym) return [];
  const parse = fa.parse ?? parseExport(fa.file.text);
  if (parse.objects.length !== 1) return [];
  return new Binder(fa.file, parse.objects[0], sym, analysis.index).bind().references;
}

/**
 * Makes sure a file has its syntax tree and binding (released after the run with retainSyntax
 * 'overlays'/'none'). The language server calls it for documents it answers requests on.
 */
export function ensureBound(analysis: ProjectAnalysis, fa: FileAnalysis): void {
  if (fa.bind && fa.parse) return;
  const sym = fa.objects[0];
  fa.parse ??= parseExport(fa.file.text);
  if (fa.bind || fa.objects.length !== 1 || fa.parse.objects.length !== 1 || analysis.index.get(sym.type, sym.id) !== sym) return;
  fa.bind = new Binder(fa.file, fa.parse.objects[0], sym, analysis.index).bind();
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
  const owner = ownerObject(target);
  const declUri = targetLocation(target)?.uri;
  for (const fa of files) {
    if (owner ? !mayReference(fa, owner) : declUri ? fa.file.uri !== declUri : !fa.bind) continue;
    for (const r of referencesOf(analysis, fa)) {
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
    if (!owner || owner === object || !mayReference(fa, object)) continue;
    for (const r of referencesOf(analysis, fa)) {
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
