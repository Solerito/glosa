// Fallos simulados. `vi.resetModules` da a cada prueba un motor y un runtime nuevos.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nodeHost } from "./node-host";

const request = {
  source: "let a = 1;",
  grammar: "typescript",
  timeLimitMs: 2000,
  signal: { aborted: false },
  now: () => 0,
};

const { WebAssembly: wasm } = globalThis as unknown as {
  WebAssembly: { RuntimeError: new (message: string) => Error };
};

let engine: typeof import("../src");
let Parser: typeof import("web-tree-sitter").Parser;
let Tree: typeof import("web-tree-sitter").Tree;

beforeEach(async () => {
  vi.resetModules();
  engine = await import("../src");
  ({ Parser, Tree } = await import("web-tree-sitter"));
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function setup() {
  const parser = engine.createCodeParser(nodeHost);
  await parser.parse(request, () => true);
  return {
    parser,
    deleteTree: vi.spyOn(Tree.prototype, "delete"),
    deleteParser: vi.spyOn(Parser.prototype, "delete"),
  };
}

describe("errores que no matan el runtime", () => {
  it("un error normal de `use` se propaga tal cual y todo sigue funcionando", async () => {
    const { parser, deleteTree } = await setup();
    const error = new RangeError("fallo del adaptador");
    const failing = parser.parse(request, () => {
      throw error;
    });
    await expect(failing).rejects.toBe(error);
    expect(deleteTree).toHaveBeenCalledTimes(1);
    await expect(parser.parse(request, () => true)).resolves.toEqual({
      status: "parsed",
      value: true,
    });
  });

  it("si `signal.aborted` lanza a mitad, sale su error y el runtime sigue sano", async () => {
    const { parser } = await setup();
    const source = "export const a = 1;\n".repeat(5000);
    for (let i = 0; i < 100; i++) {
      let reads = 0;
      const signal = {
        get aborted(): boolean {
          // Las dos primeras lecturas son de antes de analizar.
          if (reads++ > 1) throw new Error("señal");
          return false;
        },
      };
      await expect(parser.parse({ ...request, source, signal }, () => true)).rejects.toThrow(
        "señal",
      );
    }
    await expect(parser.parse(request, () => true)).resolves.toMatchObject({ status: "parsed" });
  });
});

describe("errores que matan el runtime", () => {
  async function expectDead(parser: import("../src").CodeParser) {
    await expect(parser.parse(request, () => true)).rejects.toThrow(engine.RuntimeCrashedError);
  }

  it("un `RuntimeError` en `use` da `crashed` y no libera nada", async () => {
    const { parser, deleteTree, deleteParser } = await setup();
    const result = parser.parse(request, () => {
      throw new wasm.RuntimeError("memory access out of bounds");
    });
    await expect(result).resolves.toMatchObject({
      status: "crashed",
      cause: { message: "memory access out of bounds" },
    });
    expect(deleteTree).not.toHaveBeenCalled();
    expect(deleteParser).not.toHaveBeenCalled();
    await expectDead(parser);
  });

  it.each(["deleteTree", "deleteParser"] as const)("si falla %s, da `crashed`", async (which) => {
    const spies = await setup();
    const { parser } = spies;
    const cause = new Error("delete");
    spies[which].mockImplementation(() => {
      throw cause;
    });
    await expect(parser.parse(request, () => true)).resolves.toEqual({ status: "crashed", cause });
    await expectDead(parser);
  });

  it("un `delete` que falla no tapa el error de `use`", async () => {
    const { parser, deleteTree } = await setup();
    deleteTree.mockImplementation(() => {
      throw new Error("delete");
    });
    const failing = parser.parse(request, () => {
      throw new Error("fallo del adaptador");
    });
    await expect(failing).rejects.toThrow("fallo del adaptador");
    await expectDead(parser);
  });
});
