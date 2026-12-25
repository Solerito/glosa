import { type Language, Query, type Tree } from "web-tree-sitter";
import type { GrammarId } from "../model/project";
import { type ParseRequest, parseWith } from "./code-parser";
import type { GrammarHost, HighlightHost } from "./grammar-host";
import { grammarLoaderFor } from "./grammar-loader";
import {
  abandon,
  assertRuntimeAlive,
  isWasmRuntimeError,
  markRuntimeCrashed,
  runtimeCrash,
} from "./runtime";

export interface HighlightToken {
  /** Posiciones de la cadena de JavaScript; `end` no entra. */
  start: number;
  end: number;
  /** La captura de `highlights.scm`, sin la arroba. */
  name: string;
}

export type HighlightResult =
  /** Ordenados y sin solaparse. `isPartial` si faltan trozos, casi siempre por `maxTokens`. */
  | { status: "done"; tokens: HighlightToken[]; isPartial: boolean }
  | { status: "timeout" }
  | { status: "cancelled" }
  | { status: "crashed"; cause: unknown };

export interface Highlighter {
  /**
   * `timeLimitMs` cuenta el análisis y la consulta, no la carga. Rechaza como `CodeParser.parse`,
   * y con `HighlightQueryError` si no hay consulta o no vale.
   */
  highlight(request: ParseRequest & { maxTokens: number }): Promise<HighlightResult>;
}

/** No hay consulta de resaltado para esta gramática, o no compila. El parser sigue sirviendo. */
export class HighlightQueryError extends Error {
  readonly grammarId: GrammarId;

  constructor(grammarId: GrammarId, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`No se puede resaltar la gramática "${grammarId}": ${detail}`, { cause });
    this.name = "HighlightQueryError";
    this.grammarId = grammarId;
  }
}

/**
 * Coincidencias a medias que se guardan a la vez. Un patrón que mira dentro de un nodo queda a medias
 * mientras se recorren sus descendientes: sin tope, el anidamiento extremo es cuadrático.
 */
const MATCH_LIMIT = 256;

/**
 * Lo que esté más hondo en el árbol se queda sin tonos; el código corriente no pasa de unos cientos.
 * El coste en árboles profundos crece con el cuadrado de este tope, porque los patrones `(_ …)` de
 * C# dejan una coincidencia a medias por nivel que `MATCH_LIMIT` no cuenta. Además, el cursor guarda
 * la profundidad en 16 bits y pasado 65.535 no acaba.
 */
const MAX_START_DEPTH = 2000;

interface Capture extends HighlightToken {
  /** Posición del patrón en la consulta: a igual rango gana el posterior. */
  pattern: number;
}

type QueryOutcome =
  | { status: "done"; captures: Capture[]; isPartial: boolean }
  | { status: "timeout" }
  | { status: "cancelled" };

export function createHighlighter(host: GrammarHost & HighlightHost): Highlighter {
  const loadGrammar = grammarLoaderFor(host);
  const texts = new Map<GrammarId, Promise<string>>();
  const queries = new Map<GrammarId, Query | HighlightQueryError>();

  function loadText(id: GrammarId): Promise<string> {
    let text = texts.get(id);
    if (!text) {
      text = (async () => {
        const loaded = await host.loadHighlights(id);
        // Una consulta no empieza por `<`: es una página, como la de un portal cautivo. No se guarda.
        if (loaded.trimStart().startsWith("<")) throw new Error("no es una consulta");
        return loaded;
      })().catch((error: unknown) => {
        texts.delete(id);
        throw new HighlightQueryError(id, error);
      });
      texts.set(id, text);
    }
    return text;
  }

  /** Una vez por gramática, también si falla. `undefined` si compilar ha roto el runtime. */
  function compile(id: GrammarId, language: Language, text: string): Query | undefined {
    let entry = queries.get(id);
    if (!entry) {
      try {
        if (!text.trim()) throw new Error("la consulta está vacía");
        entry = new Query(language, text);
        // Dura lo que el proceso, como la gramática: que no se recoja sobre un runtime muerto.
        abandon(entry);
      } catch (error) {
        if (isWasmRuntimeError(error)) {
          markRuntimeCrashed(error);
          return undefined;
        }
        entry = new HighlightQueryError(id, error);
      }
      queries.set(id, entry);
    }
    if (entry instanceof HighlightQueryError) throw entry;
    return entry;
  }

  return {
    async highlight(request) {
      const { grammar, signal, maxTokens } = request;
      assertRuntimeAlive();
      if (signal.aborted) return { status: "cancelled" };
      const language = await loadGrammar(grammar).finally(assertRuntimeAlive);
      const text = await loadText(grammar).finally(assertRuntimeAlive);
      assertRuntimeAlive();
      if (signal.aborted) return { status: "cancelled" };
      const query = compile(grammar, language, text);
      if (!query) {
        // Lo siguiente lanzaría `RuntimeCrashedError`: este archivo es el que se da por roto.
        return { status: "crashed", cause: runtimeCrash()?.cause };
      }

      const parsed = await parseWith(loadGrammar, request, (tree, startedAt) =>
        runQuery(query, tree, request, startedAt),
      );
      if (parsed.status !== "parsed") return parsed;
      const outcome = parsed.value;
      if (outcome.status !== "done") return outcome;
      const { tokens, isCut } = flatten(outcome.captures, maxTokens);
      return { status: "done", tokens, isPartial: isCut || outcome.isPartial };
    },
  };
}

