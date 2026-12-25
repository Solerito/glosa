// @vitest-environment happy-dom
/** El lienzo y la tabla de los diagramas (2.8). */
import { type DiagramGraph, diagramScene, layoutDiagram } from "@glosa/engine";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import * as fc from "fast-check";
import { useLayoutEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiagramCanvas } from "../src/features/diagrams/canvas/diagram-canvas";
import { nearest, readingOrder } from "../src/features/diagrams/canvas/navigate";
import {
  clampView,
  fitView,
  revealView,
  START_SCALE,
  startView,
  viewCentre,
  zoomAt,
} from "../src/features/diagrams/canvas/view";
import { DiagramTable } from "../src/features/diagrams/diagram-table";
import { routeHref } from "../src/navigation/fragment";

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
const edge = (at: number, from: string, to: string, more: Partial<Edge> = {}): Edge => ({
  id: `e${at}`,
  from,
  to,
  kind: "imports",
  confidence: "exact",
  inCycle: false,
  weight: 1,
  label: null,
  ...more,
});
const graph = (
  nodes: Node[],
  edges: Edge[],
  groups: DiagramGraph["groups"] = [],
): DiagramGraph => ({
  kind: "dependencies",
  nodes,
  groups,
  edges,
  omitted: { nodes: 0, edges: 0 },
});

const sample = graph(
  [node("a.ts"), node("b.ts"), node("express", { ref: null, type: "package", path: null })],
  [
    edge(0, "a.ts", "b.ts", { inCycle: true }),
    edge(1, "b.ts", "a.ts", { inCycle: true }),
    edge(2, "a.ts", "express", { confidence: "ambiguous" }),
  ],
);

function canvas(shown = sample) {
  const onOpen = vi.fn();
  const onToggleGroup = vi.fn();
  const found = render(
    <DiagramCanvas
      graph={shown}
      layout={layoutDiagram(shown)}
      label="Diagrama"
      onOpen={onOpen}
      onToggleGroup={onToggleGroup}
    />,
  );
  return { ...found, onOpen, onToggleGroup };
}

const first = () => screen.getByRole("link", { name: /^Módulo a\.ts/ });

