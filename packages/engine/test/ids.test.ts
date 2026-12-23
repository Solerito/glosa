import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { moduleId, symbolId } from "../src";

/** La numeración que describe la especificación: por archivo y `qualifiedName`, en orden. */
function idsInFile(path: string, names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return symbolId(path, name, n);
  });
}

// Alfabeto corto y con los caracteres que se escapan y sus códigos: así chocan si pueden.
const text = fc.string({
  unit: fc.constantFrom("a", "%", "#", "~", "0", "1", "2", "3", "5", "7", "E", ".", "/"),
  maxLength: 6,
});
const name = fc.oneof(text, fc.constantFrom("__proto__", "constructor", "toString"), fc.string());
const key = fc.tuple(name, name, fc.nat(3));

describe("identificadores", () => {
  it("tienen la forma del contrato", () => {
    expect(moduleId("src/cart.ts")).toBe("m:src/cart.ts");
    expect(symbolId("src/cart.ts", "Cart.addItem", 0)).toBe("s:src/cart.ts#Cart.addItem~0");
  });

  it("escapan %, # y ~ en la ruta y en el nombre", () => {
    expect(moduleId("a#b~c%.ts")).toBe("m:a%23b%7Ec%25.ts");
    expect(symbolId("x#y/a~1.ts", "a~1#%23", 2)).toBe("s:x%23y/a%7E1.ts#a%7E1%23%2523~2");
  });

  it("no confunden un nombre que imita la numeración o el separador", () => {
    expect(new Set([symbolId("f", "a~1", 0), symbolId("f", "a", 1)]).size).toBe(2);
    expect(new Set([symbolId("f", "x#y", 0), symbolId("f#x", "y", 0)]).size).toBe(2);
    expect(new Set([symbolId("f", "#", 0), symbolId("f", "%23", 0)]).size).toBe(2);
  });

  it("dan tres identificadores distintos a tres sobrecargas", () => {
    expect(idsInFile("f.ts", ["add", "add", "add"])).toEqual([
      "s:f.ts#add~0",
      "s:f.ts#add~1",
      "s:f.ts#add~2",
    ]);
  });

  it("R4: el mismo archivo con el mismo contenido da siempre los mismos", async () => {
    await fc.assert(
      fc.property(name, fc.array(name), (path, names) => {
        const first = idsInFile(path, names);
        expect(idsInFile(path, [...names])).toEqual(first);
        expect(moduleId(path)).toBe(moduleId(path));
      }),
    );
  });

  it("R5: dos símbolos distintos nunca comparten identificador", async () => {
    await fc.assert(
      fc.property(key, key, (a, b) => {
        fc.pre(a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]);
        expect(symbolId(...a)).not.toBe(symbolId(...b));
      }),
      { numRuns: 2000 },
    );
  });

  it("R5: dos archivos distintos nunca comparten identificador de módulo", async () => {
    await fc.assert(
      fc.property(name, name, (a, b) => {
        fc.pre(a !== b);
        expect(moduleId(a)).not.toBe(moduleId(b));
      }),
    );
  });

  it("R6: añadir, quitar o mover un símbolo no cambia los de otro nombre", async () => {
    const repeated = fc.constantFrom<string>("a", "b", "c", "a~1", "x#y");
    const symbols = fc.array(repeated, { maxLength: 8 });
    const change = fc.record({
      kind: fc.constantFrom("add", "remove", "move"),
      at: fc.nat(8),
      to: fc.nat(8),
      name: repeated,
    });

    await fc.assert(
      fc.property(symbols, change, (names, { kind, at, to, name: added }) => {
        const after = [...names];
        let touched: string = added;
        if (kind === "add") after.splice(at, 0, added);
        else {
          const [removed] = after.splice(at, 1);
          fc.pre(removed !== undefined);
          touched = removed;
          if (kind === "move") after.splice(to, 0, touched);
        }
        const others = (list: string[]) =>
          idsInFile("f.ts", list).filter((_, i) => list[i] !== touched);
        expect(others(after)).toEqual(others(names));
      }),
    );
  });
});
