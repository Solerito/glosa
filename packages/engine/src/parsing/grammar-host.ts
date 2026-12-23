import type { GrammarId } from "../model/project";

/** De dónde salen los `.wasm`. El motor no lee disco ni red: se los dan como bytes. */
export interface GrammarHost {
  loadGrammar(id: GrammarId): Promise<Uint8Array>;
  loadRuntime(): Promise<Uint8Array>;
}

/** Las consultas de resaltado. Aparte de `GrammarHost`: la web de ahora no las da. */
export interface HighlightHost {
  loadHighlights(id: GrammarId): Promise<string>;
}
