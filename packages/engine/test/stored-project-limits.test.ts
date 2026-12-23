// R2, R7, R8 y R9 en los límites: lo que un dato hostil o raro puede traer.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readStoredProject, symbolId } from "../src";
import { CART, sampleProject, UTIL } from "./sample-project";

const INVALID = { ok: false, reason: "invalid" };

/** La muestra con un solo cambio. El cambio puede saltarse los tipos: es lo que se prueba. */
// biome-ignore lint/suspicious/noExplicitAny: los cambios rompen el tipo a propósito
function changed(change: (project: any) => void) {
  const project = sampleProject();
  change(project);
  return { project, result: readStoredProject(project) };
}

/** Con `JSON.parse`, `__proto__` es una clave propia, como al recuperar de disco. */
const withParams = (json: string) =>
  changed((p) => (p.model.diagnostics[0].params = JSON.parse(json)));

describe("claves especiales en Diagnostic.params", () => {
  it("R2: conserva constructor, toString, hasOwnProperty y prototype", () => {
    const { project, result } = withParams(
      '{"constructor":"a","toString":"b","hasOwnProperty":1,"prototype":2,"":3}',
    );
    expect(result).toStrictEqual({ ok: true, project });
  });

  it("R2: conserva la clave __proto__", () => {
    const { result } = withParams('{"__proto__":"v","limit":5}');
    if (!result.ok) throw new Error(result.reason);
    const params = result.project.model.diagnostics[0]?.params ?? {};
    expect(Object.keys(params)).toEqual(["__proto__", "limit"]);
  });

  it.each(["true", "null", '{"x":1}', "[1]"])(
    "R8: es invalid si __proto__ vale %s, que no es texto ni número",
    (value) => {
      expect(withParams(`{"__proto__":${value}}`).result).toStrictEqual(INVALID);
    },
  );
});

describe("R8: sobra algo en un par de sources", () => {
  // `structuredClone`, que es lo que usa IndexedDB, conserva las propiedades de más de una lista.
  it("es invalid con una propiedad suelta, como en las demás listas", () => {
    const { project } = changed((p) => (p.sources[0].extra = 1));
    expect(readStoredProject(structuredClone(project))).toStrictEqual(INVALID);
  });
});

describe("R8: objetos que no son JSON", () => {
  it.each<[string, unknown]>([
    ["Map", new Map([["limit", 5]])],
    ["Set", new Set([1])],
    ["Date", new Date(0)],
    ["RegExp", /a/],
    ["instancia de clase", new (class Params {})()],
    ["clave símbolo", { [Symbol("s")]: 1 }],
    ["bigint", { limit: 1n }],
    ["-Infinity", { limit: Number.NEGATIVE_INFINITY }],
  ])("es invalid con params como %s", (name, params) => {
    const { result } = changed((p) => (p.model.diagnostics[0].params = params));
    // Una clase vacía no lleva nada: se admite si la copia sale como un objeto normal.
    if (name === "instancia de clase" && result.ok) {
      expect(Object.getPrototypeOf(result.project.model.diagnostics[0]?.params)).toBe(
        Object.prototype,
      );
    } else expect(result).toStrictEqual(INVALID);
  });

  it.each(["__proto__", "constructor", "toString", "hasOwnProperty"])(
    "es invalid con %s como discriminante o valor de una lista cerrada",
    (word) => {
      for (const change of [
        // biome-ignore lint/suspicious/noExplicitAny: se rompe el tipo a propósito
        (p: any) => (p.model.files[0].status = { kind: word }),
        // biome-ignore lint/suspicious/noExplicitAny: se rompe el tipo a propósito
        (p: any) => (p.model.origin = { kind: word }),
        // biome-ignore lint/suspicious/noExplicitAny: se rompe el tipo a propósito
        (p: any) => (p.model.facts.name.status = word),
        // biome-ignore lint/suspicious/noExplicitAny: se rompe el tipo a propósito
        (p: any) => (p.model.diagnostics[0].severity = word),
      ]) {
        expect(changed(change).result).toStrictEqual(INVALID);
      }
    },
  );

  it("es invalid una lista con un hueco tapado por una propiedad de más", () => {
    const { result } = changed((p) => {
      const last = p.model.files.length - 1;
      delete p.model.files[last];
      p.model.files.extra = 1;
    });
    expect(result).toStrictEqual(INVALID);
  });
});

