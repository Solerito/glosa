import { type Language, Parser, type Tree } from "web-tree-sitter";
import type { GrammarId } from "../model/project";
import type { GrammarHost } from "./grammar-host";
import { grammarLoaderFor } from "./grammar-loader";
import {
  abandon,
  assertRuntimeAlive,
  isWasmRuntimeError,
  markRuntimeCrashed,
  runtimeCrash,
} from "./runtime";

export type SyntaxTree = Tree;

/** Un `AbortSignal` sirve tal cual. */
export interface CancelSignal {
  readonly aborted: boolean;
}

export interface ParseRequest {
  source: string;
  grammar: GrammarId;
  /**
   * Tiempo máximo del análisis, sin contar la carga de la gramática. El corte depende de los
   * avisos de tree-sitter: la garantía final es vigilar desde fuera y terminar el worker.
   */
  timeLimitMs: number;
  signal: CancelSignal;
  /** Reloj en milisegundos. El motor no lee la hora. */
  now: () => number;
}

/**
 * `crashed`: este archivo ha roto el runtime. Quien lo recibe tiene que terminar el worker, crear
 * otro y seguir con el resto sin reintentar este archivo. `cause` es lo que lanzó el wasm.
 */
export type ParseResult<T> =
  | { status: "parsed"; value: T }
  | { status: "timeout" }
  | { status: "cancelled" }
  | { status: "crashed"; cause: unknown };

export interface CodeParser {
  /**
   * Analiza `source` y entrega el árbol a `use`. El árbol se libera al volver `use`, aunque
   * lance: no se puede guardar ni usar después, y por eso `use` es síncrono. El código con
   * errores de sintaxis no lanza. Rechaza con `RuntimeLoadError` si no arranca el runtime, con
   * `GrammarLoadError` si no carga la gramática y con `RuntimeCrashedError` si ya había muerto.
   */
  parse<T>(
    request: ParseRequest,
    use: (tree: SyntaxTree) => T extends PromiseLike<unknown> ? never : T,
  ): Promise<ParseResult<T>>;
}

/** Las gramáticas son del host: se crea un host por worker. */
export function createCodeParser(host: GrammarHost): CodeParser {
  const loadGrammar = grammarLoaderFor(host);

  return {
    parse: (request, use) => parseWith(loadGrammar, request, (tree) => use(tree)),
  };
}

/** `parse` por dentro: `use` recibe además la hora a la que empezó a contar `timeLimitMs`. */
export async function parseWith<T>(
  loadGrammar: (id: GrammarId) => Promise<Language>,
  request: ParseRequest,
  use: (tree: SyntaxTree, startedAt: number) => T,
): Promise<ParseResult<T>> {
  const { grammar, signal } = request;
  assertRuntimeAlive();
  if (signal.aborted) return { status: "cancelled" };
  // `finally`: si el runtime muere mientras se espera, eso manda sobre el resultado de la carga.
  const language = await loadGrammar(grammar).finally(assertRuntimeAlive);
  // Otra vez, justo antes de tocar el wasm: otro análisis puede haberse colado tras el `finally`.
  assertRuntimeAlive();
  if (signal.aborted) return { status: "cancelled" };
  return analyze(language, request, use);
}

/** Todo lo que toca el wasm, sin ningún `await`: nada puede colarse en medio. */
function analyze<T>(
  language: Language,
  { source, timeLimitMs, signal, now }: ParseRequest,
  use: (tree: SyntaxTree, startedAt: number) => T,
): ParseResult<T> {
  // Un parser por análisis: tras un corte no queda estado que retomar.
  let parser: Parser | undefined;
  let tree: Tree | null = null;
  let result: ParseResult<T> = { status: "timeout" };
  let failure: { error: unknown } | undefined;

  try {
    parser = new Parser();
    parser.setLanguage(language);
    const start = now();
    let cut: "timeout" | "cancelled" | undefined;
    // Una excepción que cruce el wasm lo corrompe: se guarda, se corta y se relanza fuera.
    let thrown: { error: unknown } | undefined;
    const progressCallback = () => {
      try {
        if (signal.aborted) cut = "cancelled";
        // Negado para que un límite `NaN` corte en vez de no cortar nunca.
        else if (!(now() - start < timeLimitMs)) cut = "timeout";
      } catch (error) {
        thrown = { error };
      }
      return thrown !== undefined || cut !== undefined;
    };

    try {
      tree = parser.parse(source, null, { progressCallback });
    } catch (error) {
      // Lo del aviso ya está atrapado: lo que salga de aquí es del propio runtime.
      markRuntimeCrashed(error);
    }

    if (!runtimeCrash()) {
      if (thrown) throw thrown.error;
      // Con gramática puesta, `parse` solo devuelve `null` si se ha cortado.
      result = tree ? { status: "parsed", value: use(tree, start) } : { status: cut ?? "timeout" };
    }
  } catch (error) {
    if (isWasmRuntimeError(error)) markRuntimeCrashed(error);
    else failure = { error };
  }

  if (!runtimeCrash()) {
    try {
      tree?.delete();
      parser?.delete();
    } catch (error) {
      markRuntimeCrashed(error);
    }
  }
  const crash = runtimeCrash();
  // Sobre un runtime muerto no se libera nada.
  if (crash) abandon(parser, tree);
  if (failure) throw failure.error;
  return crash ? { status: "crashed", cause: crash.cause } : result;
}
