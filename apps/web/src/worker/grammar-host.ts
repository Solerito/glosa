import type { GrammarHost, HighlightHost } from "@glosa/engine";

/** Los `.wasm` y sus consultas salen de `public/grammars`, del mismo origen. */
export function createFetchGrammarHost(origin: string): GrammarHost & HighlightHost {
  async function get(file: string): Promise<Response> {
    const url = new URL(`/grammars/${file}`, origin);
    // Con red, lo de siempre. Si falla, vale la copia del navegador aunque no se pueda revalidar.
    const response = await fetch(url).catch(() => fetch(url, { cache: "force-cache" }));
    if (!response.ok) throw new Error(`respuesta ${response.status}`);
    return response;
  }
  async function load(name: string): Promise<Uint8Array> {
    const response = await get(`${encodeURIComponent(name)}.wasm`);
    return new Uint8Array(await response.arrayBuffer());
  }
  return {
    loadRuntime: () => load("runtime"),
    loadGrammar: load,
    loadHighlights: async (id) => (await get(`${encodeURIComponent(id)}.scm`)).text(),
  };
}
