/** Las funciones del proyecto, para elegir de cuál se dibujan las llamadas. */
import type { ProjectModel, StoredProject, SymbolNode } from "@glosa/engine";
// Sin `import()`: sin red, el trozo aparte podría no llegar.
import { summaryOf } from "../../project/docs";
import { brief, buildSearchIndex, type Hit, type SearchIndex } from "../../search";

const CALLABLE = new Set(["function", "method", "constructor"]);
/** Cuántos se miran antes de soltar el hilo. */
const CHUNK = 2000;
const PROPOSED = 5;

export const isCallable = (kind: string) => CALLABLE.has(kind);
export const isStatic = ({ modifiers }: SymbolNode) => modifiers.includes("static");

/**
 * Las que son una sola caja en el diagrama: las sobrecargas, con el mismo criterio que el motor. Una
 * estática y otra de instancia que se llamen igual son dos, y cada función `_` decorada es la suya.
 */
export const overloadKey = (symbol: SymbolNode) => {
  const { id, kind, name, parentId, moduleId, decorators } = symbol;
  // `isAnonymous` del motor, que no lo exporta.
  const own = name === "_" && decorators.length > 0 ? id : (parentId ?? moduleId);
  // Con la longitud del nombre por delante no se confunden dos sitios.
  return `${kind} ${isStatic(symbol)} ${name.length} ${name}${own}`;
};

export interface Functions {
  index: SearchIndex;
  /** Las que más llaman y más son llamadas. */
  top: Hit[];
  count: number;
  /** Las que están en archivos de prueba y no se han mirado. */
  hidden: number;
  /** Los `id` de las estáticas, para distinguirlas de una de instancia con su nombre. */
  statics: ReadonlySet<number>;
}

const pause = () => new Promise((resolve) => setTimeout(resolve));

async function each<T>(items: readonly T[], visit: (item: T) => void) {
  for (let at = 0; at < items.length; at += CHUNK) {
    for (const item of items.slice(at, at + CHUNK)) visit(item);
    await pause();
  }
}

async function collect(model: ProjectModel, tests: boolean): Promise<Functions> {
  const skipped = new Set(
    tests ? [] : model.files.filter(({ isTest }) => isTest).map(({ path }) => path),
  );
  const paths = new Map(model.modules.map(({ id, path }) => [id, path]));
  const documents: Hit[] = [];
  /** De cada símbolo, su función; las sobrecargas son una. */
  const byId = new Map<string, number>();
  const seen = new Map<string, number>();
  const statics = new Set<number>();
  /** Lo que no se mira: desde ahí tampoco cuentan las llamadas. */
  const unseen = new Set<string>();
  for (const { id, path } of model.modules) if (skipped.has(path)) unseen.add(id);
  let hidden = 0;
  await each(model.symbols, (symbol) => {
    const { id, moduleId, kind, qualifiedName, exported } = symbol;
    const path = paths.get(moduleId);
    if (path === undefined) return;
    if (skipped.has(path)) {
      unseen.add(id);
      if (isCallable(kind)) hidden += 1;
      return;
    }
    if (!isCallable(kind)) return;
    const key = overloadKey(symbol);
    let at = seen.get(key);
    if (at === undefined) {
      at = documents.length;
      seen.set(key, at);
      const summary = brief(summaryOf([symbol]));
      const target = { symbol: id };
      documents.push({ id: at, kind, name: qualifiedName, path, summary, exported, target });
      if (isStatic(symbol)) statics.add(at);
    }
    // El comentario puede estar solo en una sobrecarga posterior.
    const document = documents[at] as Hit;
    document.summary ||= brief(summaryOf([symbol]));
    byId.set(id, at);
  });

  const links = documents.map(() => 0);
  const count = (id: string) => {
    const at = byId.get(id);
    if (at !== undefined) links[at] = (links[at] as number) + 1;
  };
  await each(model.relations, ({ kind, from, targets }) => {
    if ((kind !== "calls" && kind !== "instantiates") || unseen.has(from)) return;
    count(from);
    for (const target of targets) if (target.kind !== "external") count(target.id);
  });
  // Sin ordenar las cien mil: se guardan las cinco mejores.
  const best: number[] = [];
  for (let at = 0; at < links.length; at += 1) {
    const found = links[at] as number;
    if (found === 0) continue;
    if (best.length === PROPOSED && found <= (links[best[PROPOSED - 1] as number] as number)) {
      continue;
    }
    const place = best.findIndex((other) => (links[other] as number) < found);
    best.splice(place < 0 ? best.length : place, 0, at);
    best.length = Math.min(best.length, PROPOSED);
  }

  return {
    index: await buildSearchIndex(documents),
    top: best.map((at) => documents[at] as Hit),
    count: documents.length,
    hidden,
    statics,
  };
}

const kept = new WeakMap<StoredProject, Map<boolean, Promise<Functions>>>();

export function loadFunctions(project: StoredProject, tests: boolean): Promise<Functions> {
  const entries = kept.get(project) ?? new Map<boolean, Promise<Functions>>();
  kept.set(project, entries);
  let found = entries.get(tests);
  if (!found) {
    found = collect(project.model, tests);
    entries.set(tests, found);
    // Si falla, se puede volver a pedir.
    found.catch(() => entries.delete(tests));
  }
  return found;
}
