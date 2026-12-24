// Los ciclos de imports (R12 y R13 de la 2.5): componentes fuertemente conexos con Tarjan, sin
// recursión. Cuentan los imports que no son ambiguos y, salvo que se pidan, no los archivos de
// prueba. Lo de fuera de la carpeta pedida sí: el ciclo existe aunque no se vea entero.
import type { ModuleId, ProjectModel } from "../../model/project";
import { KeyMap } from "./key-map";
import { modulesInScope } from "./scope";

/** De cada vértice, los que le siguen. Devuelve los componentes. */
function components(next: readonly (readonly number[])[]): number[][] {
  const found: number[][] = [];
  /** El orden en que se ha visto cada uno, o -1. */
  const order = next.map(() => -1);
  /** El más antiguo al que se llega desde él. */
  const low = next.map(() => 0);
  const pending: number[] = [];
  const isPending = next.map(() => false);
  let seen = 0;
  for (const start of next.keys()) {
    if (order[start] !== -1) continue;
    /** El camino abierto: cada vértice y por cuál de sus siguientes va. */
    const path: { vertex: number; at: number }[] = [{ vertex: start, at: 0 }];
    for (let step = path.at(-1); step; step = path.at(-1)) {
      const { vertex, at } = step;
      if (at === 0) {
        order[vertex] = low[vertex] = seen;
        seen += 1;
        pending.push(vertex);
        isPending[vertex] = true;
      }
      const to = next[vertex]?.[at];
      if (to !== undefined) {
        step.at += 1;
        if (order[to] === -1) path.push({ vertex: to, at: 0 });
        else if (isPending[to]) low[vertex] = Math.min(low[vertex] ?? 0, order[to] ?? 0);
        continue;
      }
      path.pop();
      const above = path.at(-1)?.vertex;
      if (above !== undefined) low[above] = Math.min(low[above] ?? 0, low[vertex] ?? 0);
      if (low[vertex] !== order[vertex]) continue;
      const component: number[] = [];
      let member: number | undefined;
      do {
        member = pending.pop();
        if (member === undefined) break;
        isPending[member] = false;
        component.push(member);
      } while (member !== vertex);
      found.push(component);
    }
  }
  return found;
}

/**
 * `next`: de cada módulo, por su posición, los que importa con seguridad. Devuelve los que forman un
 * ciclo: dos o más que se alcanzan entre sí, o uno que se importa a sí mismo.
 */
export function cyclesIn(next: readonly (readonly number[])[]): number[][] {
  return components(next).filter((component) => {
    const [only = -1] = component;
    return component.length > 1 || Boolean(next[only]?.includes(only));
  });
}

/** Los ciclos, de mayor a menor, cada uno con sus módulos en orden. */
export function cyclesOf(model: ProjectModel, tests = false): ModuleId[][] {
  // En orden: así el resultado no depende del orden en que llegan.
  const ids = modulesInScope(model, null, tests)
    .map(({ id }) => id)
    .sort();
  const indexes = new KeyMap<number>();
  for (const [i, id] of ids.entries()) indexes.set(id, i);
  const next: number[][] = ids.map(() => []);
  for (const { kind, from, targets, confidence } of model.relations) {
    if (kind !== "imports" || confidence === "ambiguous") continue;
    const source = indexes.get(from);
    if (source === undefined) continue;
    for (const target of targets) {
      const to = target.kind === "module" ? indexes.get(target.id) : undefined;
      if (to !== undefined) next[source]?.push(to);
    }
  }
  return cyclesIn(next)
    .map((component) => component.sort((a, b) => a - b))
    .sort((a, b) => b.length - a.length || (a[0] ?? 0) - (b[0] ?? 0))
    .map((component) => component.map((i) => ids[i] ?? ""));
}
