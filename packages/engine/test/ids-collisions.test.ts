// R5: si de un identificador se puede volver a la terna, no hay dos ternas que lo compartan.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { moduleId, symbolId } from "../src";

const decode = (text: string) =>
  text.replace(/%(25|23|7E)/g, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));

const ALPHABET = ["%", "#", "~", ":", "2", "3", "5", "7", "E", "m", "s"];
const part = fc.oneof(
  fc.string({ unit: fc.constantFrom(...ALPHABET), maxLength: 12 }),
  fc.string({ unit: "binary" }),
);

/** Todos los textos de hasta tres caracteres de los que intervienen en el escape. */
function shortTexts(): string[] {
  const chars = ["%", "#", "~", "2", "3", "5", "7", "E"];
  const two = ["", ...chars].flatMap((a) => chars.map((b) => a + b));
  return [...new Set(["", ...two, ...two.flatMap((a) => chars.map((b) => a + b))])];
}

describe("R5: no hay choques", () => {
  it("de un identificador de símbolo se vuelve a la ruta, el nombre y el número", async () => {
    await fc.assert(
      fc.property(part, part, fc.nat(), (path, name, n) => {
        const match = /^s:([^#~]*)#([^#~]*)~(\d+)$/.exec(symbolId(path, name, n));
        expect(match && [decode(match[1] ?? ""), decode(match[2] ?? ""), Number(match[3])]).toEqual(
          [path, name, n],
        );
      }),
      { numRuns: 2000 },
    );
  });

  it("de un identificador de módulo se vuelve a la ruta y no parece un símbolo", async () => {
    await fc.assert(
      fc.property(part, (path) => {
        const id = moduleId(path);
        expect(id).toMatch(/^m:[^#~]*$/);
        expect(decode(id.slice(2))).toBe(path);
      }),
      { numRuns: 2000 },
    );
  });

  it("no chocan las ternas cortas del alfabeto del escape, con números de varias cifras", () => {
    const texts = shortTexts();
    const numbers = [0, 2, 3, 23, 25];
    const ids = new Set<string>();
    let total = 0;
    for (const path of texts.slice(0, 80)) {
      for (const name of texts) {
        for (const n of numbers) {
          ids.add(symbolId(path, name, n));
          total += 1;
        }
      }
    }
    expect(total).toBeGreaterThan(200_000);
    expect(ids.size).toBe(total);
  });
});
