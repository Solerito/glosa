// Grafos para la colocación y los formatos (2.7): escritos a mano o al azar, con la misma función
// que junta los de verdad, y lo que una colocación tiene que cumplir.
import * as fc from "fast-check";
import { expect } from "vitest";
import type { DiagramGraph, DiagramLayout } from "../src";
import { assemble, type Box, type Line } from "../src/generators/diagrams/graph";

type Node = DiagramGraph["nodes"][number];
type Edge = DiagramGraph["edges"][number];
type Kind = DiagramGraph["kind"];

export const node = (id: string, rest: Partial<Node> = {}): Node => ({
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

export const edge = (from: string, to: string, rest: Partial<Edge> = {}): Edge => ({
  id: `${from}>${to}`,
  from,
  to,
  kind: "imports",
  confidence: "exact",
  inCycle: false,
  weight: 1,
  label: null,
  ...rest,
});

export const graph = (rest: Partial<DiagramGraph> = {}): DiagramGraph => ({
  kind: "dependencies",
  nodes: [],
  groups: [],
  edges: [],
  omitted: { nodes: 0, edges: 0 },
  ...rest,
});

/** Lo que más puede romper un SVG o un Mermaid. */
export const HOSTILE = [
  "",
  " ",
  "end",
  "subgraph",
  'click n1 href "http://evil.test"',
  "click n1 call alert()",
  "%%{init: {'securityLevel': 'loose', 'theme': 'forest'}}%%",
  "---\ntitle: x\n---",
  '"',
  '"]; click n1 "x',
  "]]>",
  "<!--",
  "<script>alert(1)</script>",
  '<img src="http://evil.test/a.png" onerror=alert(1)>',
  "&amp;&#35;",
  "#35;",
  "#quot;",
  ";",
  "a\nb\r\nc",
  "`**negrita**`",
  "$$x$$",
  "fa:fa-car",
  "https://evil.test/x",
  "[a](http://evil.test)",
  "{ } | ~ <<a>>",
  "+#-~ $*",
  "A --> B",
  "n1 ||--o{ n2 : x",
  "style n1 fill:#f00",
  "مرحبا بالعالم",
  "👨‍👩‍👧‍👦 🇪🇸",
  "\u0000\u0007\u001b",
  "\uD800",
  "\uDFFF x",
  "\uFFFE\uFFFF",
  "\u202Egnp.exe",
  "é".repeat(1000),
  "__proto__",
  "constructor",
];

export const hostileText: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...HOSTILE),
  fc.string({ unit: "binary", maxLength: 30 }),
  fc
    .array(fc.constantFrom(..."\"'`<>&#;:%{}[]()|~*_-+.$\\/=!?@,^ \n\t", "a", "1", "end"), {
      maxLength: 30,
    })
    .map((parts) => parts.join("")),
  fc
    .array(fc.constantFrom(...HOSTILE), { minLength: 2, maxLength: 4 })
    .map((parts) => parts.join("")),
);

const FOLDERS = ["", "a", "a/b", "a/b/c", "a/d", "a-b", "e", "e/f"];

const KINDS: Record<Kind, string[]> = {
  dependencies: ["imports"],
  classes: ["extends", "implements"],
  calls: ["calls", "instantiates"],
  entities: ["one-to-one", "one-to-many", "many-to-many"],
  architecture: ["imports"],
};

const TYPES: Record<Kind, Node["type"][]> = {
  dependencies: ["module", "package"],
  classes: ["class", "interface", "enum", "struct", "record"],
  calls: ["function", "method", "constructor", "module"],
  entities: ["entity"],
  architecture: ["part"],
};

export interface GraphOptions {
  text?: fc.Arbitrary<string>;
  maxBoxes?: number;
  maxLines?: number;
}

