import type { ObjectType } from '../export-parser/model';
import { objectKey, ObjectSymbol } from './model';
import { ExternalObjects } from '../platform-model/system-objects';

/** In-memory object index of one project context (WS-011: never shared across projects). */
export class ProjectIndex {
  private readonly byKey = new Map<string, ObjectSymbol>();
  private readonly byName = new Map<string, ObjectSymbol[]>();
  /** Identities declared more than once (WS-004). Not resolvable. */
  readonly duplicates = new Map<string, ObjectSymbol[]>();
  /** Objects known to exist outside the export (system tables, calconfig.json platform.objects). */
  external = new ExternalObjects();
  /** Additional system function names from calconfig.json (platform.functions), upper-cased. */
  extraFunctions: ReadonlySet<string> = new Set();

  add(o: ObjectSymbol): void {
    const dup = this.duplicates.get(o.key);
    if (dup) {
      dup.push(o);
      return;
    }
    const existing = this.byKey.get(o.key);
    if (existing) {
      this.byKey.delete(o.key);
      this.duplicates.set(o.key, [existing, o]);
      return;
    }
    this.byKey.set(o.key, o);
    const nk = `${o.type}:${o.name.toUpperCase()}`;
    const list = this.byName.get(nk) ?? [];
    list.push(o);
    this.byName.set(nk, list);
  }

  get(type: ObjectType, id: number): ObjectSymbol | undefined {
    return this.byKey.get(objectKey(type, id));
  }

  /** Name lookup; ambiguous names resolve to nothing rather than a random target (UX-007). */
  getByName(type: ObjectType, name: string): ObjectSymbol | undefined {
    const list = this.byName.get(`${type}:${name.toUpperCase()}`)?.filter((o) => this.byKey.get(o.key) === o);
    return list && list.length === 1 ? list[0] : undefined;
  }

  /** All indexed objects of a type with this name (more than one: ambiguous). */
  namesakes(type: ObjectType, name: string): ObjectSymbol[] {
    return this.byName.get(`${type}:${name.toUpperCase()}`)?.filter((o) => this.byKey.get(o.key) === o) ?? [];
  }

  all(): ObjectSymbol[] {
    return [...this.byKey.values()].sort((a, b) => a.type.localeCompare(b.type) || a.id - b.id);
  }

  get size(): number {
    return this.byKey.size;
  }
}
