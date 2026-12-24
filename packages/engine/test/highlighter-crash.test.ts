// Fallos simulados del wasm en el resaltado. `vi.resetModules` da a cada prueba un runtime nuevo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { highlightHost, highlightRequest } from "./highlight-host";

const { WebAssembly: wasm } = globalThis as unknown as {
  WebAssembly: { RuntimeError: new (message: string) => Error };
};

let engine: typeof import("../src");
let Query: typeof import("web-tree-sitter").Query;
let Tree: typeof import("web-tree-sitter").Tree;

beforeEach(async () => {
  vi.resetModules();
  engine = await import("../src");
  ({ Query, Tree } = await import("web-tree-sitter"));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const request = highlightRequest("typescript", "let a = 1;");

describe("el runtime muere en la consulta", () => {
  // Un `RangeError` es la pila del motor de JavaScript agotada a mitad del wasm: también corrompe.
  it.each([
    ["un aborto del wasm", () => new wasm.RuntimeError("aborted")],
    ["la pila agotada", () => new RangeError("Maximum call stack size exceeded")],
  ])("con %s devuelve `crashed` y no libera nada", async (_, makeError) => {
    const highlighter = engine.createHighlighter(highlightHost);
    await highlighter.highlight(request);
    const deleteTree = vi.spyOn(Tree.prototype, "delete");
    const cause = makeError();
    vi.spyOn(Query.prototype, "matches").mockImplementation(() => {
      throw cause;
    });

    expect(await highlighter.highlight(request)).toEqual({ status: "crashed", cause });
    expect(deleteTree).not.toHaveBeenCalled();
    await expect(highlighter.highlight(request)).rejects.toThrow(engine.RuntimeCrashedError);
    await expect(engine.createCodeParser(highlightHost).parse(request, () => true)).rejects.toThrow(
      engine.RuntimeCrashedError,
    );
  });
});