/** Con carpetas abiertas y cerradas, el grupo de Docker, ciclos, dudas y líneas a sí mismas. */
export function graphs(options: GraphOptions = {}): fc.Arbitrary<DiagramGraph> {
  const { text = fc.constantFrom("a", "b", "nombre largo ".repeat(12)) } = options;
  const { maxBoxes = 14, maxLines = 24 } = options;
  const kinds = Object.keys(KINDS) as Kind[];
  return fc.constantFrom(...kinds).chain((kind) =>
    fc
      .record({
        boxes: fc.array(
          fc.record({
            folder: fc.constantFrom(...FOLDERS),
            label: text,
            rows: fc.array(text, { maxLength: 4 }),
            type: fc.constantFrom(...TYPES[kind]),
            isService: fc.boolean(),
            hasPath: fc.boolean(),
          }),
          { maxLength: maxBoxes },
        ),
        lines: fc.array(
          fc.record({
            from: fc.nat({ max: 1000 }),
            to: fc.nat({ max: 1000 }),
            kind: fc.constantFrom(...KINDS[kind]),
            confidence: fc.constantFrom(
              "exact" as const,
              "inferred" as const,
              "ambiguous" as const,
            ),
            inCycle: fc.boolean(),
            weight: fc.integer({ min: 1, max: 3 }),
            label: kind === "entities" ? fc.option(text) : fc.constant(null),
          }),
          { maxLength: maxLines },
        ),
        groups: fc.array(
          fc.tuple(fc.constantFrom(...FOLDERS.slice(1)), fc.constantFrom("open", "closed")),
          { maxLength: 3 },
        ),
        omitted: fc.record({ nodes: fc.nat({ max: 3 }), edges: fc.nat({ max: 3 }) }),
      })
      .map(({ boxes, lines, groups, omitted }) => {
        const own: Box[] = boxes.map(({ folder, label, rows, type, isService, hasPath }, i) => {
          const isDocker = kind === "architecture" && isService;
          return {
            id: `n:${folder}/${i}`,
            label,
            rows,
            ref: null,
            type: isDocker ? "service" : type,
            path: hasPath ? `${folder}/${label}` : null,
            folder: isDocker ? "" : folder,
            ...(isDocker ? { aside: { id: "docker", label: "Servicios de Docker" } } : {}),
          };
        });
        const links: Line[] =
          own.length === 0
            ? []
            : lines.map((line, tag) => ({
                ...line,
                from: line.from % own.length,
                to: line.to % own.length,
                tag,
              }));
        const built = assemble(kind, own, links, {
          groups: new Map(groups.map(([path, state]) => [`g:${path}`, state as "open" | "closed"])),
          root: "",
          closes: true,
        });
        return { ...built, omitted };
      }),
  );
}

type Rect = { x: number; y: number; width: number; height: number };

const EPSILON = 0.05;

const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.width - EPSILON &&
  b.x < a.x + a.width - EPSILON &&
  a.y < b.y + b.height - EPSILON &&
  b.y < a.y + a.height - EPSILON;

const contains = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x - EPSILON &&
  inner.y >= outer.y - EPSILON &&
  inner.x + inner.width <= outer.x + outer.width + EPSILON &&
  inner.y + inner.height <= outer.y + outer.height + EPSILON;

function onBorder(rect: Rect, { x, y }: { x: number; y: number }): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) <= EPSILON;
  const inX = x >= rect.x - EPSILON && x <= rect.x + rect.width + EPSILON;
  const inY = y >= rect.y - EPSILON && y <= rect.y + rect.height + EPSILON;
  return (
    (inX && (near(y, rect.y) || near(y, rect.y + rect.height))) ||
    (inY && (near(x, rect.x) || near(x, rect.x + rect.width)))
  );
}

const inPath = (outer: string, inner: string) =>
  outer.startsWith("g:") && inner.startsWith(`${outer}/`);

