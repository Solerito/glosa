// R5: la numeración común de las sobrecargas.
import { describe, expect, it } from "vitest";
import { createSymbolIds, symbolId } from "../src";

describe("createSymbolIds", () => {
  it("numera por nombre cualificado, en orden de aparición", () => {
    const next = createSymbolIds("src/a.ts");
    expect([next("f"), next("g"), next("f"), next("C.f"), next("f")]).toEqual([
      "s:src/a.ts#f~0",
      "s:src/a.ts#g~0",
      "s:src/a.ts#f~1",
      "s:src/a.ts#C.f~0",
      "s:src/a.ts#f~2",
    ]);
  });

  it("escapa como `symbolId`", () => {
    expect(createSymbolIds("a#b.ts")("#x")).toBe(symbolId("a#b.ts", "#x", 0));
  });

  it("empieza de cero en cada archivo", () => {
    createSymbolIds("a.ts")("f");
    expect(createSymbolIds("a.ts")("f")).toBe("s:a.ts#f~0");
  });

  it("trata `__proto__` y `constructor` como un nombre más", () => {
    const next = createSymbolIds("a.ts");
    expect([next("__proto__"), next("constructor"), next("__proto__")]).toEqual([
      "s:a.ts#__proto__~0",
      "s:a.ts#constructor~0",
      "s:a.ts#__proto__~1",
    ]);
  });
});
