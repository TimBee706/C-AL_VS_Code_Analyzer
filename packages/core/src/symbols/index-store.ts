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
  /**
   * When set, every lookup is recorded here (0.3.9): the objects a file's binding depended on.
   * Keys are object keys (`Table:18`) and name keys (`N:Table:CUSTOMER`).
   */
  tracker?: Set<string>;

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
    this.tracker?.add(objectKey(type, id));
    return this.byKey.get(objectKey(type, id));
  }

  /** Name lookup; ambiguous names resolve to nothing rather than a random target (UX-007). */
  getByName(type: ObjectType, name: string): ObjectSymbol | undefined {
    this.tracker?.add(`N:${type}:${name.toUpperCase()}`);
    const list = this.byName.get(`${type}:${name.toUpperCase()}`)?.filter((o) => this.byKey.get(o.key) === o);
    return list && list.length === 1 ? list[0] : undefined;
  }

  /** All indexed objects of a type with this name (more than one: ambiguous). */
  namesakes(type: ObjectType, name: string): ObjectSymbol[] {
    this.tracker?.add(`N:${type}:${name.toUpperCase()}`);
    return this.byName.get(`${type}:${name.toUpperCase()}`)?.filter((o) => this.byKey.get(o.key) === o) ?? [];
  }

  /** Duplicate declarations of an identity (recorded like a lookup). */
  duplicatesOf(type: ObjectType, id: number): ObjectSymbol[] | undefined {
    const key = objectKey(type, id);
    this.tracker?.add(key);
    return this.duplicates.get(key);
  }

  /**
   * State of a dependency key for result reuse: declaration hashes of the objects it resolves to
   * (`hashOf` gives the hash of one object), 'dup' for duplicated identities, '-' for none.
   */
  dependencyState(dep: string, hashOf: (o: ObjectSymbol) => string): string {
    if (dep.startsWith('N:')) {
      const i = dep.indexOf(':', 2);
      const list = this.byName.get(`${dep.slice(2, i)}:${dep.slice(i + 1)}`) ?? [];
      return list.map((o) => (this.byKey.get(o.key) === o ? hashOf(o) : 'dup')).join(',') || '-';
    }
    if (this.duplicates.has(dep)) return 'dup';
    const o = this.byKey.get(dep);
    return o ? hashOf(o) : '-';
  }

  all(): ObjectSymbol[] {
    return [...this.byKey.values()].sort((a, b) => a.type.localeCompare(b.type) || a.id - b.id);
  }

  get size(): number {
    return this.byKey.size;
  }
}