describe("DiagramCanvas", () => {
  it("R12: names each box with its type, its relations and whether it is in a cycle", () => {
    canvas();
    expect(
      screen.getByRole("link", { name: "Módulo a.ts. Entran 1, salen 2. En un ciclo." }),
    ).toBeTruthy();
    expect(screen.getByRole("img", { name: "Paquete express. Entran 1, salen 0." })).toBeTruthy();
  });

  it("R3: dashes what is possible and marks the cycle", () => {
    const { container } = canvas();
    const lines = [...container.querySelectorAll("g[aria-hidden] > .dg-edge")];
    expect(lines.length).toBe(3);
    expect(lines.filter((line) => line.hasAttribute("data-cycle")).length).toBe(2);
    expect(container.querySelectorAll(".dg-edge path[stroke-dasharray]").length).toBe(2);
  });

  it("R9: is one tab stop, and arrows, Home and End move the focus", () => {
    const { container } = canvas(
      graph(
        [node("a.ts"), node("b.ts"), node("c.ts")],
        [edge(0, "a.ts", "b.ts"), edge(1, "b.ts", "c.ts")],
      ),
    );
    const stops = () => container.querySelectorAll('[tabindex="0"]');
    const press = (key: string, more = {}) =>
      fireEvent.keyDown(document.activeElement as Element, { key, ...more });
    const focused = () =>
      document.activeElement?.getAttribute("aria-label")?.match(/^Módulo (\S+)\. Entran/)?.[1];
    expect(stops().length).toBe(1);
    (stops()[0] as SVGGElement).focus();
    expect(focused()).toBe("a.ts");

    press("ArrowRight");
    expect(focused()).toBe("b.ts");
    press("End");
    expect(focused()).toBe("c.ts");
    press("ArrowLeft", { shiftKey: true });
    expect(focused()).toBe("b.ts");
    press("Home");
    expect(focused()).toBe("a.ts");
    expect(stops().length).toBe(1);
    expect(stops()[0]).toBe(document.activeElement);
  });

  it("R10: opens a box with Enter or a click, and not a box without documentation", () => {
    const { onOpen } = canvas();
    fireEvent.keyDown(first(), { key: "Enter" });
    fireEvent.click(first());
    fireEvent.click(screen.getByRole("img", { name: /^Paquete express/ }));
    expect(onOpen.mock.calls).toEqual([["a.ts"], ["a.ts"]]);
  });

  it("R10: asks to open a closed group and to close an open one", () => {
    const { onToggleGroup, onOpen } = canvas(
      graph(
        [
          node("g:src", { label: "src", ref: null, type: "folder", weight: 4 }),
          node("lib/b.ts", { groupId: "g:lib" }),
        ],
        [],
        [
          { id: "g:src", label: "src", collapsed: true },
          { id: "g:lib", label: "lib", collapsed: false },
        ],
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Carpeta · 4 dentro src\. Entran/ }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Carpeta lib" }), { key: " " });
    expect(onToggleGroup.mock.calls).toEqual([["g:src"], ["g:lib"]]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("R7: dims what is not joined to the focused box", () => {
    const { container } = canvas(
      graph([node("a.ts"), node("b.ts"), node("c.ts")], [edge(0, "a.ts", "b.ts")]),
    );
    first().focus();
    fireEvent.focus(first());
    const tones = [...container.querySelectorAll("g[data-item]")].map((box) =>
      box.getAttribute("data-tone"),
    );
    expect(tones.sort()).toEqual(["active", "dim", "near"]);
  });

  it("R5: Ctrl and arrows move the canvas without moving the focus", () => {
    const { container } = canvas();
    const world = container.querySelector(".dg-canvas > g") as SVGGElement;
    first().focus();
    const before = world.getAttribute("transform");
    fireEvent.keyDown(first(), { key: "ArrowRight", ctrlKey: true });
    expect(world.getAttribute("transform")).not.toBe(before);
    expect(document.activeElement).toBe(first());
  });

  it("R5 R8: zooming only changes the transform of one group", () => {
    const { container } = canvas();
    const world = container.querySelector(".dg-canvas > g") as SVGGElement;
    const before = world.getAttribute("transform");
    const box = container.querySelector(".dg-box");
    fireEvent.click(screen.getByRole("button", { name: "Ampliar" }));
    expect(world.getAttribute("transform")).not.toBe(before);
    expect(container.querySelector(".dg-box")).toBe(box);
    expect(container.querySelector("[data-percent]")?.textContent).toBe("125 %");
  });
});

describe("DiagramTable", () => {
  it("R13: says from, to, kind, certainty and cycle, and opens what has documentation", () => {
    const onOpen = vi.fn();
    render(<DiagramTable graph={sample} onOpen={onOpen} />);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.length).toBe(3);
    expect(rows[0]?.textContent).toContain("Importa");
    expect(rows[0]?.textContent).toContain("En un ciclo");
    expect(rows[2]?.textContent).toContain("Posible");
    const table = screen.getByRole("table");
    expect(within(table).queryByRole("link", { name: "express" })).toBeNull();
    fireEvent.click(within(rows[0] as HTMLElement).getByRole("link", { name: "b.ts" }));
    expect(onOpen).toHaveBeenCalledWith("b.ts");
  });

  it("R13: lists apart the boxes without relations", () => {
    render(<DiagramTable graph={graph([node("solo.ts")], [])} onOpen={() => {}} />);
    expect(screen.getByText("No hay relaciones entre estas cajas.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "solo.ts" })).toBeTruthy();
  });

  it("R13: shows 100 and then the rest", () => {
    const edges = Array.from({ length: 130 }, (_, i) => edge(i, "a.ts", "b.ts"));
    render(<DiagramTable graph={graph([node("a.ts"), node("b.ts")], edges)} onOpen={() => {}} />);
    expect(screen.getAllByRole("row").length).toBe(101);
    fireEvent.click(screen.getByRole("button", { name: /30/ }));
    expect(screen.getAllByRole("row").length).toBe(131);
  });

  it("R14: has as many rows as the graph has lines", async () => {
    const ids = ["a", "b", "c", "d", "e"];
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.constantFrom(...ids), fc.constantFrom(...ids)), { maxLength: 40 }),
        (pairs) => {
          const edges = pairs.map(([from, to], i) => edge(i, from, to));
          const { container, unmount } = render(
            <DiagramTable
              graph={graph(
                ids.map((id) => node(id)),
                edges,
              )}
              onOpen={() => {}}
            />,
          );
          expect(container.querySelectorAll("tbody tr").length).toBe(edges.length);
          unmount();
        },
      ),
      { numRuns: 30 },
    );
  });
});

const grouped = graph(
  [node("src/a.ts", { groupId: "g:src" }), node("lib/b.ts", { groupId: "g:lib" })],
  [edge(0, "src/a.ts", "lib/b.ts")],
  [
    { id: "g:src", label: "src", collapsed: false },
    { id: "g:lib", label: "lib", collapsed: false },
  ],
);

const element = (shown: DiagramGraph, layout = layoutDiagram(shown)) => (
  <DiagramCanvas
    graph={shown}
    layout={layout}
    label="Diagrama"
    onOpen={() => {}}
    onToggleGroup={() => {}}
  />
);
const transform = (container: HTMLElement) =>
  container.querySelector(".dg-canvas > g")?.getAttribute("transform");
const numbers = (container: HTMLElement) =>
  (transform(container)?.match(/-?[\d.]+/g) ?? []).map(Number) as [number, number, number];
const tones = (container: HTMLElement) =>
  [...container.querySelectorAll("[data-item]")].map((box) => box.getAttribute("data-tone"));
const chain = graph(
  [node("a.ts"), node("b.ts"), node("c.ts")],
  [edge(0, "a.ts", "b.ts"), edge(1, "b.ts", "c.ts")],
);
const boxOf = (id: string) => screen.getByRole("link", { name: new RegExp(`^Módulo ${id}\\. `) });

/** Enfoca antes de que corran los efectos normales del lienzo, como quien pulsa nada más verlo. */
function Early() {
  useLayoutEffect(() => boxOf("c\\.ts").focus(), []);
  return element(chain);
}

describe("DiagramCanvas, lo que se ve", () => {
  it("R3: writes in each box and group what the scene says", () => {
    const shown = graph(
      [
        node("src/index.ts", { label: "index", groupId: "g:src" }),
        node("lib/index.ts", { label: "index", groupId: "g:lib" }),
        node("x:express", { label: "express", type: "package", path: null, ref: null }),
      ],
      [edge(0, "src/index.ts", "x:express")],
      grouped.groups,
    );
    const layout = layoutDiagram(shown);
    const scene = diagramScene(shown, layout);
    const { container } = render(element(shown, layout));
    const written = [...container.querySelectorAll("g[data-item] > svg")].map((box) =>
      [...box.querySelectorAll("text")].map((text) => text.textContent),
    );
    expect(written).toEqual(scene.nodes.map(({ texts }) => texts.map(({ text }) => text)));
    const names = [...container.querySelectorAll(".dg-frame + text")];
    expect(names.map((name) => name.textContent)).toEqual(
      scene.groups.map(({ label }) => label.text),
    );
  });

  it("R14: says the folder of a box, unless its path already does", () => {
    const { unmount } = render(element(grouped));
    expect(
      screen.getByRole("link", {
        name: "Módulo src/a.ts. En la carpeta src. Entran 0, salen 1.",
      }),
    ).toBeTruthy();
    unmount();
    const twice = graph(
      [
        node("src/a.ts", { label: "a", groupId: "g:src" }),
        node("lib/a.ts", { label: "a", groupId: "g:lib" }),
      ],
      [],
      grouped.groups,
    );
    render(element(twice));
    expect(
      screen.getByRole("link", { name: "Módulo a src/a.ts. Entran 0, salen 0." }),
    ).toBeTruthy();
  });

  it("says the name of an open group once, and not that it is open", () => {
    const { container } = render(element(grouped));
    const group = screen.getByRole("button", { name: "Carpeta src" });
    expect(group.getAttribute("aria-expanded")).toBe("true");
    const written = [...container.querySelectorAll(".dg-frame + text")];
    expect(written.map((text) => text.getAttribute("aria-hidden"))).toEqual(["true", "true"]);
  });

  it("R5: «Ver entero» and 0 put the whole drawing back", () => {
    const { container } = render(element(chain));
    const whole = transform(container);
    fireEvent.click(screen.getByRole("button", { name: "Ampliar" }));
    fireEvent.click(screen.getByRole("button", { name: "Ampliar" }));
    expect(transform(container)).not.toBe(whole);
    fireEvent.click(screen.getByRole("button", { name: "Ver entero" }));
    expect(transform(container)).toBe(whole);
    boxOf("a.ts").focus();
    fireEvent.keyDown(boxOf("a.ts"), { key: "-" });
    expect(transform(container)).not.toBe(whole);
    fireEvent.keyDown(boxOf("a.ts"), { key: "0" });
    expect(transform(container)).toBe(whole);
  });

  it("R7: highlights what is under the mouse, and stops on leaving", () => {
    const { container } = render(element(chain));
    fireEvent.pointerOver(boxOf("a.ts"), { pointerType: "mouse" });
    expect(tones(container)).toEqual(["active", "near", "dim"]);
    const lines = [...container.querySelectorAll("g[aria-hidden] > .dg-edge")];
    expect(lines.map((line) => line.getAttribute("data-tone"))).toEqual(["active", "dim"]);
    fireEvent.pointerLeave(container.querySelector(".dg-canvas") as Element);
    expect(tones(container)).toEqual(["plain", "plain", "plain"]);
  });

  it("R7: stops dimming when the focus goes to the background", () => {
    const { container } = render(element(chain));
    boxOf("a.ts").focus();
    fireEvent.focus(boxOf("a.ts"));
    expect(tones(container)).toContain("dim");
    (container.querySelector(".dg-canvas") as SVGSVGElement).focus();
    fireEvent.focus(container.querySelector(".dg-canvas") as Element);
    expect(tones(container)).toEqual(["plain", "plain", "plain"]);
  });

  it("R5: leaves Cmd and arrows to the browser, which goes back with them on a Mac", () => {
    const { container } = render(element(chain));
    boxOf("a.ts").focus();
    const before = transform(container);
    const kept = fireEvent.keyDown(boxOf("a.ts"), { key: "ArrowLeft", metaKey: true });
    expect(kept).toBe(true);
    expect(transform(container)).toBe(before);
    expect(document.activeElement).toBe(boxOf("a.ts"));
  });

  it("centres a single box", () => {
    const one = graph([node("solo.ts")], []);
    const { container } = render(element(one));
    const [box] = diagramScene(one, layoutDiagram(one)).nodes;
    const [x, y, k] = numbers(container);
    // Sin medidas en la prueba, el lienzo es de 640 por 480.
    expect(x + ((box?.x ?? 0) + (box?.width ?? 0) / 2) * k).toBeCloseTo(320);
    expect(y + ((box?.y ?? 0) + (box?.height ?? 0) / 2) * k).toBeCloseTo(240);
  });

  it("R4: gives the style sheet the measures of the drawing for its height", () => {
    const layout = layoutDiagram(chain);
    const { container } = render(element(chain, layout));
    const style = (container.querySelector(".dg-canvas") as SVGSVGElement).style;
    expect(style.getPropertyValue("--dg-high")).toBe(`${layout.height}px`);
    expect(style.getPropertyValue("--dg-low")).toBe(`${layout.height * 0.7}px`);
    expect(Number(style.getPropertyValue("--dg-ratio"))).toBeCloseTo(layout.height / layout.width);
  });

  it("leaves the hidden count to the screen, and not to the legend", () => {
    render(element({ ...chain, omitted: { nodes: 3, edges: 2 } }));
    const legend = screen.getByRole("list", { name: "Qué significan las líneas" });
    expect(legend.textContent).toContain("importa");
    expect(legend.textContent).not.toContain("No se muestra");
  });

  it("R9: keeps one tab stop, and the box by its id, when the graph changes", () => {
    const { container, rerender } = render(element(chain));
    const stops = () => [...container.querySelectorAll('[tabindex="0"]')];
    boxOf("c\\.ts").focus();
    const smaller = graph([node("a.ts")], []);
    rerender(element(smaller));
    expect(stops()).toEqual([boxOf("a\\.ts")]);

    const other = graph([node("0.ts"), node("c.ts")], [edge(0, "0.ts", "c.ts")]);
    rerender(element(chain));
    boxOf("c\\.ts").focus();
    rerender(element(other));
    expect(stops()).toEqual([boxOf("c\\.ts")]);
    expect(document.activeElement).toBe(boxOf("c\\.ts"));
  });

  it("R10: gives the focus back when the screen was left from a box, and not otherwise", () => {
    const layout = layoutDiagram(chain);
    const first = render(element(chain, layout));
    boxOf("b.ts").focus();
    first.unmount();
    const second = render(element(chain, layout));
    expect(document.activeElement).toBe(boxOf("b.ts"));
    second.unmount();
    // Otra vez, sin haber abierto nada entre medias.
    const third = render(element(chain, layout));
    expect(document.activeElement).toBe(boxOf("b.ts"));
    const outside = document.body.appendChild(document.createElement("button"));
    outside.focus();
    third.unmount();
    render(element(chain, layout));
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it("does not take the focus from a box reached before the canvas has finished appearing", () => {
    render(<Early />);
    expect(document.activeElement).toBe(boxOf("c\\.ts"));
  });

  it("R11: scrolls the page to a box reached with the keys, not to one pressed", () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    render(element(chain));
    const box = boxOf("b.ts");
    fireEvent.mouseDown(box, { button: 0 });
    box.focus();
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.mouseUp(box);
    fireEvent.keyDown(box, { key: "Home" });
    expect(scroll).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    expect(scroll.mock.contexts.at(-1)).toBe(boxOf("a.ts"));
    scroll.mockRestore();
  });

  it("R10: opens in another tab with Ctrl or Cmd and a click", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const { onOpen } = canvas();
    fireEvent.click(first(), { ctrlKey: true });
    fireEvent.click(first(), { metaKey: true });
    const href = routeHref({ module: "a.ts" });
    expect(open.mock.calls).toEqual([
      [href, "_blank", "noopener"],
      [href, "_blank", "noopener"],
    ]);
    expect(onOpen).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("only holds back the scrolling of the listeners that need it", () => {
    const passive: [string, unknown][] = [];
    const add = EventTarget.prototype.addEventListener;
    const spy = vi.spyOn(SVGElement.prototype, "addEventListener").mockImplementation(function (
      this: SVGElement,
      type,
      listener,
      options,
    ) {
      if (this.classList.contains("dg-canvas") && typeof options === "object") {
        passive.push([type, options.passive]);
      }
      add.call(this, type, listener, options);
    });
    render(element(chain));
    const blocking = passive.filter(([, value]) => value === false).map(([type]) => type);
    expect(blocking.sort()).toEqual(["gesturechange", "gesturestart", "touchmove", "wheel"]);
    expect(passive.length).toBeGreaterThan(blocking.length);
    spy.mockRestore();
  });
});

describe("DiagramTable, lo mismo que el dibujo", () => {
  it("R14: says the kind, the label and the count of each line as the graph has them", () => {
    const shown = graph(
      [node("a.ts"), node("b.ts")],
      [
        edge(0, "a.ts", "b.ts", { weight: 3 }),
        edge(1, "b.ts", "a.ts", { kind: "extends" }),
        edge(2, "a.ts", "b.ts", { kind: "implements", label: "usa", confidence: "ambiguous" }),
      ],
    );
    render(<DiagramTable graph={shown} onOpen={() => {}} />);
    const kinds = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelectorAll("td")[2]?.textContent);
    expect(kinds).toEqual(["Tipo Importa ×3", "Tipo Hereda", "Tipo Implementa usa"]);
  });

  it("R14: puts the folder, or the path of a repeated name, on a line of its own", () => {
    const shown = graph(
      [
        node("src/a.ts", { label: "a", groupId: "g:src" }),
        node("lib/a.ts", { label: "a", groupId: "g:lib" }),
        node("lib/b.ts", { label: "b", groupId: "g:lib" }),
      ],
      [],
      grouped.groups,
    );
    const { container } = render(<DiagramTable graph={shown} onOpen={() => {}} />);
    const below = [...container.querySelectorAll("li .block")].map((one) => one.textContent);
    expect(below).toEqual(["src/a.ts", "lib/a.ts", "En la carpeta lib"]);
  });

  it("R14: lists what is inside the boxes of a class diagram", () => {
    const classes: DiagramGraph = {
      ...graph(
        [
          node("s:Order", { label: "Order", type: "class", rows: ["total: number", "pay()"] }),
          node("s:Paid", { label: "Paid", type: "interface", rows: [] }),
        ],
        [edge(0, "s:Order", "s:Paid", { kind: "implements" })],
      ),
      kind: "classes",
    };
    render(<DiagramTable graph={classes} onOpen={() => {}} />);
    const inside = screen.getByRole("heading", { name: "Lo que hay dentro de las cajas" });
    const section = inside.parentElement as HTMLElement;
    expect(within(section).getByText("total: number, pay()")).toBeTruthy();
    expect(within(section).getAllByRole("listitem")).toHaveLength(1);
    expect(within(section).getByRole("link", { name: "Order" }).getAttribute("href")).toBe(
      routeHref({ symbol: "s:Order" }),
    );
  });

  it("R10: its links are real ones, and Ctrl and click are left to the browser", () => {
    const onOpen = vi.fn();
    render(<DiagramTable graph={graph([node("solo.ts")], [])} onOpen={onOpen} />);
    const link = screen.getByRole("link", { name: "solo.ts" });
    expect(link.getAttribute("href")).toBe(routeHref({ module: "solo.ts" }));
    expect(fireEvent.click(link)).toBe(false);
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(onOpen.mock.calls).toEqual([["solo.ts"]]);
  });
});

describe("canvas maths", () => {
  const size = { width: 800, height: 600 };

  it("R4: fits the whole diagram without going over 100 %", () => {
    expect(fitView({ x: 0, y: 0, width: 100, height: 100 }, size).k).toBe(1);
    expect(fitView({ x: 0, y: 0, width: 1552, height: 100 }, size).k).toBe(0.5);
  });

  it("R4: starts at 70 % on the busiest box when it would have to go lower", () => {
    const bounds = { x: 0, y: 0, width: 8000, height: 6000 };
    const focus = { x: 3000, y: 2000, width: 100, height: 50 };
    const view = startView(bounds, size, focus);
    expect(view.k).toBe(START_SCALE);
    expect(START_SCALE).toBe(0.7);
    const centre = viewCentre(view, size);
    expect(centre.x).toBeCloseTo(3050);
    expect(centre.y).toBeCloseTo(2025);
  });

  it("R4: leaves no gap on a side while there is drawing to fill it", () => {
    const bounds = { x: 0, y: 0, width: 8000, height: 6000 };
    const corner = startView(bounds, size, { x: 24, y: 24, width: 100, height: 50 });
    expect([corner.x, corner.y]).toEqual([12, 12]);
    const far = startView(bounds, size, { x: 7876, y: 5926, width: 100, height: 50 });
    expect(far.x + 8000 * far.k).toBeCloseTo(788);
    expect(far.y + 6000 * far.k).toBeCloseTo(588);
  });

  it("R4: centres the side that does fit", () => {
    const bounds = { x: 0, y: 0, width: 8000, height: 100 };
    const view = startView(bounds, size, { x: 24, y: 24, width: 100, height: 50 });
    expect(view.x).toBe(12);
    expect(view.y + 50 * view.k).toBeCloseTo(300);
  });

  it("R5: zooms towards the pointer, between 10 % and 400 %", () => {
    const view = { k: 1, x: 10, y: 20 };
    const at = { x: 300, y: 200 };
    const next = zoomAt(view, 2, at);
    expect((at.x - next.x) / next.k).toBeCloseTo((at.x - view.x) / view.k);
    expect(zoomAt(view, 100, at).k).toBe(4);
    expect(zoomAt(view, 0.001, at).k).toBe(0.1);
  });

  it("R11: reveals any box entirely, zooming out if it does not fit", async () => {
    const coordinate = fc.integer({ min: -5000, max: 5000 });
    await fc.assert(
      fc.property(
        coordinate,
        coordinate,
        fc.integer({ min: 10, max: 2000 }),
        fc.double({ min: 0.1, max: 4, noNaN: true }),
        (x, y, width, k) => {
          const rect = { x, y, width, height: 80 };
          const view = revealView({ k, x: 0, y: 0 }, rect, size);
          expect(rect.x * view.k + view.x).toBeGreaterThanOrEqual(11.99);
          expect((rect.x + width) * view.k + view.x).toBeLessThanOrEqual(788.01);
          expect(rect.y * view.k + view.y).toBeGreaterThanOrEqual(11.99);
          expect((rect.y + 80) * view.k + view.y).toBeLessThanOrEqual(588.01);
        },
      ),
    );
  });

  it("never lets the diagram leave the canvas", () => {
    const bounds = { x: 0, y: 0, width: 500, height: 500 };
    const lost = clampView({ k: 1, x: 100_000, y: -100_000 }, bounds, size);
    expect(lost.x).toBeLessThan(800);
    expect(lost.y).toBeGreaterThan(-500);
  });

  it("R9: goes to the nearest box in a direction", () => {
    const at = (x: number, y: number) => ({ x, y, width: 10, height: 10 });
    const rects = [at(0, 0), at(100, 0), at(0, 100), at(60, 90)];
    const all = rects.map((_, i) => i);
    expect(nearest(rects, 0, "ArrowRight", all)).toBe(1);
    expect(nearest(rects, 0, "ArrowDown", all)).toBe(2);
    expect(nearest(rects, 0, "ArrowLeft", all)).toBeNull();
    expect(readingOrder(rects)).toEqual([0, 1, 3, 2]);
  });
});
