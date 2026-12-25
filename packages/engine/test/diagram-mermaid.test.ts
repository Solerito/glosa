// R12 a R15 de la 2.7: lo que sale, leído por `mermaid` 13 en modo estricto.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type DiagramGraph, fitLabel, renderMermaid } from "../src";
import { BOX_TYPES } from "../src/generators/diagrams/texts";
import { edge, graph, graphs, HOSTILE, hostileText, node } from "./diagram-graphs";
import { type Read, readMermaid } from "./mermaid-judge";

const shownName = (label: string) => fitLabel(label) || "(sin nombre)";

/** Lo que tendría que leerse de cada caja, calculado aparte de quien lo escribe. */
function expectedBoxes(drawn: DiagramGraph, withRows: boolean) {
  const names = drawn.nodes.map(({ label }) => shownName(label));
  const boxes = drawn.nodes.map((box, i) => {
    const name = names[i] as string;
    const isRepeated = names.indexOf(name) !== names.lastIndexOf(name);
    const path = isRepeated && box.path !== null && box.path !== box.label ? box.path : null;
    const parts = [
      name,
      ...(path === null || fitLabel(path) === "" ? [] : [fitLabel(path)]),
      ...(box.type === "folder" ? [`Carpeta · ${box.weight} dentro`] : []),
    ];
    const rows = withRows ? box.rows.map(fitLabel).filter(Boolean) : [];
    const isPlain = drawn.kind !== "classes" || box.type === "class" || box.type === "folder";
    return { title: parts.join(" · "), rows, notes: isPlain ? [] : [BOX_TYPES[box.type]] };
  });
  // Las que se leerían igual van numeradas.
  const views = boxes.map((box) => JSON.stringify(box));
  return boxes.map(({ title, rows, notes }, i) => {
    const same = views.flatMap((view, at) => (view === views[i] ? [at] : []));
    const text = same.length < 2 ? title : `${title} · n.º ${same.indexOf(i) + 1}`;
    // En un diagrama de flujo las filas van detrás del nombre.
    const isFlow = drawn.kind !== "classes" && drawn.kind !== "entities";
    return isFlow
      ? { id: `n${i + 1}`, text: [text, ...rows].join(" · "), rows: [], notes }
      : { id: `n${i + 1}`, text, rows, notes };
  });
}

function lineText(drawn: DiagramGraph, line: DiagramGraph["edges"][number]): string {
  const words: Record<string, string> = { implements: "implementa", instantiates: "crea" };
  const own = line.label === null ? (words[line.kind] ?? "") : fitLabel(line.label);
  const text = [own, line.weight > 1 ? `×${line.weight}` : ""].filter(Boolean).join(" ");
  const isDoubtful = drawn.kind === "classes" && line.confidence === "ambiguous";
  return [text, isDoubtful ? "posible" : ""].filter(Boolean).join(" ");
}

/** Mermaid quita los espacios de los extremos. */
const tidy = (text: string) => text.trim();

/** Las mismas cajas, filas, grupos y líneas que el grafo, con los identificadores propios. */
function expectSameShape(drawn: DiagramGraph, read: Read, withRows = true): void {
  const ids = new Map(drawn.nodes.map(({ id }, i) => [id, `n${i + 1}`]));
  const boxes = expectedBoxes(drawn, withRows);
  expect(
    read.boxes.map(({ id, text, rows, notes }) => ({
      id,
      text: tidy(text),
      rows: rows.map(tidy),
      notes,
    })),
  ).toEqual(boxes.map((box) => ({ ...box, text: tidy(box.text), rows: box.rows.map(tidy) })));

  const lines = drawn.edges.flatMap((line) => {
    const [from, to] = [ids.get(line.from), ids.get(line.to)];
    return from && to ? [`${from} ${to} ${tidy(lineText(drawn, line))}`] : [];
  });
  expect(read.lines.map(({ from, to, text }) => `${from} ${to} ${tidy(text)}`).sort()).toEqual(
    lines.sort(),
  );

  const isFlow = drawn.kind !== "classes" && drawn.kind !== "entities";
  const open = isFlow ? drawn.groups.filter(({ collapsed }) => !collapsed) : [];
  const groups = open.map(({ id, label }) => ({
    text: tidy(shownName(label)),
    inside: drawn.nodes.flatMap((box) => (box.groupId === id ? [ids.get(box.id) as string] : [])),
  }));
  const sorted = (some: { text: string; inside: string[] }[]) =>
    some.map(({ text, inside }) => `${tidy(text)}: ${[...inside].sort()}`).sort();
  const onlyBoxes = read.groups.map(({ text, inside }) => ({
    text,
    inside: inside.filter((one) => one.startsWith("n")),
  }));
  expect(sorted(onlyBoxes)).toEqual(sorted(groups));
  expect(read.extras).toEqual([]);
}

