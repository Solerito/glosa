// R14 y R15 de la 2.5.
import { describe, expect, it } from "vitest";
import {
  classes,
  edgeLines,
  nodeIds,
  nodeLines,
  project,
  relation,
  s,
  symbol,
} from "./diagram-helpers";

const A = "src/a.ts";
const B = "src/b.ts";

const model = () =>
  project({
    modules: [A, B, "c.test.ts"],
    symbols: [
      symbol(A, "class", "Repo"),
      symbol(A, "interface", "Store"),
      symbol(B, "struct", "Point"),
      symbol(B, "record", "Pair"),
      symbol(B, "enum", "Color"),
      symbol(B, "enum-member", "Color.Red"),
      symbol(B, "class", "Base"),
      symbol(B, "function", "helper"),
      symbol(B, "type-alias", "Id"),
      symbol("c.test.ts", "class", "Fake"),
    ],
    relations: [
      relation("implements", s(A, "Repo"), s(A, "Store")),
      relation("extends", s(A, "Repo"), s(B, "Base"), "inferred"),
      relation("extends", s("c.test.ts", "Fake"), s(B, "Base")),
      // Ni hacia lo que no es una caja ni las que no son de herencia.
      relation("extends", s(A, "Store"), s(B, "Id")),
      relation("instantiates", s(A, "Repo"), s(B, "Point")),
      {
        ...relation("extends", s(B, "Base"), []),
        targets: [{ kind: "external", name: "Error", packageName: null }],
        confidence: "inferred",
      },
    ],
  });

describe("clases", () => {
  it("da una caja por clase, interfaz, struct, record y enumeración, con la herencia", () => {
    const graph = classes(model());

    expect(graph.kind).toBe("classes");
    expect(nodeLines(graph)).toEqual([
      `${s(A, "Repo")} en g:src`,
      `${s(A, "Store")} en g:src`,
      `${s(B, "Base")} en g:src`,
      `${s(B, "Color")} en g:src`,
      `${s(B, "Pair")} en g:src`,
      `${s(B, "Point")} en g:src`,
    ]);
    expect(graph.nodes[0]).toMatchObject({ label: "Repo", ref: s(A, "Repo"), rows: [] });
    expect(graph.nodes[3]?.rows).toEqual(["Red"]);
    expect(edgeLines(graph)).toEqual([
      `${s(A, "Repo")} -> ${s(A, "Store")} implements`,
      `${s(A, "Repo")} -> ${s(B, "Base")} extends inferred`,
    ]);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
  });

  it("R15: solo las que tienen alguna relación, si se pide", () => {
    const graph = classes(model(), { related: true });

    expect(nodeIds(graph)).toEqual([s(A, "Repo"), s(A, "Store"), s(B, "Base")]);
    expect(graph.edges).toHaveLength(2);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
  });

  it("con las pruebas pedidas, salen las suyas", () => {
    expect(nodeIds(classes(model(), { tests: true }))).toContain(s("c.test.ts", "Fake"));
  });

  it("limitado a una carpeta, ni las cajas ni las líneas de fuera", () => {
    const graph = classes(
      project({
        modules: ["x/a.ts", "b.ts"],
        symbols: [symbol("x/a.ts", "class", "A"), symbol("b.ts", "class", "B")],
        relations: [relation("extends", s("x/a.ts", "A"), s("b.ts", "B"))],
      }),
      { folder: "x" },
    );

    expect(nodeIds(graph)).toEqual([s("x/a.ts", "A")]);
    expect(graph.edges).toEqual([]);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
  });

  it("los miembros: públicos primero y en el orden del archivo, 12 y cuántos faltan", () => {
    const members = Array.from({ length: 15 }, (_, i) =>
      symbol(A, "method", `C.m${i}`, {
        order: i,
        visibility: i % 2 === 0 ? "private" : "public",
        signature: `m${i}()`,
      }),
    );
    const graph = classes(
      project({
        modules: [A],
        symbols: [...members.reverse(), symbol(A, "class", "C"), symbol(A, "class", "C.Inner")],
      }),
    );

    expect(graph.nodes.map(({ label }) => label)).toEqual(["C.Inner", "C"]);
    expect(graph.nodes.find(({ label }) => label === "C")?.rows).toEqual([
      ...[1, 3, 5, 7, 9, 11, 13].map((i) => `m${i}()`),
      ...[0, 2, 4, 6, 8].map((i) => `m${i}()`),
      "y 3 más",
    ]);
  });

  it("con 12 miembros justos no dice que falten", () => {
    const graph = classes(
      project({
        modules: [A],
        symbols: [
          symbol(A, "class", "C"),
          ...Array.from({ length: 12 }, (_, i) => symbol(A, "field", `C.f${i}`, { order: i })),
        ],
      }),
    );

    expect(graph.nodes[0]?.rows).toHaveLength(12);
    expect(graph.nodes[0]?.rows.at(-1)).toBe("f11");
  });

  it("una firma larga se corta sin partir un emoji", () => {
    const graph = classes(
      project({
        modules: [A],
        symbols: [
          symbol(A, "class", "C"),
          symbol(A, "method", "C.f", { signature: `${"a".repeat(78)}😀${"b".repeat(50)}` }),
        ],
      }),
    );

    expect(graph.nodes[0]?.rows).toEqual([`${"a".repeat(78)}…`]);
  });

  it("sin clases, vacío", () => {
    const graph = classes(project({ modules: [A], symbols: [symbol(A, "function", "f")] }));

    expect(graph).toEqual({
      kind: "classes",
      nodes: [],
      groups: [],
      edges: [],
      omitted: { nodes: 0, edges: 0 },
    });
  });

  it("R5b: cada caja dice qué es y dónde está", () => {
    expect(classes(model()).nodes.map(({ type, path }) => `${type} ${path}`)).toEqual([
      `class ${A}`,
      `interface ${A}`,
      `class ${B}`,
      `enum ${B}`,
      `record ${B}`,
      `struct ${B}`,
    ]);
  });
});