describe("R7 y R9: ciclos de padres", () => {
  it("encuentra un ciclo al final de una cola que no empieza en el primer símbolo", () => {
    const { result } = changed((p) => {
      const base = p.model.symbols[0];
      const id = (i: number) => symbolId(CART, "tail", i);
      // 0 -> 1 -> 2 -> 3 -> 4 -> 2
      const parents = [1, 2, 3, 4, 2];
      parents.forEach((parent, i) => {
        p.model.symbols.push({ ...base, id: id(i), parentId: id(parent) });
      });
    });
    expect(result).toStrictEqual(INVALID);
  });

  it("admite muchos hermanos y primos que comparten antepasados", () => {
    const { result } = changed((p) => {
      const base = p.model.symbols[0];
      const id = (i: number) => symbolId(CART, "tree", i);
      for (let i = 0; i < 1_000; i += 1) {
        const parentId = i === 999 ? null : id(Math.min(999, i + 1 + (i % 7)));
        p.model.symbols.push({ ...base, id: id(i), parentId });
      }
    });
    expect(result.ok).toBe(true);
  });
});

describe("R7: muchos errores a la vez", () => {
  it.each([
    ["símbolos que no son objetos", () => 1],
    ["símbolos vacíos", () => ({})],
    ["símbolos con claves de más", (i: number) => ({ [`k${i}`]: 1 })],
  ])("devuelve invalid sin lanzar con 30.000 %s", (_, make) => {
    const { result } = changed(
      (p) => (p.model.symbols = Array.from({ length: 30_000 }, (__, i) => make(i))),
    );
    expect(result).toStrictEqual(INVALID);
  });
});

describe("R7: ante cualquier valor", () => {
  const isReason = (value: unknown) => {
    const result = readStoredProject(value);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(["invalid", "version"]).toContain(result.reason);
  };

  it("no lanza", async () => {
    await fc.assert(
      fc.property(fc.anything({ withMap: true, withSet: true, withTypedArray: true }), isReason),
      { numRuns: 500 },
    );
    await fc.assert(
      fc.property(fc.anything(), fc.anything(), (model, sources) => isReason({ model, sources })),
      { numRuns: 500 },
    );
  });

  /** Todas las posiciones de la muestra. */
  function positions(value: unknown, path: string[] = []): string[][] {
    if (typeof value !== "object" || value === null) return [path];
    const children = Object.entries(value).flatMap(([key, child]) =>
      positions(child, [...path, key]),
    );
    return path.length ? [path, ...children] : children;
  }

  it("R2 y R8: si acepta un cambio, devuelve justo lo que recibió", async () => {
    const all = positions(sampleProject());
    const value = fc.oneof(
      fc.string(),
      fc.integer(),
      fc.constant(null),
      fc.boolean(),
      fc.jsonValue(),
    );
    await fc.assert(
      fc.property(fc.constantFrom(...all), value, (path, replacement) => {
        // `__proto__` en params tiene su propia prueba.
        fc.pre(!JSON.stringify(replacement).includes("__proto__"));
        const { project, result } = changed((p) => {
          const parent = path.slice(0, -1).reduce((node, key) => node[key], p);
          parent[path.at(-1) as string] = replacement;
        });
        if (result.ok) expect(result.project).toEqual(project);
      }),
      { numRuns: 500 },
    );
  });

  it("devuelve una copia: cambiar lo leído no cambia lo comprobado", () => {
    const project = sampleProject();
    const result = readStoredProject(project);
    const file = project.model.files[0];
    if (!result.ok || !file) throw new Error("muestra inválida");
    file.path = "../fuera";
    project.sources.length = 0;
    expect(result.project).toStrictEqual(sampleProject());
  });
});

describe("R8: rutas", () => {
  /** Cambia la ruta de `util` en todos los sitios a la vez: solo puede fallar la regla de rutas. */
  const renamed = (path: string) =>
    readStoredProject(
      JSON.parse(
        JSON.stringify(sampleProject()).replaceAll(`"${UTIL}"`, () => JSON.stringify(path)),
      ),
    );

  it.each(["//servidor/x", "file:///etc/passwd", "Z:", "a/../../b", "../", "a/\0", "a\\..\\b"])(
    "no admite %j",
    (path) => {
      expect(renamed(path)).toStrictEqual(INVALID);
    },
  );

  const plain = fc.constantFrom("a", "src", "ñ", "日本", "😀", "a b", "...", "..a", "a..", "%2e");
  const segments = fc.array(plain, { minLength: 1, maxLength: 5 });

  it("admite cualquier ruta relativa de tramos corrientes", async () => {
    await fc.assert(
      fc.property(segments, (parts) => {
        fc.pre(parts.join("/") !== CART);
        expect(renamed(parts.join("/")).ok).toBe(true);
      }),
    );
  });

  it("no admite un .., un tramo vacío, \\ ni NUL en ninguna posición", async () => {
    const bad = fc.constantFrom("..", "", "a\\b", "a\0b");
    await fc.assert(
      fc.property(segments, bad, fc.nat(5), (parts, segment, at) => {
        const all: string[] = [...parts];
        all.splice(at, 0, segment);
        const path = all.join("/");
        expect(renamed(path)).toStrictEqual(INVALID);
      }),
      { numRuns: 300 },
    );
  });
});
