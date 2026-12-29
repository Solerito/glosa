// @vitest-environment happy-dom
/** Límites del lienzo (2.8): lo que sale de la especificación, con grafos al azar. */
import { type DiagramGraph, diagramScene, layoutDiagram } from "@glosa/engine";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiagramCanvas } from "../src/features/diagrams/canvas/diagram-canvas";
import { type Direction, nearest } from "../src/features/diagrams/canvas/navigate";
import { fitView, revealView, zoomAt } from "../src/features/diagrams/canvas/view";
import { DiagramTable } from "../src/features/diagrams/diagram-table";
import { createSupervisor, type WorkerLike } from "../src/worker/supervisor";

afterEach(cleanup);

type Node = DiagramGraph["nodes"][number];
type Edge = DiagramGraph["edges"][number];

const node = (id: string, more: Partial<Node> = {}): Node => ({
  id,
  label: id,
  rows: [],
  groupId: null,
  ref: id,
  weight: 1,
  type: "module",
  path: id,
  ...more,
});

/** Hasta `max` módulos con líneas al azar, sin repetir pareja. */
const graphs = (max: number): fc.Arbitrary<DiagramGraph> =>
  fc.integer({ min: 1, max }).chain((count) =>
    fc
      .uniqueArray(
        fc.record({
          from: fc.nat(count - 1),
          to: fc.nat(count - 1),
          inCycle: fc.boolean(),
          possible: fc.boolean(),
        }),
        { selector: ({ from, to }) => `${from}>${to}`, maxLength: count * 2 },
      )
      .map((edges) => ({
        kind: "dependencies" as const,
        nodes: Array.from({ length: count }, (_, i) => node(`n${i}.ts`)),
        groups: [],
        edges: edges.map(
          ({ from, to, inCycle, possible }, i): Edge => ({
            id: `e${i}`,
            from: `n${from}.ts`,
            to: `n${to}.ts`,
            kind: "imports",
            confidence: possible ? "ambiguous" : "exact",
            inCycle,
            weight: 1,
            label: null,
          }),
        ),
        omitted: { nodes: 0, edges: 0 },
      })),
  );

const ARROWS: Direction[] = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

/** A dónde se llega desde `start` moviéndose con las flechas entre `among`. */
function reached(
  rects: ReturnType<typeof diagramScene>["nodes"],
  start: number,
  among: number[],
): Set<number> {
  const found = new Set([start]);
  for (const at of found) {
    for (const key of ARROWS) {
      const next = nearest(rects, at, key, among);
      if (next !== null) found.add(next);
    }
  }
  return found;
}

describe("R9: el teclado", () => {
  it("R9: from every box every other box can be reached with the arrows alone", async () => {
    await fc.assert(
      fc.property(graphs(14), (graph) => {
        const rects = diagramScene(graph, layoutDiagram(graph)).nodes;
        const all = rects.map((_, i) => i);
        for (const start of all) expect(reached(rects, start, all).size).toBe(all.length);
      }),
      { numRuns: 300, seed: 28 },
    );
  });

  it("R9: with Shift held, every box joined to the anchor can be reached", async () => {
    await fc.assert(
      fc.property(graphs(14), (graph) => {
        const rects = diagramScene(graph, layoutDiagram(graph)).nodes;
        const at = new Map(rects.map(({ id }, i) => [id, i]));
        for (const [id, anchor] of at) {
          const near = new Set<number>();
          for (const { from, to } of graph.edges) {
            if (from === id && to !== id) near.add(at.get(to) as number);
            if (to === id && from !== id) near.add(at.get(from) as number);
          }
          const among = [anchor, ...near];
          expect(reached(rects, anchor, among).size).toBe(among.length);
        }
      }),
      { numRuns: 300, seed: 28 },
    );
  });
});

const draw = (graph: DiagramGraph) =>
  render(
    <DiagramCanvas
      graph={graph}
      layout={layoutDiagram(graph)}
      label="Diagrama"
      onOpen={vi.fn()}
      onToggleGroup={vi.fn()}
    />,
  );

describe("R12: los nombres", () => {
  it("R12: each name counts the relations in and out as the graph has them", async () => {
    await fc.assert(
      fc.property(graphs(8), (graph) => {
        const { container } = draw(graph);
        const names = [...container.querySelectorAll("[data-item]")].map((one) =>
          one.getAttribute("aria-label"),
        );
        const expected = graph.nodes.map(({ id }) => {
          const into = graph.edges.filter((edge) => edge.to === id).length;
          const out = graph.edges.filter((edge) => edge.from === id).length;
          const cycle = graph.edges.some(
            (edge) => edge.inCycle && (edge.from === id || edge.to === id),
          );
          return `Módulo ${id}. ${into === 1 ? "Entra" : "Entran"} ${into}, ${out === 1 ? "sale" : "salen"} ${out}.${cycle ? " En un ciclo." : ""}`;
        });
        expect(names.sort()).toEqual(expected.sort());
        cleanup();
      }),
      { numRuns: 60 },
    );
  });
});

