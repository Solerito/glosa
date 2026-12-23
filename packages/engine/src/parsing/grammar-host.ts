/** Texto y no una unión cerrada: añadir un lenguaje no toca el motor. */
export type GrammarId = string;

/** De dónde salen los `.wasm`. El motor no lee disco ni red: se los dan como bytes. */
export interface GrammarHost {
  loadGrammar(id: GrammarId): Promise<Uint8Array>;
  loadRuntime(): Promise<Uint8Array>;
}
