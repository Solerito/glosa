// Pruebas de límite de la 2.7, salidas de la especificación. El juez de la colocación es propio:
// no usa nada del motor ni las ayudas de las otras pruebas.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type DiagramGraph,
  type DiagramLayout,
  layoutDiagram,
  renderMermaid,
  renderSvg,
} from "../src";
import { readMermaid } from "./mermaid-judge";
import { every, parseXml } from "./xml";

type Node = DiagramGraph["nodes"][number];
type Edge = DiagramGraph["edges"][number];
type Rect = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

const node = (id: string, rest: Partial<Node> = {}): Node => ({
  id,
  label: id,
  rows: [],
  groupId: null,
  ref: null,
  weight: 1,
  type: "module",
  path: null,
  ...rest,
});
const edge = (id: string, from: string, to: string, rest: Partial<Edge> = {}): Edge => ({
  id,
  from,
  to,
  kind: "imports",
  confidence: "exact",
  inCycle: false,
  weight: 1,
  label: null,
  ...rest,
});
const graph = (rest: Partial<DiagramGraph> = {}): DiagramGraph => ({
  kind: "dependencies",
  nodes: [],
  groups: [],
  edges: [],
  omitted: { nodes: 0, edges: 0 },
  ...rest,
});

// --- Juez de R1, R3 y R4 ---

const EPS = 0.05;
const overlaps = (a: Rect, b: Rect) =>
  a.x + EPS < b.x + b.width &&
  b.x + EPS < a.x + a.width &&
  a.y + EPS < b.y + b.height &&
  b.y + EPS < a.y + a.height;
const holds = (outer: Rect, inner: Rect) =>
  outer.x <= inner.x + EPS &&
  outer.y <= inner.y + EPS &&
  inner.x + inner.width <= outer.x + outer.width + EPS &&
  inner.y + inner.height <= outer.y + outer.height + EPS;
const touches = (r: Rect, p: Point) => {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.width));
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.height));
  const toSide = Math.min(p.x - r.x, r.x + r.width - p.x, p.y - r.y, r.y + r.height - p.y);
  return dx <= EPS && dy <= EPS && toSide <= EPS;
};
/** El grupo `inner` está dentro de `outer`, según su ruta. */
const under = (outer: string, inner: string) => inner.startsWith(`${outer}/`);

/** Todo lo que no cumple R1, R3 o R4. */
function faults(g: DiagramGraph, layout: DiagramLayout): string[] {
  const out: string[] = [];
  const short = (id: string) => (id.length > 30 ? `${id.slice(0, 27)}…` : id);
  const numbers = [layout.width, layout.height];
  for (const r of [...layout.nodes, ...layout.groups]) numbers.push(r.x, r.y, r.width, r.height);
  for (const e of layout.edges) for (const p of e.points) numbers.push(p.x, p.y);
  if (!numbers.every(Number.isFinite)) out.push("un número no es finito");

  const open = g.groups.filter((group) => !group.collapsed);
  const boxes = new Map(layout.nodes.map((n) => [n.id, n]));
  if (layout.nodes.length !== g.nodes.length || g.nodes.some((n) => !boxes.has(n.id)))
    out.push("faltan o sobran cajas");
  if (layout.groups.map((f) => f.id).join("\0") !== open.map((f) => f.id).join("\0"))
    out.push("los grupos no son los abiertos");
  const canvas = { x: 0, y: 0, width: layout.width, height: layout.height };
  for (const r of [...layout.nodes, ...layout.groups]) {
    if (!(r.width > 0 && r.height > 0)) out.push(`${short(r.id)} sin tamaño`);
    if (!holds(canvas, r)) out.push(`${short(r.id)} fuera del lienzo`);
  }
  for (const [i, a] of layout.nodes.entries()) {
    for (const b of layout.nodes.slice(i + 1))
      if (overlaps(a, b)) out.push(`${short(a.id)} pisa ${short(b.id)}`);
    const own = g.nodes[i]?.groupId ?? null;
    for (const frame of layout.groups) {
      const isMine = own !== null && (frame.id === own || under(frame.id, own));
      if (isMine && !holds(frame, a)) out.push(`${short(a.id)} fuera de su grupo`);
      if (!isMine && overlaps(frame, a)) out.push(`${short(a.id)} dentro de un grupo ajeno`);
    }
  }
  for (const [i, a] of layout.groups.entries()) {
    for (const b of layout.groups.slice(i + 1)) {
      if (under(a.id, b.id)) {
        if (!holds(a, b)) out.push(`${short(b.id)} se sale de ${short(a.id)}`);
      } else if (under(b.id, a.id)) {
        if (!holds(b, a)) out.push(`${short(a.id)} se sale de ${short(b.id)}`);
      } else if (overlaps(a, b)) out.push(`grupos ${short(a.id)} y ${short(b.id)} se pisan`);
    }
  }
  const drawable = g.edges.filter((e) => boxes.has(e.from) && boxes.has(e.to));
  if (layout.edges.map((e) => e.id).join("\0") !== drawable.map((e) => e.id).join("\0"))
    out.push("las líneas no son las que se pueden pintar");
  for (const [i, { points }] of layout.edges.entries()) {
    const e = drawable[i];
    if (!e) continue;
    if (points.length < 2) out.push(`${short(e.id)} con menos de dos puntos`);
    if (points.some((p) => p.x < 0 || p.y < 0 || p.x > layout.width || p.y > layout.height))
      out.push(`${short(e.id)} se sale del lienzo`);
    const [first, last] = [points[0], points.at(-1)];
    if (!first || !touches(boxes.get(e.from) as Rect, first)) out.push(`${short(e.id)}: origen`);
    if (!last || !touches(boxes.get(e.to) as Rect, last)) out.push(`${short(e.id)}: destino`);
  }
  return out;
}

