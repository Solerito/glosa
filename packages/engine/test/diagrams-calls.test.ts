// R16 a R18 de la 2.5.
import { describe, expect, it } from "vitest";
import {
  calls,
  edgeLines,
  groupLines,
  m,
  nodeIds,
  project,
  relation,
  s,
  symbol,
} from "./diagram-helpers";

const A = "a.ts";
const f = (name: string) => s(A, name);
const call = (from: string, to: string | string[]) =>
  relation("calls", f(from), Array.isArray(to) ? to.map(f) : f(to));

/** z → a → b → c → d → e → f, y `main` en el módulo llama a `z`. */
const chain = () =>
  project({
    modules: [A],
    symbols: ["z", "a", "b", "c", "d", "e", "f"].map((name) => symbol(A, "function", name)),
    relations: [
      relation("calls", m(A), f("z")),
      call("z", "a"),
      call("a", "b"),
      call("b", "c"),
      call("c", "d"),
      call("d", "e"),
      call("e", "f"),
    ],
  });

const names = (graph: ReturnType<typeof calls>) => graph.nodes.map(({ label }) => label);

describe("llamadas", () => {
  it.each([
    [1, ["a", "b"]],
    [2, ["a", "b", "c"]],
    [3, ["a", "b", "c", "d"]],
    [4, ["a", "b", "c", "d", "e"]],
  ] as const)("con profundidad %i, hacia lo que llama", (depth, expected) => {
    const graph = calls(chain(), f("a"), { depth });

    expect(graph.kind).toBe("calls");
    expect(names(graph)).toEqual(expected);
    expect(graph.edges).toHaveLength(depth);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
  });

  it("hacia quien la llama, también el código suelto de un módulo", () => {
    const graph = calls(chain(), f("a"), { direction: "callers", depth: 4 });

    expect(nodeIds(graph)).toEqual([m(A), f("a"), f("z")]);
    expect(graph.nodes[0]).toMatchObject({ label: "a", ref: m(A) });
    expect(edgeLines(graph)).toEqual([
      `${m(A)} -> ${f("z")} calls`,
      `${f("z")} -> ${f("a")} calls`,
    ]);
  });

  it("las dos direcciones, sin mezclarlas", () => {
    const model = project({
      modules: [A],
      symbols: ["up", "x", "down", "sibling"].map((name) => symbol(A, "function", name)),
      relations: [call("up", "x"), call("x", "down"), call("up", "sibling")],
    });

    expect(names(calls(model, f("x"), { direction: "both", depth: 2 }))).toEqual([
      "down",
      "up",
      "x",
    ]);
  });

  it("instanciar también cuenta, y la caja es la clase", () => {
    const graph = calls(
      project({
        modules: [A],
        symbols: [symbol(A, "function", "make"), symbol(A, "class", "Cart")],
        relations: [relation("instantiates", f("make"), f("Cart"))],
      }),
      f("make"),
    );

    expect(nodeIds(graph)).toEqual([f("Cart"), f("make")]);
    expect(edgeLines(graph)).toEqual([`${f("make")} -> ${f("Cart")} instantiates`]);
  });

  it("las posibles se pueden quitar, y si no van marcadas", () => {
    const model = project({
      modules: [A],
      symbols: ["x", "one", "two", "sure"].map((name) => symbol(A, "function", name)),
      relations: [call("x", ["one", "two"]), call("x", "sure")],
    });

    expect(edgeLines(calls(model, f("x")))).toEqual([
      `${f("x")} -> ${f("one")} calls ambiguous`,
      `${f("x")} -> ${f("sure")} calls`,
      `${f("x")} -> ${f("two")} calls ambiguous`,
    ]);
    const graph = calls(model, f("x"), { possible: false });
    expect(names(graph)).toEqual(["sure", "x"]);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
  });

  it("R18: la que se llama a sí misma tiene su línea, sin marca de ciclo", () => {
    const graph = calls(
      project({
        modules: [A],
        symbols: [symbol(A, "function", "x")],
        relations: [call("x", "x")],
      }),
      f("x"),
    );

    expect(edgeLines(graph)).toEqual([`${f("x")} -> ${f("x")} calls`]);
  });

  it.each([
    ["no existe", s(A, "nada")],
    ["no se puede llamar", s(A, "Cart")],
    ["es un módulo", m(A)],
  ])("si el origen %s, vacío", (_, from) => {
    const model = project({
      modules: [A],
      symbols: [symbol(A, "class", "Cart"), symbol(A, "function", "x")],
      relations: [call("x", "Cart")],
    });

    expect(calls(model, from, { direction: "both" })).toEqual({
      kind: "calls",
      nodes: [],
      groups: [],
      edges: [],
      omitted: { nodes: 0, edges: 0 },
    });
  });

  it.each(["function", "method", "constructor"] as const)("se puede partir de un %s", (kind) => {
    const model = project({ modules: [A], symbols: [symbol(A, kind, "x")] });

    expect(nodeIds(calls(model, f("x")))).toEqual([f("x")]);
  });

  it("ni las pruebas, si no se piden, ni los paquetes de fuera", () => {
    const model = project({
      modules: [A, "a.test.ts"],
      symbols: [symbol(A, "function", "x"), symbol("a.test.ts", "function", "t")],
      relations: [
        relation("calls", s("a.test.ts", "t"), f("x")),
        {
          ...relation("calls", f("x"), []),
          targets: [{ kind: "external", name: "fetch", packageName: null }],
          confidence: "inferred",
        },
      ],
    });
    const both = { direction: "both" } as const;

    expect(nodeIds(calls(model, f("x"), both))).toEqual([f("x")]);
    expect(nodeIds(calls(model, f("x"), { ...both, tests: true }))).toEqual([
      s("a.test.ts", "t"),
      f("x"),
    ]);
    expect(calls(model, s("a.test.ts", "t")).nodes).toEqual([]);
  });

  it("R17: si no caben, las más cercanas, y el origen siempre", () => {
    const near = Array.from({ length: 100 }, (_, i) => `n${i}`);
    const far = Array.from({ length: 100 }, (_, i) => `f${i}`);
    const model = project({
      modules: ["src/a.ts"],
      symbols: ["zz", ...near, ...far].map((name) => symbol("src/a.ts", "function", name)),
      relations: [
        ...near.map((name) => relation("calls", s("src/a.ts", "zz"), s("src/a.ts", name))),
        ...far.map((name, i) => relation("calls", s("src/a.ts", `n${i}`), s("src/a.ts", name))),
      ],
    });

    const graph = calls(model, s("src/a.ts", "zz"), { depth: 2 });

    expect(graph.nodes).toHaveLength(150);
    const ids = new Set(nodeIds(graph));
    expect(ids.has(s("src/a.ts", "zz"))).toBe(true);
    for (const name of near) expect(ids.has(s("src/a.ts", name))).toBe(true);
    expect(graph.omitted).toEqual({ nodes: 51, edges: 51 });
    expect(groupLines(graph)).toEqual(["g:src"]);
  });

  it("el grupo del origen no se cierra ni pidiéndolo; los demás, sí", () => {
    const model = project({
      modules: ["x/y/a.ts", "z/b.ts"],
      symbols: [
        symbol("x/y/a.ts", "function", "one"),
        symbol("x/y/a.ts", "function", "two"),
        symbol("z/b.ts", "function", "three"),
      ],
      relations: [
        relation("calls", s("x/y/a.ts", "one"), s("x/y/a.ts", "two")),
        relation("calls", s("x/y/a.ts", "two"), s("z/b.ts", "three")),
      ],
    });
    const graph = calls(model, s("x/y/a.ts", "one"), {
      depth: 2,
      groups: new Map([
        ["g:x/y", "closed"],
        ["g:z", "closed"],
      ]),
    });

    expect(nodeIds(graph)).toEqual(["g:z", s("x/y/a.ts", "one"), s("x/y/a.ts", "two")]);
    expect(groupLines(graph)).toEqual(["g:x/y", "g:z cerrado"]);
    expect(graph.omitted).toEqual({ nodes: 1, edges: 1 });
  });

  it("R18b: las sobrecargas son una caja, con las llamadas de la implementación", () => {
    const overload = (n: number) => ({
      ...symbol(A, "method", "C.find", { order: n }),
      id: `s:a.ts#C.find~${n}`,
    });
    const model = project({
      modules: [A],
      symbols: [
        overload(2),
        overload(0),
        overload(1),
        symbol(A, "class", "C"),
        symbol(A, "function", "use"),
        symbol(A, "function", "helper"),
        { ...overload(3), id: "s:a.ts#C.find~3", modifiers: ["static"] },
      ],
      relations: [
        // El enlazador apunta a la primera; las llamadas salen de la que tiene cuerpo.
        relation("calls", f("use"), "s:a.ts#C.find~0"),
        relation("calls", "s:a.ts#C.find~2", f("helper")),
      ],
    });
    const expected = [
      `${f("use")} -> s:a.ts#C.find~0 calls`,
      `s:a.ts#C.find~0 -> ${f("helper")} calls`,
    ];

    for (const n of [0, 1, 2]) {
      const graph = calls(model, `s:a.ts#C.find~${n}`, { direction: "both" });
      expect(edgeLines(graph).sort()).toEqual([...expected].sort());
      expect(graph.nodes).toHaveLength(3);
    }
    // La estática es otra.
    expect(nodeIds(calls(model, "s:a.ts#C.find~3", { direction: "both" }))).toEqual([
      "s:a.ts#C.find~3",
    ]);
  });

  it("R18b: quien instancia una clase llama a su constructor", () => {
    const model = project({
      modules: [A],
      symbols: [
        symbol(A, "class", "Cart"),
        symbol(A, "constructor", "Cart.constructor"),
        symbol(A, "method", "Cart.fill"),
        symbol(A, "function", "make"),
        symbol(A, "function", "main"),
        symbol(A, "function", "log"),
      ],
      relations: [
        relation("instantiates", f("make"), f("Cart")),
        relation("calls", f("main"), f("make")),
        relation("calls", f("Cart.constructor"), f("log")),
      ],
    });
    const ctor = f("Cart.constructor");
    const toCtor = `${f("make")} -> ${ctor} instantiates`;

    expect(edgeLines(calls(model, ctor, { direction: "callers" }))).toEqual([toCtor]);
    expect(edgeLines(calls(model, f("log"), { direction: "callers", depth: 3 })).sort()).toEqual(
      [`${ctor} -> ${f("log")} calls`, `${f("main")} -> ${f("make")} calls`, toCtor].sort(),
    );
    // Hacia lo que llama, la caja sigue siendo la clase.
    expect(edgeLines(calls(model, f("make")))).toEqual([
      `${f("make")} -> ${f("Cart")} instantiates`,
    ]);
    expect(nodeIds(calls(model, ctor))).toEqual([ctor, f("log")]);
  });

  it("R5b: cada caja dice qué es y dónde está", () => {
    const graph = calls(chain(), f("z"), { direction: "both" });

    expect(graph.nodes.map(({ type, path }) => [type, path])).toEqual([
      ["module", A],
      ["function", A],
      ["function", A],
    ]);
  });
});
