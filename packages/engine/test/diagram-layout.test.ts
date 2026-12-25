// R1 a R5 de la 2.7: la colocación.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type DiagramGraph, layoutDiagram } from "../src";
import { analyze, fixtureFiles } from "./analyze-helpers";
import { behind, checkLayout, edge, graph, graphs, hostileText, node } from "./diagram-graphs";
import { dependencies } from "./diagram-helpers";

const box = (drawn: DiagramGraph, id: string) => {
  const found = layoutDiagram(drawn).nodes.find((one) => one.id === id);
  if (!found) throw new Error(id);
  return found;
};

describe("colocación", () => {
  it("un grafo vacío no ocupa nada", () => {
    expect(layoutDiagram(graph())).toEqual({
      width: 0,
      height: 0,
      nodes: [],
      groups: [],
      edges: [],
    });
  });

  it("una caja sola, una línea a sí misma y dos de ida y vuelta se ven", () => {
    checkLayout(graph({ nodes: [node("a")] }), layoutDiagram(graph({ nodes: [node("a")] })));

    const drawn = graph({
      nodes: [node("a"), node("b")],
      edges: [edge("a", "a"), edge("a", "b"), edge("b", "a")],
    });
    const layout = layoutDiagram(drawn);
    checkLayout(drawn, layout);
    const [self, there, back] = layout.edges.map(({ points }) => points);
    // La de sí misma sale de la caja.
    const { x, y, width, height } = box(drawn, "a");
    expect(self?.some((p) => p.x < x || p.y < y || p.x > x + width || p.y > y + height)).toBe(true);
    // Las dos no van por el mismo sitio.
    expect(there).not.toEqual([...(back ?? [])].reverse());
  });

  it("varias líneas a sí misma no van unas encima de otras", () => {
    const drawn = graph({
      kind: "entities",
      nodes: [node("a"), node("b")],
      edges: ["uno", "dos", "tres"].map((name) => edge("a", "a", { id: name, label: name })),
    });
    const layout = layoutDiagram(drawn);
    checkLayout(drawn, layout);
    expect(new Set(layout.edges.map(({ points }) => points[1]?.y)).size).toBe(3);
  });

  it("grupos dentro de grupos, el de Docker y un grupo cerrado, que es una caja", () => {
    const drawn = graph({
      nodes: [
        node("m:a/x", { groupId: "g:a" }),
        node("m:a/b/y", { groupId: "g:a/b" }),
        node("g:c", { type: "folder", path: "c", weight: 4 }),
        node("d:db", { groupId: "docker", type: "service" }),
      ],
      groups: [
        { id: "g:a", label: "a", collapsed: false },
        { id: "g:a/b", label: "a/b", collapsed: false },
        { id: "g:c", label: "c", collapsed: true },
        { id: "docker", label: "Servicios de Docker", collapsed: false },
      ],
      edges: [edge("m:a/x", "m:a/b/y"), edge("m:a/b/y", "g:c"), edge("g:c", "d:db")],
    });
    checkLayout(drawn, layoutDiagram(drawn));
  });

  it.each(["dependencies", "classes"] as const)(
    "una línea que sale de un grupo rodea las cajas que encuentra (%s)",
    (kind) => {
      const inside = ["a", "b", "c", "d"].map((id) => node(id, { groupId: "g:x" }));
      const drawn = graph({
        kind,
        nodes: [...inside, node("fuera")],
        groups: [{ id: "g:x", label: "x", collapsed: false }],
        edges: [edge("a", "b"), edge("b", "c"), edge("c", "d"), edge("a", "fuera")],
      });
      const layout = layoutDiagram(drawn);
      checkLayout(drawn, layout);
      expect(behind(drawn, layout)).toEqual([]);
    },
  );

  it("en el diagrama de dependencias de un proyecto, casi ninguna pasa por detrás de una caja", async () => {
    const { model } = await analyze(fixtureFiles("sample"));
    const drawn = dependencies(model, { external: true });
    const layout = layoutDiagram(drawn);
    checkLayout(drawn, layout);
    // Sin rodear, 21 de 40.
    expect(behind(drawn, layout).length).toBeLessThanOrEqual(2);
  });

  it("una línea hacia una caja que no está no se pinta y no lanza", () => {
    const drawn = graph({
      nodes: [node("a")],
      groups: [{ id: "g:x", label: "x", collapsed: false }],
      edges: [edge("a", "nada"), edge("nada", "a"), edge("g:x", "a")],
    });
    expect(layoutDiagram(drawn).edges).toEqual([]);
  });

  it("el tamaño de una caja sale de su texto", () => {
    const size = (rest: Parameters<typeof node>[1]) =>
      box(graph({ nodes: [node("a", rest)] }), "a");
    expect(size({ label: "x".repeat(30) }).width).toBeGreaterThan(size({ label: "x" }).width);
    expect(size({ rows: ["uno", "dos"] }).height).toBeGreaterThan(size({}).height);
    // Cortado, no crece más.
    expect(size({ label: "x".repeat(5000) }).width).toBe(size({ label: "x".repeat(500) }).width);
  });

  it("enseña dónde está una caja solo si otra se llama igual", () => {
    const one = graph({ nodes: [node("1", { label: "index", path: "a/index.ts" })] });
    const two = graph({
      nodes: [...one.nodes, node("2", { label: "index", path: "b/index.ts" })],
    });
    expect(box(two, "1").height).toBeGreaterThan(box(one, "1").height);
  });

  it("miles de rutas larguísimas e igual de largas no lo cuelgan", () => {
    const base = "a".repeat(20_000);
    const nodes = Array.from({ length: 150 }, (_, i) =>
      node(`m:${base}/${1000 + i}`, { groupId: `g:${base}` }),
    );
    const drawn = graph({
      nodes,
      groups: [{ id: `g:${base}`, label: base, collapsed: false }],
      edges: nodes.map(({ id }, i) => edge(id, nodes[(i + 1) % 150]?.id ?? "", { id: `e${i}` })),
    });
    const start = performance.now();
    checkLayout(drawn, layoutDiagram(drawn));
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it("con grafos al azar, con grupos: nada se pisa y todo cabe", async () => {
    await fc.assert(
      fc.property(graphs(), (drawn) => {
        checkLayout(drawn, layoutDiagram(drawn));
      }),
      { numRuns: 400 },
    );
  });

  it("y con textos hostiles, tampoco lanza", async () => {
    await fc.assert(
      fc.property(graphs({ text: hostileText }), (drawn) => {
        checkLayout(drawn, layoutDiagram(drawn));
      }),
      { numRuns: 100 },
    );
  });

  it("R5: el mismo grafo da las mismas posiciones, y no se cambia", async () => {
    await fc.assert(
      fc.property(graphs(), (drawn) => {
        const before = structuredClone(drawn);
        expect(layoutDiagram(drawn)).toEqual(layoutDiagram(structuredClone(drawn)));
        expect(drawn).toEqual(before);
      }),
      { numRuns: 100 },
    );
  });
});