/** R1, R3 y R4: todo tiene sitio, nada se pisa, todo cabe y las líneas tocan sus cajas. */
export function checkLayout(drawn: DiagramGraph, layout: DiagramLayout): void {
  const open = drawn.groups.filter(({ collapsed }) => !collapsed);
  expect(layout.nodes.map(({ id }) => id)).toEqual(drawn.nodes.map(({ id }) => id));
  expect(layout.groups.map(({ id }) => id)).toEqual(open.map(({ id }) => id));
  const boxes = new Map(layout.nodes.map((box) => [box.id, box]));
  const frames = new Map(layout.groups.map((frame) => [frame.id, frame]));
  const drawable = drawn.edges.filter(({ from, to }) => boxes.has(from) && boxes.has(to));
  expect(layout.edges.map(({ id }) => id)).toEqual(drawable.map(({ id }) => id));

  const all = { x: 0, y: 0, width: layout.width, height: layout.height };
  for (const [i, box] of layout.nodes.entries()) {
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
    expect(contains(all, box)).toBe(true);
    for (const other of layout.nodes.slice(i + 1)) {
      expect(overlap(box, other), `${box.id} pisa ${other.id}`).toBe(false);
    }
    const inside = drawn.nodes[i]?.groupId ?? "";
    for (const [id, frame] of frames) {
      if (id === inside || inPath(id, inside)) {
        expect(contains(frame, box), `${box.id} fuera de ${id}`).toBe(true);
      } else {
        expect(overlap(frame, box), `${box.id} dentro de ${id}`).toBe(false);
      }
    }
  }
  for (const [i, frame] of layout.groups.entries()) {
    expect(contains(all, frame)).toBe(true);
    for (const other of layout.groups.slice(i + 1)) {
      if (inPath(frame.id, other.id)) expect(contains(frame, other)).toBe(true);
      else if (inPath(other.id, frame.id)) expect(contains(other, frame)).toBe(true);
      else expect(overlap(frame, other), `${frame.id} pisa ${other.id}`).toBe(false);
    }
  }
  for (const [i, { points }] of layout.edges.entries()) {
    const { from, to } = drawable[i] as Edge;
    expect(points.length).toBeGreaterThanOrEqual(2);
    for (const { x, y } of points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(layout.width);
      expect(y).toBeLessThanOrEqual(layout.height);
    }
    const [first, last] = [points[0], points.at(-1)] as [{ x: number; y: number }, typeof all];
    expect(onBorder(boxes.get(from) as Rect, first), `salida de ${from}`).toBe(true);
    expect(onBorder(boxes.get(to) as Rect, last), `llegada a ${to}`).toBe(true);
  }
}

/**
 * Las líneas que pasan por detrás de una caja que no es de ninguno de sus extremos. Se mira con ejes
 * separadores, para no repetir la cuenta de quien las rodea.
 */
export function behind(drawn: DiagramGraph, layout: DiagramLayout): string[] {
  type At = { x: number; y: number };
  /** Un tramo no toca una caja si queda entero a un lado, o ella entera a un lado de su recta. */
  const crosses = (box: Rect, a: At, b: At) => {
    const [left, right] = [box.x + 1, box.x + box.width - 1];
    const [top, bottom] = [box.y + 1, box.y + box.height - 1];
    if (Math.max(a.x, b.x) <= left || Math.min(a.x, b.x) >= right) return false;
    if (Math.max(a.y, b.y) <= top || Math.min(a.y, b.y) >= bottom) return false;
    const side = (x: number, y: number) =>
      Math.sign((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x));
    const corners = [side(left, top), side(right, top), side(right, bottom), side(left, bottom)];
    return !corners.every((one) => one > 0) && !corners.every((one) => one < 0);
  };
  return layout.edges.flatMap(({ id, points }) => {
    const own = drawn.edges.find((one) => one.id === id);
    const hit = layout.nodes.some(
      (box) =>
        box.id !== own?.from &&
        box.id !== own?.to &&
        points.slice(1).some((point, i) => crosses(box, points[i] ?? point, point)),
    );
    return hit ? [id] : [];
  });
}
