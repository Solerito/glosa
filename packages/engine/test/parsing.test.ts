import { afterEach, describe, expect, it, vi } from "vitest";
import { Parser, Tree } from "web-tree-sitter";
import { createCodeParser, type ParseRequest, type SyntaxTree } from "../src";
import { FIXTURES, nodeHost, readFixture } from "./node-host";

const parser = createCodeParser(nodeHost);

function request(overrides: Partial<ParseRequest> = {}): ParseRequest {
  return {
    source: "const a = 1;",
    grammar: "typescript",
    timeLimitMs: 2000,
    signal: { aborted: false },
    now: () => 0,
    ...overrides,
  };
}

const LONG_SOURCE = "export function f(a: number) { return a + 1; }\n".repeat(20_000);
const hasError = (tree: SyntaxTree) => tree.rootNode.hasError;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("análisis", () => {
  it.each(FIXTURES)("analiza sin errores el ejemplo de %s", async (grammar, file) => {
    const source = readFixture(file);
    const result = await parser.parse(request({ grammar, source }), (tree) => ({
      hasError: tree.rootNode.hasError,
      end: tree.rootNode.endIndex,
    }));
    expect(result).toEqual({
      status: "parsed",
      value: { hasError: false, end: source.length },
    });
  });

  it.each<[string, string]>([
    ["typescript", "export class { ) => const ="],
    ["tsx", "const a = <div><span></div"],
    ["javascript", "function ( { if } else ]]]"],
    ["python", "def (:\n  class = )\n\t  return ("],
    ["csharp", "namespace ; class { void ( => }}}"],
  ])("da un árbol con errores y no lanza con código roto en %s", async (grammar, source) => {
    const result = await parser.parse(request({ grammar, source }), hasError);
    expect(result).toEqual({ status: "parsed", value: true });
  });
});

describe("cortes", () => {
  it("corta por tiempo según el reloj que se le da", async () => {
    let time = 0;
    const use = vi.fn(hasError);
    const result = await parser.parse(
      request({ source: LONG_SOURCE, timeLimitMs: 25, now: () => (time += 10) }),
      use,
    );
    expect(result).toEqual({ status: "timeout" });
    expect(use).not.toHaveBeenCalled();
    // Una lectura al empezar y tres avisos: 10, 20 y 30 ms transcurridos.
    expect(time).toBe(40);
  });

  it("corta por tiempo con un reloj real", async () => {
    const result = await parser.parse(
      request({ source: LONG_SOURCE, timeLimitMs: 1, now: () => performance.now() }),
      hasError,
    );
    expect(result).toEqual({ status: "timeout" });
  });

  it("corta si el límite no es un número", async () => {
    const result = await parser.parse(
      request({ source: LONG_SOURCE, timeLimitMs: Number.NaN }),
      hasError,
    );
    expect(result).toEqual({ status: "timeout" });
  });

  it("no analiza si ya está cancelado", async () => {
    const use = vi.fn(hasError);
    const result = await parser.parse(request({ signal: AbortSignal.abort() }), use);
    expect(result).toEqual({ status: "cancelled" });
    expect(use).not.toHaveBeenCalled();
  });

  it("cancela a mitad del análisis", async () => {
    const signal = { aborted: false };
    const now = () => {
      // La primera lectura es la de inicio; a partir de ahí ya está analizando.
      if (calls++ > 0) signal.aborted = true;
      return 0;
    };
    let calls = 0;
    const result = await parser.parse(request({ source: LONG_SOURCE, signal, now }), hasError);
    expect(result).toEqual({ status: "cancelled" });
  });

  it("tras un corte, el siguiente análisis empieza de cero", async () => {
    let time = 0;
    await parser.parse(
      request({ source: LONG_SOURCE, timeLimitMs: 1, now: () => (time += 10) }),
      hasError,
    );
    const result = await parser.parse(request({ source: "let b = 2;" }), (tree) => ({
      text: tree.rootNode.text,
      hasError: tree.rootNode.hasError,
    }));
    expect(result).toEqual({ status: "parsed", value: { text: "let b = 2;", hasError: false } });
  });
});

describe("memoria", () => {
  it("libera el árbol y el parser al terminar", async () => {
    const deleteTree = vi.spyOn(Tree.prototype, "delete");
    const deleteParser = vi.spyOn(Parser.prototype, "delete");
    await parser.parse(request(), () => {
      expect(deleteTree).not.toHaveBeenCalled();
    });
    expect(deleteTree).toHaveBeenCalledTimes(1);
    expect(deleteParser).toHaveBeenCalledTimes(1);
  });

  it("libera aunque quien usa el árbol lance", async () => {
    const deleteTree = vi.spyOn(Tree.prototype, "delete");
    const deleteParser = vi.spyOn(Parser.prototype, "delete");
    const failing = parser.parse(request(), () => {
      throw new Error("fallo del adaptador");
    });
    await expect(failing).rejects.toThrow("fallo del adaptador");
    expect(deleteTree).toHaveBeenCalledTimes(1);
    expect(deleteParser).toHaveBeenCalledTimes(1);
  });

  it("libera el parser tras un corte", async () => {
    const deleteParser = vi.spyOn(Parser.prototype, "delete");
    await parser.parse(request({ source: LONG_SOURCE, timeLimitMs: 0 }), hasError);
    expect(deleteParser).toHaveBeenCalledTimes(1);
  });
});
