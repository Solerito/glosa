// El contrato `diagramScene` de la 2.7: todo lo que se pinta, sin colores ni marcado, y con el `id`
// de cada caja, línea y grupo para que el lienzo ponga en ellos el foco y los clics.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type DiagramGraph,
  type DiagramScene,
  diagramScene,
  fitLabel,
  layoutDiagram,
  renderMermaid,
  renderSvg,
} from "../src";
import { edge, graph, graphs, hostileText, node } from "./diagram-graphs";
import { readMermaid } from "./mermaid-judge";
import { every, parseXml } from "./xml";

const sceneOf = (drawn: DiagramGraph) => diagramScene(drawn, layoutDiagram(drawn));

const drawn = graph({
  kind: "classes",
  nodes: [
    node("a", { label: "Base", type: "class", rows: ["total(): number"], groupId: "g:src" }),
    node("b", { label: "Hija", type: "class", groupId: "g:src" }),
    node("c", { label: "Forma", type: "interface" }),
  ],
  groups: [{ id: "g:src", label: "src", collapsed: false }],
  edges: [
    edge("b", "a", { id: "hereda", kind: "extends", inCycle: true }),
    edge("b", "c", { id: "usa", kind: "implements", confidence: "ambiguous" }),
    edge("b", "no-está", { id: "al-aire" }),
  ],
});

const inside = (
  rect: { x: number; y: number; width: number; height: number },
  { x, y }: { x: number; y: number },
) => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;

describe("diagramScene", () => {
  it("las cajas, con su sitio, cada texto con su papel y la raya de las filas", () => {
    const layout = layoutDiagram(drawn);
    const scene = diagramScene(drawn, layout);
    expect(scene.nodes.map(({ id, x, y, width, height }) => ({ id, x, y, width, height }))).toEqual(
      layout.nodes,
    );
    const [base, child] = scene.nodes;
    expect(base?.texts.map(({ role, text, size }) => [role, text, size])).toEqual([
      ["type", "Clase", 11],
      ["name", "Base", 13],
      ["row", "total(): number", 12],
    ]);
    for (const box of scene.nodes) {
      for (const one of box.texts) expect(inside(box, one)).toBe(true);
    }
    expect(base?.full).toEqual(["Base", "total(): number"]);
    // La raya va entre el nombre y la primera fila.
    const [, name, row] = base?.texts ?? [];
    expect(base?.divider?.y).toBeGreaterThan(name?.y ?? 0);
    expect(base?.divider?.y).toBeLessThan(row?.y ?? 0);
    expect(base?.divider?.width).toBe(base?.width);
    expect(child?.divider).toBeNull();
  });

  it("los grupos, con su nombre y dónde va", () => {
    const [group, ...rest] = sceneOf(drawn).groups;
    expect(rest).toEqual([]);
    expect(group?.id).toBe("g:src");
    expect(group?.label.text).toBe("src");
    expect(inside(group as NonNullable<typeof group>, group?.label ?? { x: -1, y: -1 })).toBe(true);
  });

  it("las líneas que se pintan, con su recorrido, sus puntas, sus señales y su texto", () => {
    const [extends_, implements_, ...rest] = sceneOf(drawn).edges;
    expect(rest).toEqual([]);
    expect(extends_).toMatchObject({
      id: "hereda",
      inCycle: true,
      possible: false,
      start: null,
      end: { kind: "triangle" },
      label: null,
    });
    expect(extends_?.d).toMatch(/^M[\d. -]+( L[\d. -]+)+$/);
    expect(extends_?.end.d).toMatch(/^M.+Z$/);
    expect(implements_).toMatchObject({ id: "usa", inCycle: false, possible: true });
    const label = implements_?.label;
    expect(label?.text).toBe("implementa");
    // El texto de una línea va centrado en `x`.
    expect((label?.box.x ?? 0) + (label?.box.width ?? 0) / 2).toBeCloseTo(label?.x ?? -1);

    const tables = graph({
      kind: "entities",
      nodes: [node("p"), node("u")],
      edges: [edge("p", "u", { kind: "one-to-many" })],
    });
    const [relation] = sceneOf(tables).edges;
    expect([relation?.start?.kind, relation?.end.kind]).toEqual(["many", "one"]);
  });

  it("la leyenda, con la muestra de cada trazo", () => {
    const { legend } = sceneOf(drawn);
    expect(
      legend.map(({ text, sample }) => [text.text, sample?.possible, sample?.inCycle]),
    ).toEqual([
      ["hereda o implementa", false, false],
      ["posible", true, false],
      ["en un ciclo", false, true],
    ]);
  });

  it("no lleva colores ni marcado, y el SVG pinta lo que dice", async () => {
    await fc.assert(
      fc.property(graphs({ text: hostileText }), (some) => {
        const layout = layoutDiagram(some);
        const scene: DiagramScene = diagramScene(some, layout);
        expect(Object.keys(scene).sort()).toEqual(
          ["edges", "groups", "height", "legend", "nodes", "width", "x"].sort(),
        );
        const svg = parseXml(renderSvg(some, layout, { theme: "light", title: "t" }));
        expect(svg.attributes.get("viewBox")).toBe(
          `${Math.round(scene.x * 100) / 100} 0 ${scene.width} ${scene.height}`,
        );
        const shown = [
          ...scene.groups.map(({ label }) => label),
          ...scene.nodes.flatMap(({ texts }) => texts),
          ...scene.edges.flatMap(({ label }) => (label ? [label] : [])),
          ...scene.legend.map(({ text }) => text),
        ].map(({ text }) => text);
        const painted = every(svg).filter(({ name }) => name === "text");
        expect(painted.map(({ text }) => text).sort()).toEqual(shown.sort());
      }),
      { numRuns: 200 },
    );
  });
});

