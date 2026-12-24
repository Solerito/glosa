/**
 * El índice del buscador: símbolos, módulos y endpoints, por nombre, ruta y resumen. Solo vive en
 * memoria. Sin React.
 */
import type { ProjectModel, SymbolKind } from "@glosa/engine";
import MiniSearch from "minisearch";
import type { Target } from "../navigation/fragment";

export interface Hit {
  id: number;
  kind: SymbolKind | "module" | "endpoint";
  name: string;
  path: string;
  summary: string;
  exported: boolean;
  target: Target;
}

/** Lo más largo que se busca: nadie escribe más, y así no se cuelga con un pegado enorme. */
const MAX_QUERY = 100;
const MAX_TERMS = 8;
const MAX_SUMMARY = 200;
/** Cuántos se indexan antes de soltar el hilo. */
const CHUNK = 250;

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

export function searchDocuments(model: ProjectModel): Hit[] {
  const paths = new Map(model.modules.map(({ id, path }) => [id, path]));
  const found: Hit[] = [];
  const seen = new Set<string>();
  const add = (hit: Omit<Hit, "id">) => found.push({ ...hit, id: found.length });
  const brief = (summary: string | undefined) => (summary ?? "").slice(0, MAX_SUMMARY);

  for (const symbol of model.symbols) {
    const path = paths.get(symbol.moduleId);
    if (path === undefined) continue;
    // Las sobrecargas son un solo resultado.
    const key = JSON.stringify([path, symbol.qualifiedName, symbol.kind]);
    if (seen.has(key)) continue;
    seen.add(key);
    add({
      kind: symbol.kind,
      name: symbol.qualifiedName,
      path,
      summary: brief(symbol.doc?.summary),
      exported: symbol.exported,
      target: { symbol: symbol.id },
    });
  }
  for (const { path, doc } of model.modules) {
    add({
      kind: "module",
      name: path.slice(path.lastIndexOf("/") + 1),
      path,
      summary: brief(doc?.summary),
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

/** Por tandas: la página atiende entre una y otra. */
export async function buildSearchIndex(documents: readonly Hit[]): Promise<SearchIndex> {
  const mini = new MiniSearch<Hit>({
    fields: ["name", "path", "summary"],
    tokenize: indexTerms,
    processTerm: fold,
  });
  const exact = new Map<string, Set<number>>();
  for (let at = 0; at < documents.length; at += CHUNK) {
    const chunk = documents.slice(at, at + CHUNK);
    mini.addAll(chunk);
    for (const { id, name } of chunk) {
      // El nombre entero y, en un método, también sin su clase.
      for (const whole of [name, name.slice(name.lastIndexOf(".") + 1)]) {
        const key = fold(whole);
        const ids = exact.get(key);
        if (ids) ids.add(id);
        else exact.set(key, new Set([id]));
      }
    }
    await new Promise((resolve) => setTimeout(resolve));
  }

  return {
    search(query) {
      const terms = queryTerms(query);
      const typed = query.slice(0, MAX_QUERY).trim();
      const named = exact.get(fold(typed));
      // `$` y `_` no son palabras: se buscan tal cual en los nombres.
      if (terms.length === 0) {
        if (!/[$_]/.test(typed)) return [];
        const rank = (hit: Hit) => (named?.has(hit.id) ? 2 : 0) + Number(hit.exported);
        return documents
          .filter(({ name }) => name.includes(typed))
          .sort((a, b) => rank(b) - rank(a));
      }
      const split = terms.join(" ");
      // Las mayúsculas escritas no deciden: también se buscan las palabras sin partir en jorobas.
      const unsplit = words(typed).slice(0, MAX_TERMS).map(fold).join(" ");
      const all = (text: string) => ({ combineWith: "AND" as const, queries: [text] });
      const sought =
        split === unsplit
          ? split
          : { combineWith: "OR" as const, queries: [split, unsplit].map(all) };
      const longest = Math.max(...terms.map((term) => term.length));
      const results = mini.search(sought, {
        tokenize: (text) => text.split(" "),
        processTerm: (term) => term,
        combineWith: "AND",
        prefix: true,
        fuzzy: (term) => (term.length >= 5 ? 1 : false),
        // Con una o dos letras casi todo coincide en el resumen, y con una, también en la ruta.
        fields: longest > 2 ? undefined : longest === 2 ? ["name", "path"] : ["name"],
        boost: { name: 4, path: 2 },
      });
      const ranked = results.map(({ id, score }) => ({
        hit: documents[id as number] as Hit,
        score,
      }));
      const first = (hit: Hit) => (named?.has(hit.id) ? 1 : 0);
      return ranked
        .sort(
          (a, b) =>
            first(b.hit) - first(a.hit) ||
            Number(b.hit.exported) - Number(a.hit.exported) ||
            b.score - a.score,
        )
        .map(({ hit }) => hit);
    },
  };
}
