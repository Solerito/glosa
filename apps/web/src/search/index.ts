/**
 * El índice del buscador: símbolos, módulos y endpoints, por nombre, ruta y resumen. Solo vive en
 * memoria. Sin React.
 */
import {
  type DocComment,
  type ProjectModel,
  type SymbolId,
  type SymbolKind,
  type SymbolNode,
  shownDeclarations,
  symbolKeys,
} from "@glosa/engine";
import type { Target } from "../navigation/fragment";
import { cut, summaryOf } from "../project/docs";

export interface Hit {
  id: number;
  kind: SymbolKind | "module" | "endpoint";
  name: string;
  path: string;
  summary: string;
  exported: boolean;
  target: Target;
  /** Se dice, para distinguirlo del de instancia que se llama igual. */
  isStatic?: boolean;
}

/** Lo más largo que se busca: nadie escribe más, y así no se cuelga con un pegado enorme. */
const MAX_QUERY = 100;
const MAX_TERMS = 8;
const MAX_SUMMARY = 200;
/** Cuántos se indexan antes de soltar el hilo. */
const CHUNK = 250;
/** Cuántas palabras del vocabulario se ordenan de una vez, y cuánto se ordena sin soltar el hilo. */
const SORT_CHUNK = 5000;
const SORT_TURN_MS = 10;

/** El nombre pesa más que la ruta, y la ruta más que el resumen. */
const NAME_WEIGHT = 4;
const PATH_WEIGHT = 2;
const SUMMARY_WEIGHT = 1;
/** La palabra exacta puntúa más que su principio, y el principio más que una errata. */
const EXACT = 10;
const PREFIX = 6;
const TYPO = 3;
/** Por encima de cualquier puntuación: dos lecturas de ocho palabras, a 40 cada una. */
const TOP_SCORE = 2 * MAX_TERMS * NAME_WEIGHT * EXACT + 1;

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

const words = (text: string) => text.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const humps = (word: string) =>
  word.split(/(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u);

/** Cada palabra, entera y desde cada joroba: `findNextSlot` se encuentra por «nextslot» y «slot». */
function indexTerms(text: string): string[] {
  return words(text).flatMap((word) => {
    const parts = humps(word);
    return parts.flatMap((part, at) =>
      at < parts.length - 1 ? [part, parts.slice(at).join("")] : [part],
    );
  });
}

export const queryTerms = (query: string) =>
  words(query.slice(0, MAX_QUERY)).flatMap(humps).map(fold).slice(0, MAX_TERMS);

/** El resumen de una línea de la lista. */
export const brief = (summary: string) => cut(summary, MAX_SUMMARY);

export function searchDocuments(
  model: ProjectModel,
  /** Los comentarios de los módulos como los da la referencia, con su `@fileoverview`. */
  described: readonly { path: string; doc: DocComment | null }[] = model.modules,
  /** El título de la referencia, cuando el nombre no basta: `Result<T>`. */
  titleOf: (id: SymbolId) => string | undefined = () => undefined,
): Hit[] {
  const paths = new Map(model.modules.map(({ id, path }) => [id, path]));
  const found: Hit[] = [];
  const add = (hit: Omit<Hit, "id">) => {
    found.push({ ...hit, id: found.length });
  };

  const keys = symbolKeys(model.symbols);
  /** Las declaraciones de cada símbolo: las sobrecargas son uno. */
  const grouped = new Map<string, SymbolNode[]>();
  for (const symbol of model.symbols) {
    const key = keys.get(symbol.id) as string;
    const group = grouped.get(key);
    if (group) group.push(symbol);
    else grouped.set(key, [symbol]);
  }
  for (const group of grouped.values()) {
    const shown = shownDeclarations(group);
    const symbol = shown[0] as SymbolNode;
    const path = paths.get(symbol.moduleId);
    if (path === undefined) continue;
    add({
      kind: symbol.kind,
      name: titleOf(symbol.id) ?? symbol.qualifiedName,
      path,
      // El comentario puede estar solo en una sobrecarga posterior.
      summary: brief(summaryOf(shown)),
      exported: symbol.exported,
      target: { symbol: symbol.id },
      ...(symbol.modifiers.includes("static") && { isStatic: true }),
    });
  }
  const overviews = new Map(described.map(({ path, doc }) => [path, doc?.summary ?? ""]));
  for (const { path } of model.modules) {
    add({
      kind: "module",
      name: path.slice(path.lastIndexOf("/") + 1),
      path,
      summary: brief(overviews.get(path) ?? ""),
      exported: true,
      target: { module: path },
    });
  }
  for (const { method, path, at, handlerId } of model.endpoints) {
    add({
      kind: "endpoint",
      name: `${method} ${path}`,
      path: at.path,
      summary: "",
      exported: true,
      target: handlerId === null ? { module: at.path } : { symbol: handlerId },
    });
  }
  return found;
}

export interface SearchIndex {
  search(query: string): Hit[];
}

/** Las palabras de un campo, ordenadas, y en qué documentos sale cada una. */
interface FieldIndex {
  weight: number;
  words: string[];
  postings: number[][];
}

const pause = () => new Promise((resolve) => setTimeout(resolve));

/** Suelta el hilo solo cuando toca: cada pausa tarda varios milisegundos en volver. */
function turns() {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < SORT_TURN_MS) return;
    await pause();
    since = performance.now();
  };
}

