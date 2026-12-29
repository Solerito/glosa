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

/** Dónde se ha mirado o, con `sought`, los nombres que se buscan. */
export interface LookedIn {
  lookedIn: string[];
  sought?: true;
}

export function singleFact(claims: readonly Sourced<string>[], looked: LookedIn): Fact<string> {
  const groups = group(claims);
  const [first, second] = groups;
  if (!first) return { status: "missing", ...looked };
  if (!second) return { status: "found", ...first };
  return {
    status: "conflict",
    options: groups.map(({ value, sources }) => ({ value, source: sources[0] as SourceRef })),
  };
}

/**
 * `subject` dice de qué habla un valor, o `null` si no puede chocar con otro. Chocan dos valores
 * distintos de lo mismo dichos por archivos distintos de una misma carpeta. Un valor que además se
 * dice en una carpeta sin choque sale dos veces: allí no está en conflicto.
 */
export function listFact<T>(
  claims: readonly Sourced<T>[],
  looked: LookedIn,
  subject: (value: T) => string | null = () => null,
): FactList<T> {
  const groups = group(claims);
  if (groups.length === 0) return { status: "missing", ...looked };

  const keyOf = (about: string, { path }: SourceRef) => JSON.stringify([about, folderOf(path)]);
  const shared = new Map<string, { values: Set<number>; files: Set<string> }>();
  for (const [at, { value, sources }] of groups.entries()) {
    const about = subject(value);
    if (about === null) continue;
    for (const source of sources) {
      const key = keyOf(about, source);
      let found = shared.get(key);
      if (!found) {
        found = { values: new Set(), files: new Set() };
        shared.set(key, found);
      }
      found.values.add(at);
      found.files.add(source.path);
    }
  }
  const items = groups.flatMap(({ value, sources }) => {
    const about = subject(value);
    const isClash = (source: SourceRef) => {
      const found = about === null ? undefined : shared.get(keyOf(about, source));
      return found !== undefined && found.values.size > 1 && found.files.size > 1;
    };
    const clashing = sources.filter(isClash);
    const calm = sources.filter((source) => !isClash(source));
    return [
      ...(clashing.length > 0 ? [{ value, sources: clashing, conflict: true }] : []),
      ...(calm.length > 0 ? [{ value, sources: calm, conflict: false }] : []),
    ];
  });
  return { status: "found", items };
}
