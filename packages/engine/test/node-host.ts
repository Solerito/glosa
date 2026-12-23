// El `GrammarHost` de las pruebas: lee los `.wasm` de `node_modules`. `src` no toca el disco.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { GrammarHost, GrammarId } from "../src";

const require = createRequire(import.meta.url);

const GRAMMAR_FILES: Record<string, [string, string]> = {
  typescript: ["tree-sitter-typescript", "tree-sitter-typescript.wasm"],
  tsx: ["tree-sitter-typescript", "tree-sitter-tsx.wasm"],
  javascript: ["tree-sitter-javascript", "tree-sitter-javascript.wasm"],
  python: ["tree-sitter-python", "tree-sitter-python.wasm"],
  csharp: ["tree-sitter-c-sharp", "tree-sitter-c_sharp.wasm"],
};

export function grammarBytes(id: GrammarId): Uint8Array {
  const entry = GRAMMAR_FILES[id];
  if (!entry) throw new Error(`gramática desconocida: ${id}`);
  const [name, file] = entry;
  return readFileSync(path.join(path.dirname(require.resolve(`${name}/package.json`)), file));
}

export function runtimeBytes(): Uint8Array {
  return readFileSync(require.resolve("web-tree-sitter/web-tree-sitter.wasm"));
}

export const nodeHost: GrammarHost = {
  loadGrammar: async (id) => grammarBytes(id),
  loadRuntime: async () => runtimeBytes(),
};

export const FIXTURES: readonly [GrammarId, string][] = [
  ["typescript", "ts-basic/cart.ts"],
  ["tsx", "ts-basic/CartView.tsx"],
  ["javascript", "js-basic/slug.js"],
  ["python", "py-basic/inventory.py"],
  ["csharp", "cs-basic/Library.cs"],
];

export function readFixture(file: string): string {
  return readFileSync(new URL(`../../../fixtures/projects/${file}`, import.meta.url), "utf8");
}
