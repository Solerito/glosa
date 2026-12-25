// R6 de la 2.7: lo que tarda colocar, con 150 cajas y 400 líneas y con el caso lleno.
import { describe, expect, it } from "vitest";
import { type DiagramGraph, layoutDiagram, renderMermaid, renderSvg } from "../src";
import { checkLayout, edge, graph, node } from "./diagram-graphs";
import { ONE_SECOND } from "./readme-helpers";

/** Una secuencia fija: la prueba mide siempre lo mismo. */
function sequence() {
  let seed = 7;
  return (max: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % max;
  };
}

/** 150 clases con miembros, en 12 carpetas o sueltas. */
function boxes(folders: number): Pick<DiagramGraph, "nodes" | "groups"> {
  const folder = (i: number) => (folders === 0 ? null : `g:src/p${i % folders}`);
  return {
    nodes: Array.from({ length: 150 }, (_, i) =>
      node(`${i}`, {
        label: `Servicio${i}`,
        type: "class",
        rows: ["total(): number", "guardar(factura: Invoice): Promise<void>"],
        groupId: folder(i),
      }),
    ),
    groups: Array.from({ length: folders }, (_, i) => ({
      id: `g:src/p${i}`,
      label: `src/p${i}`,
      collapsed: false,
    })),
  };
}

/** Líneas entre cajas cualesquiera, con ciclos: lo más difícil de colocar. */
function lines(count: number) {
  const next = sequence();
  return Array.from({ length: count }, (_, i) => {
    const from = next(150);
    const to = (from + 1 + next(149)) % 150;
    return edge(`${from}`, `${to}`, { id: `e${i}` });
  });
}

const timed = <T>(run: () => T): [T, number] => {
  const start = performance.now();
  const result = run();
  return [result, Math.round(performance.now() - start)];
};

describe("R6: tiempo", () => {
  it.each([
    ["sueltas", 0],
    ["en 12 carpetas", 12],
  ])(
    "150 cajas %s y 400 líneas, en menos de 1 s",
    (name, folders) => {
      const drawn = graph({ ...boxes(folders), edges: lines(400) });
      const [layout, time] = timed(() => layoutDiagram(drawn));
      const [, rest] = timed(() => {
        renderSvg(drawn, layout, { theme: "light", title: "Grande" });
        renderMermaid(drawn);
      });
      console.log(`150 y 400 ${name}: ${time} ms, y ${rest} ms en SVG y Mermaid`);
      checkLayout(drawn, layout);
      expect(time).toBeLessThan(ONE_SECOND);
    },
    60_000,
  );

  it("el caso lleno, 22.350 líneas, acaba", () => {
    const { nodes, groups } = boxes(0);
    const edges = nodes.flatMap(({ id }) =>
      nodes.flatMap((other) =>
        other.id === id ? [] : [edge(id, other.id, { id: `${id}>${other.id}` })],
      ),
    );
    const drawn = graph({ nodes, groups, edges });
    const [layout, time] = timed(() => layoutDiagram(drawn));
    const [svg, rest] = timed(() => renderSvg(drawn, layout, { theme: "light", title: "Lleno" }));
    console.log(
      `caso lleno: ${time} ms, y ${rest} ms el SVG (${Math.round(svg.length / 1000)} kB)`,
    );
    expect(layout.edges).toHaveLength(22_350);
    // El tope de la spec para el worker es de 5 s.
    expect(time).toBeLessThan(5 * ONE_SECOND);
  }, 120_000);
});
