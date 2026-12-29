// C#: símbolos y comentarios XML (3.3), relaciones y endpoints (3.4).
import type { SymbolAdapter } from "../registry";
import type { ExtractedSymbol } from "../types";
import { extractFile, republish } from "./extract";
import { prepare } from "./prepare";
import { resolveImport, unitOf } from "./projects";

// Palabras que pueden ir delante del tipo de un método.
const MODIFIERS = new Set(
  (
    "private protected internal public static virtual override abstract sealed async extern unsafe " +
    "new partial readonly file required"
  ).split(" "),
);

/** `private protected`, en el orden que sea: sus modificadores abren la firma. */
function isSeenByHeirs({ signature }: ExtractedSymbol): boolean {
  let isProtected = false;
  for (const word of signature.split(" ")) {
    if (!MODIFIERS.has(word)) break;
    isProtected ||= word === "protected";
  }
  return isProtected;
}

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
  republish,
  isSeenByHeirs,
};
