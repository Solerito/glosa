// C#: símbolos y comentarios XML (3.3). Las relaciones y los endpoints llegan con la 3.4.
import type { SymbolAdapter } from "../registry";
import { extractFile } from "./extract";
import { prepare } from "./prepare";

export const csharp: SymbolAdapter = {
  id: "csharp",
  label: "C#",
  extensions: ["cs"],
  extendedSecrets: true,
  grammarFor: () => "csharp",
  prepare,
  extract: extractFile,
  resolveImport: () => ({ kind: "unresolved" }),
};