// --- Grafos raros, escritos directamente (no salen de `assemble`) ---

const LONG = "p".repeat(20_000);
const GROUPS = [
  "g:a",
  "g:ab",
  "g:a-b",
  "g:a b",
  "g:a/b",
  "g:a/b/c",
  "g:a/b/c/d",
  "g:a/b/c/d/e",
  "g:x/y",
  "g:__proto__",
  "g:__proto__/constructor",
  `g:${LONG}`,
  `g:${LONG}/q`,
  "docker",
];
const IDS = ["__proto__", "constructor", "toString", "hasOwnProperty", "", " ", "g:a", "n0", "e0"];
const KINDS = ["dependencies", "classes", "calls", "entities", "architecture"] as const;

const weird: fc.Arbitrary<DiagramGraph> = fc
  .record({
    kind: fc.constantFrom(...KINDS),
    groups: fc.uniqueArray(
      fc.record({ id: fc.constantFrom(...GROUPS), collapsed: fc.boolean(), long: fc.boolean() }),
      { selector: (group) => group.id, maxLength: 10 },
    ),
    ids: fc.uniqueArray(
      fc.oneof(
        fc.constantFrom(...IDS),
        fc.nat({ max: 40 }).map((i) => `m${i}`),
        fc.nat({ max: 3 }).map((i) => `${LONG}${i}`),
      ),
      { maxLength: 18 },
    ),
    boxes: fc.array(
      fc.record({
        group: fc.option(fc.nat({ max: 20 })),
        label: fc.constantFrom("a", "", "W".repeat(1000), "x\ny", "👨‍👩‍👧‍👦".repeat(40)),
        rows: fc.array(fc.constantFrom("", "f(): void", "W".repeat(200)), { maxLength: 8 }),
      }),
      { minLength: 18, maxLength: 18 },
    ),
    lines: fc.array(
      fc.record({
        from: fc.nat({ max: 19 }),
        to: fc.nat({ max: 19 }),
        loop: fc.boolean(),
        label: fc.constantFrom(null, "", " ", "campo", "W".repeat(300)),
        weight: fc.integer({ min: 1, max: 100_000 }),
        inCycle: fc.boolean(),
        confidence: fc.constantFrom("exact" as const, "ambiguous" as const),
      }),
      { maxLength: 60 },
    ),
  })
  .map(({ kind, groups, ids, boxes, lines }) => {
    const open = groups.filter((group) => !group.collapsed);
    const closed = groups.filter((group) => group.collapsed);
    const nodes = ids.map((id, i) => {
      const { group, label, rows } = boxes[i] as (typeof boxes)[number];
      const into = group === null || open.length === 0 ? null : open[group % open.length];
      return node(id, { label, rows, groupId: into?.id ?? null });
    });
    // Un grupo cerrado es además una caja, dentro del abierto que lo contenga.
    for (const { id } of closed) {
      if (nodes.some((n) => n.id === id)) continue;
      const parent = open
        .filter((group) => under(group.id, id))
        .sort((a, b) => b.id.length - a.id.length)[0];
      nodes.push(node(id, { type: "folder", groupId: parent?.id ?? null }));
    }
    const pick = (i: number) =>
      i === 19 ? "no-está" : (nodes[i % (nodes.length || 1)]?.id ?? "x");
    return graph({
      kind,
      nodes,
      groups: groups.map(({ id, collapsed, long }) => ({
        id,
        label: long ? "g".repeat(500) : id.slice(0, 20),
        collapsed,
      })),
      edges: lines.map(({ from, to, loop, ...rest }, i) =>
        edge(`e${i}`, pick(from), pick(loop ? from : to), {
          label: rest.label,
          weight: rest.weight,
          inCycle: rest.inCycle,
          confidence: rest.confidence,
        }),
      ),
    });
  });

