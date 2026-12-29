// Los lenguajes que se analizan. Añadir uno es añadir una línea aquí.

import { csharp } from "./csharp/adapter";
import { python } from "./python/adapter";
import type {
  ExtendedSecrets,
  HasHeirs,
  HasParts,
  HasUnits,
  LanguageAdapter,
  PreparesSource,
} from "./types";
import { javascript, typescript } from "./typescript/adapters";

/** La 4.4 añade `renderDoc`: hasta entonces no se finge. */
export type SymbolAdapter = Omit<LanguageAdapter, "renderDoc"> &
  PreparesSource &
  ExtendedSecrets &
  HasUnits &
  HasParts &
  HasHeirs;

export const languageAdapters: readonly SymbolAdapter[] = [typescript, javascript, python, csharp];
