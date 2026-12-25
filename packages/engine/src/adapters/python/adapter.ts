// Python: símbolos (3.1), relaciones y endpoints (3.2).
import type { SymbolAdapter } from "../registry";
import { extractFile } from "./extract";
import { resolveImport } from "./resolve-import";

export const python: SymbolAdapter = {
  id: "python",
  label: "Python",
  extensions: ["py", "pyi"],
  grammarFor: () => "python",
  extract: extractFile,
  resolveImport,
};
