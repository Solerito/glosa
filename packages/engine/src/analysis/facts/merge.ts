// De lo que dice cada archivo a un dato: se juntan los valores iguales y se marcan los que chocan.
import type { Fact, FactList, SourceRef } from "../../model/project";

export interface Sourced<T> {
  value: T;
  source: SourceRef;
}

export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Los valores distintos en orden de aparición, con un origen por archivo. */
function group<T>(claims: readonly Sourced<T>[]): { value: T; sources: SourceRef[] }[] {
  const groups = new Map<string, { value: T; sources: Map<string, SourceRef> }>();
  for (const { value, source } of claims) {
    const key = JSON.stringify(value);
    let found = groups.get(key);
    if (!found) {
      found = { value, sources: new Map() };
      groups.set(key, found);
    }
    if (!found.sources.has(source.path)) found.sources.set(source.path, source);
  }
  return [...groups.values()].map(({ value, sources }) => ({
    value,
    sources: [...sources.values()],
  }));
}

export function singleFact(claims: readonly Sourced<string>[], lookedIn: string[]): Fact<string> {
  const groups = group(claims);
  const [first, second] = groups;
  if (!first) return { status: "missing", lookedIn };
  if (!second) return { status: "found", ...first };
  return {
    status: "conflict",
    options: groups.map(({ value, sources }) => ({ value, source: sources[0] as SourceRef })),
  };
}

/**
 * `subject` dice de qué habla un valor, o `null` si no puede chocar con otro. Chocan dos valores
 * distintos de lo mismo dichos por archivos distintos de una misma carpeta.
 */
export function listFact<T>(
  claims: readonly Sourced<T>[],
  lookedIn: string[],
  subject: (value: T) => string | null = () => null,
): FactList<T> {
  const items = group(claims).map((item) => ({ ...item, conflict: false }));
  if (items.length === 0) return { status: "missing", lookedIn };

  const shared = new Map<string, { items: Set<(typeof items)[number]>; files: Set<string> }>();
  for (const item of items) {
    const about = subject(item.value);
    if (about === null) continue;
    for (const { path } of item.sources) {
      const key = JSON.stringify([about, folderOf(path)]);
      let found = shared.get(key);
      if (!found) {
        found = { items: new Set(), files: new Set() };
        shared.set(key, found);
      }
      found.items.add(item);
      found.files.add(path);
    }
  }
  for (const found of shared.values()) {
    if (found.items.size < 2 || found.files.size < 2) continue;
    for (const item of found.items) item.conflict = true;
  }
  return { status: "found", items };
}
