// Los lenguajes que se analizan. Añadir uno es añadir una línea aquí.

import { python } from "./python/adapter";
import type { LanguageAdapter } from "./types";
import { javascript, typescript } from "./typescript/adapters";

/** La 4.4 añade `renderDoc`: hasta entonces no se finge. */
export type SymbolAdapter = Omit<LanguageAdapter, "renderDoc">;

export const languageAdapters: readonly SymbolAdapter[] = [typescript, javascript, python];