/** Ordena por mezcla y en turnos: de una sola vez, un vocabulario grande bloquea la página. */
async function sortInTurns(items: string[], breathe: () => Promise<void>): Promise<string[]> {
  let runs: string[][] = [];
  for (let at = 0; at < items.length; at += SORT_CHUNK) {
    runs.push(items.slice(at, at + SORT_CHUNK).sort());
    await breathe();
  }
  while (runs.length > 1) {
    const merged: string[][] = [];
    for (let pair = 0; pair < runs.length; pair += 2) {
      const left = runs[pair] as string[];
      const right = runs[pair + 1] ?? [];
      const out: string[] = [];
      for (let l = 0, r = 0; l < left.length || r < right.length; ) {
        const takeLeft =
          r >= right.length || (l < left.length && (left[l] as string) < (right[r] as string));
        out.push((takeLeft ? left[l++] : right[r++]) as string);
        if (out.length % SORT_CHUNK === 0) await breathe();
      }
      merged.push(out);
    }
    runs = merged;
  }
  return runs[0] ?? [];
}

/** Si `word` sale de `term` cambiando, quitando o poniendo una sola letra. */
function oneTypo(word: string, term: string): boolean {
  const extra = word.length - term.length;
  if (extra < -1 || extra > 1) return false;
  let same = 0;
  while (same < term.length && word[same] === term[same]) same++;
  let w = same + (extra >= 0 ? 1 : 0);
  let t = same + (extra <= 0 ? 1 : 0);
  while (w < word.length && word[w] === term[t]) {
    w++;
    t++;
  }
  return w >= word.length;
}

/** Deja en `best` lo que vale `term` en cada documento por lo que dice este campo. */
function mark({ weight, words, postings }: FieldIndex, term: string, best: Uint8Array) {
  const put = (at: number, value: number) => {
    for (const id of postings[at] as number[]) if ((best[id] as number) < value) best[id] = value;
  };
  // Las que empiezan por `term` van seguidas: se busca la primera.
  let low = 0;
  let high = words.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((words[middle] as string) < term) low = middle + 1;
    else high = middle;
  }
  for (let at = low; words[at]?.startsWith(term); at++) {
    put(at, weight * (words[at] === term ? EXACT : PREFIX));
  }
  if (term.length < 5) return;
  for (let at = 0; at < words.length; at++) {
    if (oneTypo(words[at] as string, term)) put(at, weight * TYPO);
  }
}

/** La puntuación de cada documento; 0 si le falta alguna de las palabras. */
function score(terms: string[], fields: FieldIndex[], size: number): Uint16Array {
  const total = new Uint16Array(size);
  const found = new Uint8Array(size);
  for (const term of terms) {
    const best = new Uint8Array(size);
    for (const field of fields) mark(field, term, best);
    for (let id = 0; id < size; id++) {
      const value = best[id] as number;
      if (value === 0) continue;
      total[id] = (total[id] as number) + value;
      found[id] = (found[id] as number) + 1;
    }
  }
  for (let id = 0; id < size; id++) if (found[id] !== terms.length) total[id] = 0;
  return total;
}

