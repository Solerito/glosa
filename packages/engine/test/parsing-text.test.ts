import { describe, expect, it, vi } from "vitest";
import { createCodeParser, GrammarLoadError, type ParseRequest, type SyntaxTree } from "../src";
import { nodeHost, runtimeBytes } from "./node-host";

const parser = createCodeParser(nodeHost);

function request(grammar: string, source: string): ParseRequest {
  return { source, grammar, timeLimitMs: 2000, signal: { aborted: false }, now: () => 0 };
}

/** Cada nodo tiene que recortar del texto de origen exactamente lo que dice contener. */
function mismatches(tree: SyntaxTree, source: string): string[] {
  const nodes = [tree.rootNode];
  const wrong: string[] = [];
  for (let node = nodes.pop(); node; node = nodes.pop()) {
    if (node.text !== source.slice(node.startIndex, node.endIndex)) wrong.push(node.type);
    nodes.push(...node.children);
  }
  return wrong;
}

// Caracteres de dos unidades UTF-16 delante de más código: un índice en bytes se desplazaría.
const UNICODE: readonly [string, string][] = [
  ["typescript", 'const ñ = "😀é";\nfunction f() {\n  return "👨‍👩‍👧";\n}\n'],
  ["tsx", 'const a = <p title="😀">👨‍👩‍👧 é</p>;\nconst b = 1;\n'],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: es código de ejemplo, no una plantilla.
  ["javascript", 'const ñ = "😀";\nconst b = `${ñ}é`;\n'],
  ["python", 'ñ = "😀é"\ndef f():\n    return f"{ñ}👨‍👩‍👧"\n'],
  ["csharp", 'class Ñ {\n    string s = "😀é";\n    int x = 1;\n}\n'],
];

describe("texto de entrada", () => {
  describe.each(UNICODE)("%s", (grammar, code) => {
    it.each([
      ["tal cual", code],
      ["con BOM", `\uFEFF${code}`],
      ["con CRLF", code.replaceAll("\n", "\r\n")],
    ])("da índices del string de JS %s", async (_case, source) => {
      const result = await parser.parse(request(grammar, source), (tree) => ({
        hasError: tree.rootNode.hasError,
        end: tree.rootNode.endIndex,
        wrong: mismatches(tree, source),
      }));
      expect(result).toEqual({
        status: "parsed",
        value: { hasError: false, end: source.length, wrong: [] },
      });
    });

    it.each([
      ["vacío", ""],
      ["solo BOM", "\uFEFF"],
      ["un NUL en medio", `${code}\0${code}`],
      ["sustitutos sueltos", `${code}"\uD800" \uDC00\uD83D`],
    ])("analiza entero y sin lanzar el caso: %s", async (_case, source) => {
      const result = await parser.parse(request(grammar, source), (tree) => tree.rootNode.endIndex);
      expect(result).toEqual({ status: "parsed", value: source.length });
    });
  });

  it("un wasm válido que no es gramática da GrammarLoadError y no estropea el runtime", async () => {
    // web-tree-sitter vuelca los símbolos del módulo en la consola antes de lanzar.
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const wrong = createCodeParser({
      loadRuntime: nodeHost.loadRuntime,
      loadGrammar: async () => runtimeBytes(),
    });
    await expect(wrong.parse(request("python", "a = 1"), () => true)).rejects.toThrow(
      GrammarLoadError,
    );
    log.mockRestore();
    await expect(
      parser.parse(request("python", "a = 1"), (tree) => tree.rootNode.hasError),
    ).resolves.toEqual({ status: "parsed", value: false });
  });
});
