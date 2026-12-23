import type { GrammarHost } from "@glosa/engine";

/** Los `.wasm` salen de `public/grammars`, del mismo origen. */
export function createFetchGrammarHost(origin: string): GrammarHost {
  async function load(name: string): Promise<Uint8Array> {
    const response = await fetch(new URL(`/grammars/${encodeURIComponent(name)}.wasm`, origin));
    if (!response.ok) throw new Error(`respuesta ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }
  return { loadRuntime: () => load("runtime"), loadGrammar: load };
}