/** Por tandas: la página atiende entre una y otra. */
export async function buildSearchIndex(documents: readonly Hit[]): Promise<SearchIndex> {
  const vocabularies = [NAME_WEIGHT, PATH_WEIGHT, SUMMARY_WEIGHT].map((weight) => ({
    weight,
    found: new Map<string, number[]>(),
  }));
  const exact = new Map<string, Set<number>>();
  /** Los que se llaman así enteros, no solo por el final. */
  const full = new Map<string, Set<number>>();
  const note = (map: Map<string, Set<number>>, key: string, id: number) => {
    const ids = map.get(key);
    if (ids) ids.add(id);
    else map.set(key, new Set([id]));
  };
  for (let at = 0; at < documents.length; at += CHUNK) {
    for (const { id, name, path, summary } of documents.slice(at, at + CHUNK)) {
      [name, path, summary].forEach((text, field) => {
        const { found } = vocabularies[field] as (typeof vocabularies)[number];
        for (const term of indexTerms(text)) {
          const word = fold(term);
          if (!word) continue;
          const ids = found.get(word);
          if (!ids) found.set(word, [id]);
          else if (ids[ids.length - 1] !== id) ids.push(id);
        }
      });
      // El nombre entero y, en un método, también sin su clase.
      note(full, fold(name), id);
      for (const whole of [name, name.slice(name.lastIndexOf(".") + 1)]) {
        note(exact, fold(whole), id);
      }
    }
    await pause();
  }

  const fields: FieldIndex[] = [];
  const breathe = turns();
  for (const { weight, found } of vocabularies) {
    const words = await sortInTurns([...found.keys()], breathe);
    fields.push({ weight, words, postings: words.map((word) => found.get(word) as number[]) });
    await breathe();
  }

  return {
    search(query) {
      const terms = queryTerms(query);
      const typed = query.slice(0, MAX_QUERY).trim();
      const named = exact.get(fold(typed));
      const whole = full.get(fold(typed));
      /** 2: se llama así; 1: solo acaba así. */
      const matchOf = (id: number) => (whole?.has(id) ? 2 : Number(named?.has(id) ?? false));
      // `$` y `_` no son palabras: se buscan tal cual en los nombres.
      if (terms.length === 0) {
        if (!/[$_]/.test(typed)) return [];
        const rank = (hit: Hit) => matchOf(hit.id) * 2 + Number(hit.exported);
        return documents
          .filter(({ name }) => name.includes(typed))
          .sort((a, b) => rank(b) - rank(a));
      }
      const split = terms.filter(Boolean);
      // Las mayúsculas escritas no deciden: también se buscan las palabras sin partir en jorobas.
      const unsplit = words(typed).slice(0, MAX_TERMS).map(fold).filter(Boolean);
      const readings = split.join(" ") === unsplit.join(" ") ? [split] : [split, unsplit];
      // Con una o dos letras casi todo coincide en el resumen, y con una, también en la ruta.
      const longest = Math.max(...terms.map((term) => term.length));
      const looked = fields.slice(0, longest > 2 ? 3 : longest);

      const ranks = new Int32Array(documents.length);
      for (const reading of readings) {
        if (reading.length === 0) continue;
        score(reading, looked, documents.length).forEach((value, id) => {
          ranks[id] = (ranks[id] as number) + value;
        });
      }
      const matched: number[] = [];
      for (let id = 0; id < documents.length; id++) {
        const value = ranks[id] as number;
        if (value === 0) continue;
        // Primero el nombre exacto (antes entero que final), luego lo exportado y la puntuación.
        const tier = matchOf(id) * 2 + Number(documents[id]?.exported);
        ranks[id] = tier * TOP_SCORE + value;
        matched.push(id);
      }
      // La ordenación es estable: a igualdad, el orden de los documentos.
      matched.sort((a, b) => (ranks[b] as number) - (ranks[a] as number));
      return matched.map((id) => documents[id] as Hit);
    },
  };
}
