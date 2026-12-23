// Los lenguajes que se analizan. Añadir uno es añadir una línea aquí.

import type { LanguageAdapter } from "./types";
import { javascript, typescript } from "./typescript/adapters";

/** La 1.4 añade `resolveImport` y la 4.4, `renderDoc`: hasta entonces no se fingen. */
export type SymbolAdapter = Omit<LanguageAdapter, "resolveImport" | "renderDoc">;

export const languageAdapters: readonly SymbolAdapter[] = [typescript, javascript];