describe("colocación con grafos raros", () => {
  it("R1 R3 R4: grupos de 5 niveles, vacíos, cerrados, prefijos, bucles y líneas al aire", async () => {
    await fc.assert(
      fc.property(weird, (g) => {
        const before = JSON.stringify(g);
        expect(faults(g, layoutDiagram(g))).toEqual([]);
        expect(JSON.stringify(g), "no cambia el grafo").toBe(before);
      }),
      { numRuns: 500 },
    );
  }, 120_000);

  it("R5: el mismo grafo da las mismas posiciones aunque entre medias se coloquen otros", async () => {
    const some = await fc.sample(weird, { numRuns: 40, seed: 3 });
    const first = some.map((g) => JSON.stringify(layoutDiagram(g)));
    const again = [...some].reverse().map((g) => JSON.stringify(layoutDiagram(structuredClone(g))));
    expect(again.reverse()).toEqual(first);
  });

  it("R3: grupos abiertos sin ninguna caja, y un grupo cuyo nombre es prefijo de otro", () => {
    const g = graph({
      nodes: [node("1", { groupId: "g:ab" }), node("2", { groupId: "g:a/b/c/d/e" })],
      groups: ["g:ab", "g:a", "g:a/b/c/d/e", "g:a/b", "g:vacío", "g:a/vacío"].map((id) => ({
        id,
        label: id,
        collapsed: false,
      })),
      edges: [edge("x", "1", "2"), edge("y", "2", "1"), edge("z", "2", "2")],
    });
    expect(faults(g, layoutDiagram(g))).toEqual([]);
  });

  it("R4: 60 líneas de una caja a sí misma y 60 dobles entre dos", () => {
    const g = graph({
      nodes: [node("a"), node("b")],
      edges: [
        ...Array.from({ length: 60 }, (_, i) => edge(`l${i}`, "a", "a", { weight: 2 })),
        ...Array.from({ length: 60 }, (_, i) =>
          edge(`d${i}`, i % 2 ? "a" : "b", i % 2 ? "b" : "a"),
        ),
      ],
    });
    expect(faults(g, layoutDiagram(g))).toEqual([]);
  });

  it.each([1000, 1001, 1002, 1500, 2500])(
    "R6: justo alrededor del tope, %i líneas",
    (count) => {
      const nodes = Array.from({ length: 60 }, (_, i) =>
        node(`${i}`, { groupId: i % 3 === 0 ? null : `g:p${i % 3}` }),
      );
      const g = graph({
        nodes,
        groups: [1, 2].map((i) => ({ id: `g:p${i}`, label: `p${i}`, collapsed: false })),
        edges: Array.from({ length: count }, (_, i) =>
          edge(`${i}`, `${(i * 13) % 60}`, `${(i * 7 + 1 + Math.floor(i / 60)) % 60}`),
        ),
      });
      expect(faults(g, layoutDiagram(g))).toEqual([]);
    },
    60_000,
  );
});

// --- SVG ---

