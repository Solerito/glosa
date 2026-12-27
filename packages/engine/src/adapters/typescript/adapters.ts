// TypeScript y JavaScript comparten el código y solo cambian estas reglas.
import type { SymbolAdapter } from "../registry";
import { extractFile } from "./extract";
import { prepare } from "./prepare";
import { extendedNames } from "./resolution/extended-names";
import { resolveImport } from "./resolution/resolve-import";

export const typescript: SymbolAdapter = {
  id: "typescript",
  label: "TypeScript",
  extensions: ["ts", "tsx", "mts", "cts"],
  grammarFor: (path) => (path.toLowerCase().endsWith(".tsx") ? "tsx" : "typescript"),
  prepare,
  extendedNames,
  extract: (input) => extractFile(input, { id: "typescript", commonjs: false, jsDocTypes: false }),
  resolveImport,
};

export const javascript: SymbolAdapter = {
  id: "javascript",
  label: "JavaScript",
  extensions: ["js", "jsx", "mjs", "cjs"],
  grammarFor: () => "javascript",
  prepare,
  extract: (input) => extractFile(input, { id: "javascript", commonjs: true, jsDocTypes: true }),
  resolveImport,
};
