// Python: símbolos (3.1). Los imports, las llamadas y los endpoints llegan en la 3.2.
import type { SymbolAdapter } from "../registry";
import { extractFile } from "./extract";

export const python: SymbolAdapter = {
  id: "python",
  label: "Python",
  extensions: ["py", "pyi"],
  grammarFor: () => "python",
  extract: extractFile,
  resolveImport: () => ({ kind: "unresolved" }),
};