/** Sin ningún `await`. Lo que lance el wasm aquí deja el runtime por muerto, como al analizar. */
function runQuery(
  query: Query,
  tree: Tree,
  { timeLimitMs, signal, now }: ParseRequest,
  startedAt: number,
): QueryOutcome {
  let cut: "timeout" | "cancelled" | undefined;
  // Como al analizar: una excepción no puede cruzar el wasm.
  let thrown: { error: unknown } | undefined;
  // Negado para que un límite `NaN` corte en vez de no cortar nunca.
  const isLate = () => !(now() - startedAt < timeLimitMs);
  const progressCallback = () => {
    try {
      if (signal.aborted) cut = "cancelled";
      else if (isLate()) cut = "timeout";
    } catch (error) {
      thrown = { error };
    }
    return thrown !== undefined || cut !== undefined;
  };

  const root = tree.rootNode;
  let matches: ReturnType<Query["matches"]>;
  try {
    // `matches` y no `captures`: ordenar las capturas dentro del wasm es cuadrático.
    matches = query.matches(root, {
      matchLimit: MATCH_LIMIT,
      maxStartDepth: MAX_START_DEPTH,
      progressCallback,
    });
  } catch (error) {
    markRuntimeCrashed(error);
    // Da igual cuál: con el runtime muerto, el resultado es `crashed`.
    return { status: "cancelled" };
  }
  if (thrown) throw thrown.error;
  // El aviso solo llega cada cierto trabajo: se vuelve a mirar al acabar.
  if (!cut && signal.aborted) cut = "cancelled";
  if (cut ?? isLate()) return { status: cut ?? "timeout" };

  const captures: Capture[] = [];
  for (const { patternIndex, captures: found } of matches) {
    for (const { name, node } of found) {
      captures.push({
        start: node.startIndex,
        end: node.endIndex,
        name,
        pattern: patternIndex,
      });
    }
  }
  return { status: "done", captures, isPartial: query.didExceedMatchLimit() };
}

/**
 * Los nodos de un árbol se anidan o no se tocan: basta una pila, y el trozo lo pone la captura de
 * arriba. Al ordenar, las de fuera van antes y, a igual rango, la del patrón posterior queda arriba.
 */
function flatten(captures: Capture[], maxTokens: number) {
  captures.sort((a, b) => a.start - b.start || b.end - a.end || a.pattern - b.pattern);
  const tokens: HighlightToken[] = [];
  const open: Capture[] = [];
  let position = 0;
  let isCut = false;

  function emit(end: number, name: string) {
    if (end <= position) return;
    // Negado para que un `maxTokens` `NaN` no deje pasar ninguno.
    if (tokens.length < maxTokens) tokens.push({ start: position, end, name });
    else isCut = true;
    position = end;
  }

  /** Cierra las que acaban antes de `limit` y escribe hasta él lo que quede de la que siga. */
  function advance(limit: number) {
    let top = open.at(-1);
    while (top && top.end <= limit) {
      emit(top.end, top.name);
      open.pop();
      top = open.at(-1);
    }
    if (top) emit(limit, top.name);
    position = Math.max(position, limit);
  }

  for (const capture of captures) {
    if (isCut) break;
    advance(capture.start);
    open.push(capture);
  }
  advance(Number.POSITIVE_INFINITY);
  return { tokens, isCut };
}
