// Qué grupo va dentro de cuál: sale de la ruta de su `id`. Lo usan la colocación y el Mermaid.

export interface Nested<T> {
  group: T;
  /** Cuántos lo rodean. */
  depth: number;
  /** El más cercano de ellos. */
  parent: T | null;
}

/** Los grupos, cada uno detrás del que lo contiene y antes de los que van fuera de él. */
export function nesting<T extends { id: string }>(groups: readonly T[]): Nested<T>[] {
  const sorted = groups
    .map((group) => ({ path: `${group.id}/`, group }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const above: typeof sorted = [];
  return sorted.map((entry) => {
    const { group } = entry;
    while (above.length > 0 && !group.id.startsWith((above.at(-1) as typeof entry).path)) {
      above.pop();
    }
    const found = { group, depth: above.length, parent: above.at(-1)?.group ?? null };
    above.push(entry);
    return found;
  });
}