const TYPES = {
  dependencies: "flowchart-v2",
  calls: "flowchart-v2",
  architecture: "flowchart-v2",
  classes: "classDiagram",
  entities: "er",
} as const;

const kinds = Object.keys(TYPES) as (keyof typeof TYPES)[];

describe("Mermaid", () => {
  it.each(kinds)("R12: %s", async (kind) => {
    const drawn = graph({
      kind,
      nodes: [node("a"), node("b")],
      edges: [edge("a", "b", { kind: kind === "classes" ? "extends" : "imports" })],
    });
    const read = await readMermaid(renderMermaid(drawn));
    expect(read.type).toBe(TYPES[kind]);
    expectSameShape(drawn, read);
  });

  it("escribe los grupos, unos dentro de otros, y una caja dice dónde está si otra se llama igual", async () => {
    const drawn = graph({
      nodes: [
        node("m:a/index", { label: "index", path: "a/index.ts", groupId: "g:a" }),
        node("m:a/b/index", { label: "index", path: "a/b/index.ts", groupId: "g:a/b" }),
        node("g:c", { label: "c", type: "folder", path: "c", weight: 4 }),
      ],
      groups: [
        { id: "g:a", label: "a", collapsed: false },
        { id: "g:a/b", label: "a/b", collapsed: false },
        { id: "g:c", label: "c", collapsed: true },
      ],
    });
    const read = await readMermaid(renderMermaid(drawn));
    expect(read.boxes.map(({ text }) => text)).toEqual([
      "index · a/index.ts",
      "index · a/b/index.ts",
      "c · Carpeta · 4 dentro",
    ]);
    const inner = read.groups.find(({ text }) => text === "a/b");
    const outer = read.groups.find(({ text }) => text === "a");
    expect(inner?.inside).toEqual(["n2"]);
    expect(outer?.inside).toHaveLength(2);
    expect(outer?.inside).toContain("n1");
    expect(read.groups).toHaveLength(2);
  });

  it("R10 en Mermaid: lo posible discontinuo, el ciclo grueso y cuántas representa", async () => {
    const drawn = graph({
      nodes: [node("a"), node("b")],
      edges: [
        edge("a", "b", { inCycle: true, weight: 3 }),
        edge("b", "a", { confidence: "ambiguous" }),
      ],
    });
    const { lines } = await readMermaid(renderMermaid(drawn));
    expect(lines).toEqual([
      { from: "n1", to: "n2", text: "×3", dashed: false, thick: true },
      { from: "n2", to: "n1", text: "", dashed: true, thick: false },
    ]);
  });

  it("clases: qué es cada una, sus miembros y la herencia", async () => {
    const drawn = graph({
      kind: "classes",
      nodes: [
        node("a", { label: "Base<T>", type: "interface", rows: ["total(a: string): number"] }),
        node("b", { label: "Hija", type: "class", rows: ["#privado", "y 3 más"] }),
      ],
      edges: [
        edge("b", "a", { kind: "implements" }),
        edge("b", "a", { id: "x", kind: "extends", confidence: "ambiguous" }),
      ],
    });
    const read = await readMermaid(renderMermaid(drawn));
    expect(read.boxes).toEqual([
      { id: "n1", text: "Base<T>", notes: ["Interfaz"], rows: ["total(a: string): number"] },
      { id: "n2", text: "Hija", notes: [], rows: ["#privado", "y 3 más"] },
    ]);
    expect(read.lines).toEqual([
      { from: "n2", to: "n1", text: "implementa", dashed: true, thick: false },
      { from: "n2", to: "n1", text: "posible", dashed: true, thick: false },
    ]);
  });

  it("entidades: campos con sus claves, cardinalidad y campos de la relación", async () => {
    const rows = [
      "id: Int · PK",
      "userId: String · FK",
      "total: DECIMAL(10,2)",
      "nota: timestamp with time zone",
      "raro nombre: Int · PK, FK",
      "y 2 más",
    ];
    const drawn = graph({
      kind: "entities",
      nodes: [
        node("p", { label: "Post", type: "entity", rows }),
        node("u", { label: "User", type: "entity" }),
      ],
      edges: [edge("p", "u", { kind: "one-to-many", label: "userId" })],
    });
    const source = renderMermaid(drawn);
    // Los campos que Mermaid sabe leer van como tales, no como texto suelto.
    expect(source).toContain("Int id PK");
    expect(source).toContain("String userId FK");
    expect(source).toContain("DECIMAL(10,2) total");
    // Muchos en el origen, uno como mucho en el destino.
    expect(source).toContain("n1 }o--o| n2");
    const read = await readMermaid(source);
    expect(read.boxes[0]?.rows).toEqual([
      "id: Int · PK",
      "userId: String · FK",
      "total: DECIMAL(10,2)",
      "nota: timestamp with time zone",
      "raro nombre: Int · PK, FK",
      "y 2 más",
    ]);
    expect(read.lines).toEqual([
      { from: "n1", to: "n2", text: "userId", dashed: false, thick: false },
    ]);
  });

  it.each(kinds)("R14: en un %s, a partir de 500 líneas avisa", (kind) => {
    const make = (count: number) =>
      graph({
        kind,
        nodes: [node("a"), node("b")],
        edges: Array.from({ length: count }, (_, i) => edge("a", "b", { id: `e${i}` })),
      });
    expect(renderMermaid(make(499))).not.toContain("500 líneas");
    expect(renderMermaid(make(500))).toMatch(/^ *%% .*500 líneas/m);
  });

  it("un campo que empieza como una clave no rompe la tabla", async () => {
    const rows = ["a: fk-", "PK.x: Int", "uk: Int", "fk_id: Int · FK", "a: b-fk", "TB: direction"];
    const drawn = graph({ kind: "entities", nodes: [node("a", { type: "entity", rows })] });
    const read = await readMermaid(renderMermaid(drawn));
    expect(read.boxes[0]?.rows).toEqual(rows);
  });

  it.each(kinds)(
    "R13: en un %s, ningún «direction» del proyecto cambia el sentido",
    async (kind) => {
      for (const word of [
        "direction TD",
        "redirection  RL x",
        "a direction\tBT",
        "direction LRx",
      ]) {
        const drawn = graph({
          kind,
          nodes: [node("a", { label: word, rows: [word], groupId: "g:x" }), node("b")],
          groups: [{ id: "g:x", label: word, collapsed: false }],
          edges: [edge("a", "b", { label: kind === "entities" ? word : null })],
        });
        expectSameShape(drawn, await readMermaid(renderMermaid(drawn)));
      }
    },
  );

  it("el texto largo de una línea se corta una sola vez, como en el SVG", async () => {
    const label = "é".repeat(200);
    const drawn = graph({
      kind: "entities",
      nodes: [node("a"), node("b")],
      edges: [edge("a", "b", { kind: "one-to-one", label, weight: 2 })],
    });
    const { lines } = await readMermaid(renderMermaid(drawn));
    expect(lines[0]?.text).toBe(`${fitLabel(label)} ×2`);
  });

  it.each(kinds)("un %s vacío es válido y lo dice", async (kind) => {
    const source = renderMermaid(graph({ kind }));
    const read = await readMermaid(source);
    expect(read.type).toBe(TYPES[kind]);
    expect(read.boxes).toEqual([]);
    expect(read.title).toBe("El diagrama está vacío.");
  });

  it("R15: lo omitido sale como comentario", async () => {
    for (const kind of kinds) {
      const drawn = graph({ kind, nodes: [node("a")], omitted: { nodes: 4, edges: 7 } });
      const source = renderMermaid(drawn);
      expect(source).toMatch(/^ *%% No se muestran 4 cajas ni 7 líneas\.$/m);
      expectSameShape(drawn, await readMermaid(source));
    }
    expect(renderMermaid(graph({ nodes: [node("a")] }))).not.toContain("%%");
  });

  it.each(kinds)("R13: en un %s, cada nombre hostil se lee como está", async (kind) => {
    for (const hostile of HOSTILE) {
      const drawn = graph({
        kind,
        nodes: [
          node("a", { label: hostile, rows: [hostile], path: hostile, groupId: "g:x" }),
          node(hostile || "b", { label: hostile, path: `otra/${hostile}`, type: "enum" }),
        ],
        groups: [{ id: "g:x", label: hostile, collapsed: false }],
        edges: [
          edge("a", hostile || "b", {
            kind: kind === "classes" ? "extends" : "calls",
            label: kind === "entities" ? hostile : null,
          }),
        ],
      });
      const source = renderMermaid(drawn);
      expectSameShape(drawn, await readMermaid(source));
      // Ni HTML, ni directivas, ni comentarios que no sean nuestros.
      const ours = source.replace(/<<\p{L}+>>|<\|/gu, "");
      expect(ours).not.toContain("<");
      expect(ours).not.toContain("%%{");
    }
  });

  it("R14: lee todo lo que sale de grafos al azar, con las mismas cajas y líneas", async () => {
    await fc.assert(
      fc.asyncProperty(graphs({ text: hostileText }), async (drawn) => {
        expectSameShape(drawn, await readMermaid(renderMermaid(drawn)));
      }),
      { numRuns: 300 },
    );
  });

  it("si no cabe en el límite de Mermaid, quita las filas y lo dice", async () => {
    const drawn = graph({
      kind: "classes",
      nodes: Array.from({ length: 150 }, (_, i) =>
        node(`${i}`, {
          label: `Clase${i}`,
          type: "class",
          rows: Array.from({ length: 12 }, (_, at) => `metodo${at}(argumento: string): void`),
        }),
      ),
      edges: Array.from({ length: 400 }, (_, i) =>
        edge(`${i % 150}`, `${(i * 7 + 1) % 150}`, { id: `e${i}`, kind: "extends" }),
      ),
    });
    const source = renderMermaid(drawn);
    expect(source.length).toBeLessThanOrEqual(50_000);
    expect(source).toContain("%% Sin las filas de las cajas");
    const read = await readMermaid(source);
    expectSameShape(drawn, read, false);
    expect(read.boxes.every(({ rows }) => rows.length === 0)).toBe(true);
  });

  it("si ni así cabe, acorta los nombres", async () => {
    const drawn = graph({
      nodes: Array.from({ length: 150 }, (_, i) =>
        node(`${i}`, { label: "@".repeat(100), path: "%".repeat(100) }),
      ),
      edges: Array.from({ length: 400 }, (_, i) =>
        edge(`${i % 150}`, `${(i * 7 + 1) % 150}`, { id: `e${i}` }),
      ),
    });
    const source = renderMermaid(drawn);
    expect(source.length).toBeLessThanOrEqual(50_000);
    expect(source).toContain("%% Nombres acortados");
    const read = await readMermaid(source);
    expect([read.boxes.length, read.lines.length]).toEqual([150, 400]);
  });

  it("con miles de líneas no cabe de ninguna forma: sale entero y lo avisa", () => {
    const nodes = Array.from({ length: 150 }, (_, i) => node(`${i}`));
    const edges = nodes.flatMap(({ id }) =>
      nodes.map((other) => edge(id, other.id, { id: `${id}>${other.id}` })),
    );
    const source = renderMermaid(graph({ nodes, edges }));
    expect(source).toContain("%% Supera el límite");
    expect(source.match(/-->/g)).toHaveLength(150 * 150);
  });

  it("el mismo grafo da el mismo texto", async () => {
    await fc.assert(
      fc.property(graphs(), (drawn) => {
        expect(renderMermaid(drawn)).toBe(renderMermaid(structuredClone(drawn)));
      }),
      { numRuns: 100 },
    );
  });
});