describe("SVG con grafos raros", () => {
  it("R10 R11: XML válido, todo dentro del viewBox y leyenda y omitidos verdaderos", async () => {
    const omitted = fc.record({ nodes: fc.nat({ max: 999 }), edges: fc.nat({ max: 999 }) });
    await fc.assert(
      fc.property(weird, omitted, fc.constantFrom("light", "dark"), (base, left, theme) => {
        // Las líneas a cajas que no están tienen su propia prueba, más abajo.
        const ids = new Set(base.nodes.map((n) => n.id));
        const edges = base.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
        const g = { ...base, edges, omitted: left };
        const layout = layoutDiagram(g);
        const root = parseXml(renderSvg(g, layout, { theme: theme as "light", title: "t" }));
        const [x, y, width, height] = (root.attributes.get("viewBox") ?? "").split(" ").map(Number);
        const view = {
          x: x as number,
          y: y as number,
          width: width as number,
          height: height as number,
        };
        const all = every(root);
        for (const item of all) {
          const get = (name: string) => Number(item.attributes.get(name));
          if (item.name === "rect") {
            const rect = { x: get("x"), y: get("y"), width: get("width"), height: get("height") };
            expect(holds(view, rect), `rect ${JSON.stringify(rect)}`).toBe(true);
          }
          if (item.name === "text") {
            const at = { x: get("x"), y: get("y"), width: 0, height: 0 };
            expect(holds(view, at), `texto ${item.text.slice(0, 30)}`).toBe(true);
          }
        }
        const texts = all.filter((item) => item.name === "text").map((item) => item.text);
        const drawn = layout.edges.map((line) => g.edges.find((one) => one.id === line.id));
        expect(texts.includes("posible")).toBe(drawn.some((e) => e?.confidence === "ambiguous"));
        expect(texts.includes("en un ciclo")).toBe(drawn.some((e) => e?.inCycle));
        expect(texts.some((one) => one.startsWith("×N"))).toBe(
          drawn.some((e) => (e?.weight ?? 0) > 1),
        );
        const said = texts.filter((one) => one.startsWith("No se muestra"));
        expect(said).toHaveLength(left.nodes + left.edges > 0 ? 1 : 0);
        if (left.nodes > 0) expect(said[0]).toContain(`${left.nodes} caja`);
        if (left.edges > 0) expect(said[0]).toContain(`${left.edges} línea`);
      }),
      { numRuns: 200 },
    );
  }, 60_000);

  it("R10: la leyenda no explica señales de una línea que no se pinta", () => {
    const g = graph({
      nodes: [node("a")],
      edges: [edge("x", "a", "no-está", { inCycle: true, weight: 3, confidence: "ambiguous" })],
    });
    const all = every(parseXml(renderSvg(g, layoutDiagram(g), { theme: "light", title: "t" })));
    const texts = all.filter((item) => item.name === "text").map((item) => item.text);
    expect(texts).toEqual(["Módulo", "a"]);
  });

  it("R9 R10: contraste de texto y líneas sobre el fondo en los dos temas", () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((at) => {
        const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const g = graph({
      nodes: [node("a"), node("b")],
      edges: [edge("x", "a", "b", { inCycle: true }), edge("y", "b", "a")],
    });
    for (const theme of ["light", "dark"] as const) {
      const all = every(parseXml(renderSvg(g, layoutDiagram(g), { theme, title: "t" })));
      const fills = all.filter((e) => e.name === "rect").map((e) => e.attributes.get("fill") ?? "");
      const [paper] = fills as [string];
      const backs = fills.filter((fill) => fill.startsWith("#")).slice(0, 2);
      const inks = all.flatMap((e) =>
        e.name === "text" ? [e.attributes.get("fill") ?? ""] : [e.attributes.get("stroke") ?? ""],
      );
      for (const ink of new Set(inks.filter((one) => one.startsWith("#")))) {
        for (const back of [paper, ...backs.filter((one) => one !== inks[0])]) {
          if (ink === back) continue;
          const [a, b] = [luminance(ink), luminance(back)].sort((p, q) => q - p) as [
            number,
            number,
          ];
          expect((a + 0.05) / (b + 0.05), `${theme}: ${ink} sobre ${back}`).toBeGreaterThan(3);
        }
      }
    }
  });
});

// --- Mermaid ---

/** Palabras que algún analizador de Mermaid usa como orden. */
const RESERVED = [
  "accDescr",
  "accDescr {",
  "accTitle: x",
  "as",
  "bidirectional",
  "call",
  "callback",
  "class",
  "classDef",
  "classDiagram",
  "click",
  "cssClass",
  "default",
  "direction TB",
  "end",
  "erDiagram",
  "flowchart",
  "graph",
  "href",
  "identifying",
  "interpolate",
  "link",
  "linkStyle",
  "many",
  "many(0)",
  "many(1)",
  "namespace",
  "non-identifying",
  "note",
  "note for n1",
  "o",
  "only one",
  "one",
  "one or many",
  "one or zero",
  "optionally to",
  "or",
  "style",
  "subgraph",
  "title",
  "to",
  "u",
  "x",
  "zero or more",
  "0",
  "1",
  "1+",
  "0+",
  "PK",
  "FK",
  "UK",
  "PK, FK",
  "}",
  "{",
  "%% x",
  "---",
  "```",
  "`a`",
  "a~T~",
  "List<Map<K, V>>",
  "(a: string, b: (x) => void): Promise<[A, B]>",
  "~",
  "«x»",
  "—",
  "…",
  "·",
  "×",
  "/",
  "//",
  "/]",
  "_",
  "__init__",
  ".",
  "..",
  ",",
  "A·PK",
  "٤٥",
  "²",
  "Ⅻ",
  "ａ",
  "ǅ",
  "᠎",
  " ",
  "﻿x",
  "‍",
  "ﬁ",
  "ﬂ°°",
  "¶ß",
  "ﬂ°°40¶ß",
];
/** Tipos de columna que se ven en SQL y Prisma. */
const SQL_TYPES = [
  "Int",
  "String?",
  "String[]",
  "character varying(10)",
  "double precision",
  "numeric(10, 2)",
  "numeric(10,2)",
  'Unsupported("point")',
  "public.estado",
  "timestamp(3) with time zone",
  "int[][]",
  "año",
];

const rowsFor = (word: string) => [
  word,
  `${word}: Int`,
  `a: ${word}`,
  `${word}: ${word}`,
  `${word}: Int · PK`,
];

describe("Mermaid", () => {
  it.each(KINDS)("R13 R14: %s con palabras reservadas como nombre, fila y grupo", async (kind) => {
    const bad: string[] = [];
    for (const word of RESERVED) {
      const g = graph({
        kind,
        nodes: [
          node("a", { label: word, rows: rowsFor(word), type: "class", groupId: "g:x" }),
          node("b", { label: word, path: word, type: "enum" }),
        ],
        groups: [{ id: "g:x", label: word, collapsed: false }],
        edges: [
          edge("e", "a", "b", {
            kind: kind === "entities" ? "one-to-many" : kind === "classes" ? "extends" : "calls",
            label: kind === "entities" ? word : null,
          }),
        ],
      });
      try {
        const read = await readMermaid(renderMermaid(g));
        if (read.boxes.length !== 2 || read.lines.length !== 1 || read.extras.length > 0)
          bad.push(`${word}: ${read.boxes.length} cajas, ${read.lines.length} líneas`);
      } catch (error) {
        bad.push(`${word}: ${String(error).slice(0, 80)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it.each(KINDS)("R13 R14: %s con las palabras reservadas en mitad de un texto", async (kind) => {
    const bad: string[] = [];
    for (const word of RESERVED.filter((one) => !one.startsWith("direction"))) {
      const text = `antes ${word} después`;
      const g = graph({
        kind,
        nodes: [node("a", { label: text, rows: [text], type: "class" }), node("b")],
      });
      try {
        const read = await readMermaid(renderMermaid(g));
        const names = read.boxes.map((box) => box.text);
        if (names.length !== 2 || !names[0]?.startsWith("antes "))
          bad.push(`${word}: ${JSON.stringify(names)}`);
      } catch (error) {
        bad.push(`${word}: ${String(error).slice(0, 80)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  // `direction` seguido de TB, BT, RL o LR en cualquier punto de una línea: Mermaid toma la línea
  // entera por la orden de dirección.
  it.each(["dependencies", "classes", "entities"] as const)(
    "R13 R14: un nombre con «direction LR» dentro no quita cajas ni líneas (%s)",
    async (kind) => {
      const g = graph({
        kind,
        nodes: [node("a", { label: "cambia direction LR", type: "class" }), node("b")],
        edges: [edge("e", "a", "b", { kind: kind === "classes" ? "extends" : "one-to-many" })],
      });
      const read = await readMermaid(renderMermaid(g));
      expect(read.boxes.map((box) => box.text)).toEqual(["cambia direction LR", "b"]);
      expect(read.lines).toHaveLength(1);
    },
  );

  it("R14: una fila o un grupo con «direction TB» (dependencias y arquitectura)", async () => {
    for (const rest of [
      { nodes: [node("a", { rows: ["GET /direction TB"] }), node("b")] },
      {
        nodes: [node("a", { groupId: "g:x" }), node("b")],
        groups: [{ id: "g:x", label: "direction TB", collapsed: false }],
      },
    ]) {
      const read = await readMermaid(renderMermaid(graph({ kind: "architecture", ...rest })));
      expect(read.boxes.map((box) => box.text.split(" · ")[0])).toEqual(["a", "b"]);
    }
  });

  it("R14: campos con los tipos que dan SQL y Prisma", async () => {
    const rows = SQL_TYPES.flatMap((type) => [
      `c: ${type}`,
      `c: ${type} · FK`,
      `mi columna: ${type}`,
      `año: ${type} · PK, FK`,
    ]);
    for (let i = 0; i < rows.length; i += 12) {
      const some = rows.slice(i, i + 12);
      const g = graph({ kind: "entities", nodes: [node("a", { type: "entity", rows: some })] });
      const read = await readMermaid(renderMermaid(g));
      expect(read.boxes[0]?.rows).toEqual(some);
    }
  });

  it("R14: atributos de entidad al azar", async () => {
    const piece = fc.constantFrom(
      ...["a", "Z", "1", "_", "-", ".", "(", ")", "[", "]", "?", ",", " ", ": ", " · ", "PK"],
      ...["FK", "UK", "*", "~", '"', "{", "}", "o", "|", "to", "one", "many", "%%", "<", ">"],
    );
    const text = fc.array(piece, { minLength: 1, maxLength: 10 }).map((p) => p.join(""));
    await fc.assert(
      fc.asyncProperty(fc.array(text, { minLength: 1, maxLength: 6 }), async (rows) => {
        const g = graph({ kind: "entities", nodes: [node("a", { type: "entity", rows })] });
        const read = await readMermaid(renderMermaid(g));
        expect(read.boxes).toHaveLength(1);
        expect(read.boxes[0]?.rows).toHaveLength(rows.filter((row) => row.trim()).length);
      }),
      { numRuns: 600 },
    );
  }, 60_000);

  it.each(["dependencies", "classes", "entities"] as const)(
    "R14: %s a un lado y otro de los 50.000 caracteres",
    async (kind) => {
      const make = (boxes: number, size: number) =>
        graph({
          kind,
          nodes: Array.from({ length: boxes }, (_, i) =>
            node(`${i}`, {
              label: `C${i}`,
              type: kind === "entities" ? "entity" : "class",
              rows: Array.from({ length: 10 }, (_, at) => `c${at}: ${"T".repeat(size)}`),
            }),
          ),
          edges: [],
        });
      /** El último número de cajas cuyas filas todavía caben. */
      let last = 1;
      for (let n = 1; n <= 400; n += 1) {
        if (renderMermaid(make(n, 30)).includes("Sin las filas")) break;
        last = n;
      }
      for (const boxes of [last, last + 1]) {
        const source = renderMermaid(make(boxes, 30));
        expect(source.length).toBeLessThanOrEqual(50_000);
        const read = await readMermaid(source);
        expect(read.boxes).toHaveLength(boxes);
        expect(read.extras).toEqual([]);
        expect(source.includes("Sin las filas")).toBe(boxes !== last);
      }
      // Justo por debajo del límite de verdad, con las filas, Mermaid lo lee.
      expect(renderMermaid(make(last, 30)).length).toBeGreaterThan(47_000);
    },
    60_000,
  );
});