describe("R13 R14: la tabla", () => {
  it("R13: each row says its own from, to, certainty and cycle, and the loose boxes apart", async () => {
    await fc.assert(
      fc.property(graphs(8), (graph) => {
        const { container } = render(<DiagramTable graph={graph} onOpen={vi.fn()} />);
        const rows = [...container.querySelectorAll("tbody tr")].map((row) =>
          [...row.querySelectorAll("td")].map((cell) => {
            const copy = cell.cloneNode(true) as Element;
            copy.querySelector(".diagram-cell-name")?.remove();
            return copy.textContent?.trim();
          }),
        );
        expect(rows).toEqual(
          graph.edges.map((edge) => [
            `${edge.from} Módulo`,
            `${edge.to} Módulo`,
            "Importa",
            edge.confidence === "ambiguous" ? "Posible" : "Segura",
            edge.inCycle ? "En un ciclo" : "No",
          ]),
        );
        const loose = graph.nodes.filter(
          ({ id }) => !graph.edges.some((edge) => edge.from === id || edge.to === id),
        );
        const listed = [...container.querySelectorAll("li a")].map((one) => one.textContent);
        expect(listed).toEqual(loose.map(({ id }) => id));
        cleanup();
      }),
      { numRuns: 60 },
    );
  });

  it("R13: shows 100 rows and then the rest, also with 101", () => {
    const nodes = Array.from({ length: 102 }, (_, i) => node(`n${i}`));
    const edges = Array.from({ length: 101 }, (_, i): Edge => {
      const ends = { from: `n${i}`, to: `n${i + 1}` };
      return {
        id: `e${i}`,
        ...ends,
        kind: "imports",
        confidence: "exact",
        inCycle: false,
        weight: 1,
        label: null,
      };
    });
    const graph: DiagramGraph = {
      kind: "dependencies",
      nodes,
      groups: [],
      edges,
      omitted: { nodes: 0, edges: 0 },
    };
    const { container } = render(<DiagramTable graph={graph} onOpen={vi.fn()} />);
    expect(container.querySelectorAll("tbody tr")).toHaveLength(100);
    fireEvent.click(screen.getByRole("button", { name: /Ver más/ }));
    expect(container.querySelectorAll("tbody tr")).toHaveLength(101);
  });
});

const amounts = (min: number, max: number) => fc.double({ min, max, noNaN: true });
const rects = fc.record({
  x: amounts(-5000, 5000),
  y: amounts(-5000, 5000),
  width: amounts(20, 3000),
  height: amounts(20, 800),
});
const sizes = fc.record({ width: amounts(280, 2500), height: amounts(288, 1200) });
const views = fc.record({
  k: amounts(0.1, 4),
  x: amounts(-20000, 20000),
  y: amounts(-20000, 20000),
});

describe("R5 R11: las cuentas", () => {
  it("R11: whatever the view, the revealed box ends up whole on screen", async () => {
    await fc.assert(
      fc.property(views, rects, sizes, (view, rect, size) => {
        const { k, x, y } = revealView(view, rect, size);
        expect(rect.x * k + x).toBeGreaterThanOrEqual(-0.01);
        expect(rect.y * k + y).toBeGreaterThanOrEqual(-0.01);
        expect((rect.x + rect.width) * k + x).toBeLessThanOrEqual(size.width + 0.01);
        expect((rect.y + rect.height) * k + y).toBeLessThanOrEqual(size.height + 0.01);
      }),
    );
  });

  it("R5: zoom stays between 10 % and 400 % and the point under the pointer does not move", async () => {
    await fc.assert(
      fc.property(views, amounts(0.001, 1000), amounts(0, 2000), (view, factor, at) => {
        const next = zoomAt(view, factor, { x: at, y: at });
        expect(next.k).toBeGreaterThanOrEqual(0.1);
        expect(next.k).toBeLessThanOrEqual(4);
        const under = (at - view.x) / view.k;
        expect(under * next.k + next.x).toBeCloseTo(at, 3);
      }),
    );
  });

  it("R4: a huge diagram never goes below 10 % when fitting", () => {
    const bounds = { x: 0, y: 0, width: 1_000_000, height: 1_000_000 };
    expect(fitView(bounds, { width: 800, height: 600 }).k).toBe(0.1);
  });
});

class Fake implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  onmessageerror: WorkerLike["onmessageerror"] = null;
  last = "";
  alive = true;
  postMessage(request: { jobId: string }) {
    this.last = request.jobId;
  }
  terminate() {
    this.alive = false;
  }
}

const steps = fc.array(
  fc.constantFrom("layout", "cancel", "prepare", "ready", "answer", "die", "wait", "long"),
  { maxLength: 40 },
);

describe("R1: el supervisor con varias seguidas, cancelar y muertes", () => {
  it("R1: never leaves two drawing workers alive nor a request without an answer", async () => {
    vi.useFakeTimers();
    try {
      await fc.assert(
        fc.asyncProperty(steps, async (script) => {
          const workers: Fake[] = [];
          const supervisor = createSupervisor({
            createWorker: () => {
              const worker = new Fake();
              workers.push(worker);
              return worker;
            },
            clock: {
              setTimeout: (callback, ms) => setTimeout(callback, ms),
              clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
            },
          });
          let asked = 0;
          let answered = 0;
          for (const step of script) {
            const current = workers.findLast(({ alive }) => alive);
            if (step === "layout") {
              asked += 1;
              void supervisor.layout({} as DiagramGraph).then(() => {
                answered += 1;
              });
            } else if (step === "cancel") supervisor.cancelLayout();
            else if (step === "prepare") supervisor.prepareLayout();
            else if (step === "ready") current?.onmessage?.({ data: { type: "ready" } });
            else if (step === "die") current?.onerror?.({});
            else if (step === "answer" && current) {
              const payload = { kind: "layout" as const, layout: {} as never };
              current.onmessage?.({ data: { type: "result", jobId: current.last, payload } });
            } else await vi.advanceTimersByTimeAsync(step === "wait" ? 1000 : 40_000);
            expect(workers.filter(({ alive }) => alive).length).toBeLessThanOrEqual(1);
          }
          await vi.advanceTimersByTimeAsync(120_000);
          expect(answered).toBe(asked);
          expect(vi.getTimerCount()).toBe(0);
        }),
        { numRuns: 300 },
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
