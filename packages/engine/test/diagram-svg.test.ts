// R8 a R11 de la 2.7: el SVG, leído con un analizador de XML.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type DiagramGraph, layoutDiagram, renderSvg } from "../src";
import { edge, graph, graphs, HOSTILE, hostileText, node } from "./diagram-graphs";
import { every, parseXml, type XmlElement } from "./xml";

const draw = (drawn: DiagramGraph, theme: "light" | "dark" = "light", title = "Un diagrama") =>
  renderSvg(drawn, layoutDiagram(drawn), { theme, title });

const read = (...args: Parameters<typeof draw>) => parseXml(draw(...args));

const named = (svg: XmlElement, name: string) => every(svg).filter((one) => one.name === name);
const written = (svg: XmlElement) => named(svg, "text").map(({ text }) => text);
const numbers = (element: XmlElement, name: string) => Number(element.attributes.get(name));

const PALETTE = {
  light: {
    paper: "#f3f6f5",
    leaf: "#ffffff",
    ink: "#1c2b3a",
    faded: "#4f6070",
    minium: "#b3341f",
  },
  dark: { paper: "#14201f", leaf: "#1b2a29", ink: "#e3ecea", faded: "#9db0ae", minium: "#f08a73" },
};

/** El contraste de WCAG entre dos colores. */
function contrast(a: string, b: string): number {
  const luminance = (color: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
      const value = Number.parseInt(color.slice(at, at + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Uno con todo lo que puede llevar. */
const full = graph({
  kind: "classes",
  nodes: [
    node("a", { label: "Base", type: "class", rows: ["total(): number"], groupId: "g:src" }),
    node("b", { label: "Hija", type: "class", groupId: "g:src" }),
    node("c", { label: "Forma", type: "interface" }),
  ],
  groups: [{ id: "g:src", label: "src", collapsed: false }],
  edges: [
    edge("b", "a", { kind: "extends", inCycle: true }),
    edge("b", "c", { kind: "implements", confidence: "ambiguous", weight: 3 }),
  ],
  omitted: { nodes: 4, edges: 7 },
});

/** Los elementos y atributos que puede llevar: ninguno carga nada de fuera ni ejecuta nada. */
const ELEMENTS = new Set(["svg", "title", "desc", "rect", "g", "path", "text"]);
const ATTRIBUTES = new Set(
  (
    "xmlns width height viewBox role font-family x y rx fill stroke stroke-width " +
    "stroke-dasharray d font-size font-weight text-anchor"
  ).split(" "),
);

function expectSelfContained(source: string): XmlElement {
  const svg = parseXml(source);
  expect(svg.name).toBe("svg");
  expect(svg.attributes.get("xmlns")).toBe("http://www.w3.org/2000/svg");
  for (const element of every(svg)) {
    expect(ELEMENTS).toContain(element.name);
    for (const [name, value] of element.attributes) {
      expect(ATTRIBUTES).toContain(name);
      if (name !== "xmlns") expect(value).not.toMatch(/url|:|</i);
    }
  }
  return svg;
}

describe("SVG", () => {
  it("es autónomo, con título y descripción para lectores de pantalla", () => {
    const svg = expectSelfContained(draw(full, "light", "Clases de demo"));
    const [title, description] = svg.children;
    expect([title?.name, title?.text]).toEqual(["title", "Clases de demo"]);
    expect(description?.name).toBe("desc");
    expect(description?.text).toContain("3 cajas y 2 líneas");
    expect(description?.text).toContain("4 cajas ni 7 líneas");
    expect(svg.attributes.get("role")).toBe("img");
  });

  it("escribe qué es cada caja, sus filas y su grupo", () => {
    const texts = written(read(full));
    for (const text of ["Clase", "Interfaz", "Base", "Hija", "total(): number", "src"]) {
      expect(texts).toContain(text);
    }
  });

  it("enseña la ruta solo si dos se llaman igual, y entera en el título de la caja", () => {
    const long = `src/${"muy-larga/".repeat(30)}index.ts`;
    const twins = graph({
      nodes: [
        node("1", { label: "index", path: long }),
        node("2", { label: "index", path: "lib/index.ts" }),
        node("3", { label: "otro", path: "lib/otro.ts" }),
      ],
    });
    const svg = read(twins);
    expect(written(svg)).toContain("lib/index.ts");
    expect(written(svg)).not.toContain("lib/otro.ts");
    expect(written(svg).some((text) => text.startsWith("src/muy") && text.includes("…"))).toBe(
      true,
    );
    expect(named(svg, "title").some(({ text }) => text.includes(long))).toBe(true);
  });

  it("R10: lo posible va discontinuo; un ciclo, en minium y más grueso", () => {
    const drawn = graph({
      nodes: [node("a"), node("b"), node("c")],
      edges: [
        edge("a", "b", { inCycle: true }),
        edge("b", "c", { confidence: "ambiguous" }),
        edge("c", "a"),
      ],
    });
    for (const theme of ["light", "dark"] as const) {
      const svg = read(drawn, theme);
      const { minium, faded } = PALETTE[theme];
      // Los trazos que no son cabezas de flecha ni muestras de la leyenda.
      const lines = named(svg, "path").filter((path) => path.attributes.get("fill") === "none");
      const [cycle, possible, plain] = lines;
      expect(cycle?.attributes.get("stroke")).toBe(minium);
      expect(plain?.attributes.get("stroke")).toBe(faded);
      expect(numbers(cycle as XmlElement, "stroke-width")).toBeGreaterThan(
        numbers(plain as XmlElement, "stroke-width"),
      );
      expect(possible?.attributes.get("stroke-dasharray")).toBeDefined();
      expect(cycle?.attributes.get("stroke-dasharray")).toBeUndefined();
      expect(plain?.attributes.get("stroke-dasharray")).toBeUndefined();
    }
  });

  it("R10: la leyenda explica lo que aparece, y solo eso", () => {
    const texts = written(read(full));
    expect(texts).toContain("posible");
    expect(texts).toContain("en un ciclo");
    expect(texts).toContain("No se muestran 4 cajas ni 7 líneas.");
    expect(texts.join("\n")).toContain("×");

    const simple = written(
      read(graph({ nodes: [node("a"), node("b")], edges: [edge("a", "b")] })),
    ).join("\n");
    expect(simple).toContain("importa");
    expect(simple).not.toMatch(/posible|ciclo|×|No se muestra/);
  });

  it("escribe los campos de una relación y qué extremo es «muchos»", () => {
    const tables = graph({
      kind: "entities",
      nodes: [node("p", { type: "entity" }), node("u", { type: "entity" })],
      edges: [edge("p", "u", { kind: "one-to-many", label: "authorId" })],
    });
    const texts = written(read(tables));
    expect(texts).toContain("authorId");
    expect(texts.join("\n")).toContain("muchos");
  });

  it("un grafo vacío lo dice", () => {
    const svg = expectSelfContained(draw(graph()));
    expect(written(svg)).toContain("El diagrama está vacío.");
    expect(numbers(svg, "width")).toBeGreaterThan(0);
    expect(numbers(svg, "height")).toBeGreaterThan(0);
  });

  it("la leyenda cabe aunque el dibujo sea pequeño", () => {
    const one = graph({ nodes: [node("a")], omitted: { nodes: 1_000_000, edges: 1_000_000 } });
    expect(numbers(read(one), "width")).toBeGreaterThan(layoutDiagram(one).width);
  });

  it("R11: cada texto hostil, en cada sitio, sigue siendo XML y se lee tal cual", () => {
    for (const hostile of HOSTILE) {
      const drawn = graph({
        kind: "entities",
        nodes: [
          node("a", { label: hostile, rows: [hostile], path: hostile, groupId: "g:x" }),
          node("b", { label: hostile, path: hostile, type: "entity" }),
        ],
        groups: [{ id: "g:x", label: hostile, collapsed: false }],
        edges: [edge("a", "b", { kind: "one-to-many", label: hostile })],
      });
      const svg = expectSelfContained(draw(drawn, "dark", hostile));
      // Lo que se lee es el texto, sin lo que XML no admite y en una línea.
      const expected = hostile
        .replace(/(?![\t\n\r])\p{Cc}|\p{Cs}|[\uFFFE\uFFFF]/gu, "")
        .replace(/\s+/g, " ")
        .trim();
      expect(svg.children[0]?.text).toBe(expected);
    }
  });

  it("R11: y al azar, en los dos temas", async () => {
    await fc.assert(
      fc.property(
        graphs({ text: hostileText }),
        hostileText,
        fc.constantFrom("light" as const, "dark" as const),
        (drawn, title, theme) => {
          expectSelfContained(draw(drawn, theme, title));
        },
      ),
      { numRuns: 200 },
    );
  });

  it("R9: tiene fondo propio y se lee en los dos temas", () => {
    for (const theme of ["light", "dark"] as const) {
      const svg = read(full, theme);
      const colors = PALETTE[theme];
      const background = named(svg, "rect")[0] as XmlElement;
      expect(background.attributes.get("fill")).toBe(colors.paper);
      expect([background.attributes.get("width"), background.attributes.get("height")]).toEqual([
        svg.attributes.get("width"),
        svg.attributes.get("height"),
      ]);
      const used = every(svg).flatMap(({ name, attributes }) =>
        ["fill", "stroke"].flatMap((attribute) => {
          const color = attributes.get(attribute);
          return color === undefined || color === "none" ? [] : [{ name, attribute, color }];
        }),
      );
      for (const { color } of used) expect(Object.values(colors)).toContain(color);
      for (const { name, attribute, color } of used) {
        const isText = name === "text" && attribute === "fill";
        const isStroke = attribute === "stroke";
        if (!isText && !isStroke) continue;
        for (const under of [colors.paper, colors.leaf]) {
          expect(contrast(color, under), `${color} sobre ${under}`).toBeGreaterThanOrEqual(
            isText ? 4.5 : 3,
          );
        }
      }
    }
  });

  it("el mismo grafo da el mismo documento", () => {
    expect(draw(full)).toBe(draw(structuredClone(full)));
  });
});
