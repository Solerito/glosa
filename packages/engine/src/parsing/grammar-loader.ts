import { Language } from "web-tree-sitter";
import type { GrammarId } from "../model/project";
import type { GrammarHost } from "./grammar-host";
import { assertRuntimeAlive, initRuntime, isWasmRuntimeError, markRuntimeCrashed } from "./runtime";

export class GrammarLoadError extends Error {
  readonly grammarId: GrammarId;

  constructor(grammarId: GrammarId, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`No se ha podido cargar la gramática "${grammarId}": ${detail}`, { cause });
    this.name = "GrammarLoadError";
    this.grammarId = grammarId;
  }
}

type GrammarLoader = (id: GrammarId) => Promise<Language>;

const loaders = new WeakMap<GrammarHost, GrammarLoader>();

/** Un cargador por host: el parser y el resaltador de un mismo host no cargan nada dos veces. */
export function grammarLoaderFor(host: GrammarHost): GrammarLoader {
  let loader = loaders.get(host);
  if (!loader) {
    loader = createGrammarLoader(host);
    loaders.set(host, loader);
  }
  return loader;
}

/**
 * Carga cada gramática solo cuando se pide y una sola vez. Si falla el arranque o el host, se puede
 * reintentar. Si tree-sitter rechaza los bytes, el fallo se guarda: cada intento pierde memoria.
 */
function createGrammarLoader(host: GrammarHost): GrammarLoader {
  const languages = new Map<GrammarId, Promise<Language>>();

  async function fetchBytes(id: GrammarId): Promise<Uint8Array> {
    await initRuntime(host);
    try {
      return await host.loadGrammar(id);
    } catch (error) {
      throw new GrammarLoadError(id, error);
    }
  }

  async function load(id: GrammarId): Promise<Language> {
    const bytes = await fetchBytes(id).catch((error: unknown) => {
      languages.delete(id);
      throw error;
    });
    assertRuntimeAlive();
    try {
      return await Language.load(bytes);
    } catch (error) {
      // Un aborto del wasm, por ejemplo sin memoria: ya no es cosa de esta gramática.
      if (isWasmRuntimeError(error)) markRuntimeCrashed(error);
      throw new GrammarLoadError(id, error);
    }
  }

  return (id) => {
    let language = languages.get(id);
    if (!language) {
      language = load(id);
      languages.set(id, language);
    }
    return language;
  };
}