describe("R2: que se vea qué es cada caja", () => {
  /** Lo que mide de verdad cada signo en Chromium, en partes del tamaño de la letra. */
  it.each([
    ["😀", 1.37],
    ["﷽", 6.66],
    ["⸻", 3],
    ["𒐫", 4.64],
  ])("un nombre de muchos %s cabe en su caja", (sign, em) => {
    const label = sign.repeat(60);
    const [box] = sceneOf(graph({ nodes: [node("a", { label })] })).nodes;
    const shown = [...fitLabel(label)].filter((one) => one === sign).length;
    expect(shown).toBeGreaterThan(0);
    expect((box?.width ?? 0) - 20).toBeGreaterThanOrEqual(shown * em * 13);
  });

  it("y en el SVG, lo que aun así no quepa se recorta a su caja", () => {
    const name = "\u0BF5".repeat(60);
    const drawn = graph({ nodes: [node("a", { label: name, rows: ["x: Int"] })] });
    const layout = layoutDiagram(drawn);
    const svg = parseXml(renderSvg(drawn, layout, { theme: "light", title: "t" }));
    const [, clip, ...rest] = every(svg).filter((one) => one.name === "svg");
    expect(rest).toEqual([]);
    const [{ x, y, width, height }] = layout.nodes as [(typeof layout.nodes)[number]];
    expect(Object.fromEntries(clip?.attributes ?? [])).toEqual({
      x: String(x),
      y: String(y),
      width: String(width),
      height: String(height),
      viewBox: `${x} ${y} ${width} ${height}`,
    });
    const inside = every(clip as NonNullable<typeof clip>).filter((one) => one.name === "text");
    expect(inside).toHaveLength(3);
  });

  const long = (middle: string) =>
    `packages/${"a".repeat(60)}/${middle}/${"b".repeat(60)}/index.ts`;
  const twins = graph({
    nodes: [
      node("1", { label: "index", path: long("uno") }),
      node("2", { label: "index", path: long("dos") }),
      node("3", { label: "index", path: "lib/index.ts" }),
      node("4", { label: "otro", path: "lib/otro.ts" }),
    ],
  });

  it("dos cajas que se leerían igual, porque lo que las distingue se ha cortado, van numeradas", () => {
    const shown = sceneOf(twins).nodes.map(({ texts }) => texts.map(({ text }) => text));
    expect(shown.map((lines) => lines[0])).toEqual([
      "Módulo · n.º 1",
      "Módulo · n.º 2",
      "Módulo",
      "Módulo",
    ]);
    expect(shown[0]?.slice(1)).toEqual(shown[1]?.slice(1));
  });

  it("y en Mermaid también", async () => {
    const read = await readMermaid(renderMermaid(twins));
    const names = read.boxes.map(({ text }) => text);
    expect(new Set(names).size).toBe(4);
    expect(names[0]?.endsWith(" · n.º 1")).toBe(true);
    expect(names[1]?.endsWith(" · n.º 2")).toBe(true);
    expect(names[3]).toBe("otro");
  });
});
