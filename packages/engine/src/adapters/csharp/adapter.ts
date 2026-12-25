// C#: símbolos y comentarios XML (3.3), relaciones y endpoints (3.4).
import type { SymbolAdapter } from "../registry";
import { extractFile } from "./extract";
import { prepare } from "./prepare";
import { resolveImport, unitOf } from "./projects";

export const csharp: SymbolAdapter = {
  id: "csharp",
  label: "C#",
  extensions: ["cs"],
  extendedSecrets: true,
  grammarFor: () => "csharp",
  prepare,
  extract: extractFile,
  resolveImport,
  unitOf,
};
