// R2 de la 2.7: el texto que cabe en una caja.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fitLabel } from "../src";

const graphemes = (text: string) =>
  [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment);

const family = "👨‍👩‍👧‍👦";

describe("R2: fitLabel", () => {
  it("deja igual lo que cabe", () => {
    expect(fitLabel("InvoiceService.total")).toBe("InvoiceService.total");
    expect(fitLabel("")).toBe("");
  });

  it("corta por en medio, para que se vean el principio y el final", () => {
    const cut = fitLabel(`packages/engine/src/${"carpeta/".repeat(20)}build.ts`);
    expect(cut.startsWith("packages/engine/")).toBe(true);
    expect(cut.endsWith("/build.ts")).toBe(true);
    expect(cut).toContain("…");
    expect([...cut]).toHaveLength(48);
  });

  it("no parte un carácter, aunque lleve varios puntos de código", () => {
    const cut = fitLabel(family.repeat(100));
    expect(cut).toContain("…");
    for (const one of graphemes(cut)) expect([family, "…"]).toContain(one);
  });

  it("los anchos cuentan el doble", () => {
    expect([...fitLabel("漢".repeat(100))].length).toBeLessThanOrEqual(24);
    expect([...fitLabel("ا".repeat(100))].length).toBeLessThanOrEqual(24);
  });

  it("lo deja en una línea, sin caracteres de control ni los que XML prohíbe", () => {
    expect(fitLabel("a\r\nb\tc\u2028d\u0000e\u001bf\uD800g\uFFFEh\uFFFFi")).toBe("a b c defghi");
  });

  it("siempre es un texto bien formado, y volver a cortarlo no lo cambia", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 300 }), (text) => {
        const fitted = fitLabel(text);
        expect(fitted.isWellFormed()).toBe(true);
        expect([...fitted].length).toBeLessThanOrEqual(48);
        expect(fitLabel(fitted)).toBe(fitted);
      }),
      { numRuns: 500 },
    );
  });

  it("una etiqueta de megas no cuesta segundos", () => {
    const start = performance.now();
    const fitted = fitLabel(`inicio${"x".repeat(2_000_000)}${"\u0301".repeat(200_000)}fin`);
    expect(fitted.startsWith("inicio")).toBe(true);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
