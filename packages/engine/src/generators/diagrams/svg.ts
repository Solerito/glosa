// Un SVG que se abre en cualquier sitio (R8 a R11 de la 2.7): sin nada de fuera, sin estilos y sin
// identificadores, para que dos en la misma página no se mezclen. Todo texto pasa por `xml`, y en
// los atributos solo van números y constantes.
import type { DiagramGraph, DiagramLayout } from "../../model/output";
import { plain } from "./label";
import {
  type DiagramSceneBox,
  type DiagramSceneEdge,
  type DiagramSceneGroup,
  type DiagramSceneHead,
  type DiagramSceneKey,
  type DiagramSceneText,
  diagramScene,
  rounded,
} from "./scene";
import { DIAGRAM_KINDS, DIAGRAM_TEXTS as TEXTS } from "./texts";

/** Los colores de `PLAN.md` 5.1. */
const PALETTES = {
  light: {
    paper: "#f3f6f5",
    leaf: "#ffffff",
    ink: "#1c2b3a",
    faded: "#4f6070",
    minium: "#b3341f",
  },
  dark: { paper: "#14201f", leaf: "#1b2a29", ink: "#e3ecea", faded: "#9db0ae", minium: "#f08a73" },
};
type Palette = (typeof PALETTES)["light"];

const LINE = 1.5;
const CYCLE_LINE = 3;
const DASHES = "6 4";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

const xml = (text: string): string =>
  plain(text).replace(/[&<>"]/g, (char) => ESCAPES[char] ?? char);

const tag = (name: string, attributes: Record<string, string | number>, content?: string) => {
  const written = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${typeof value === "number" ? rounded(value) : value}"`)
    .join("");
  return content === undefined ? `<${name}${written}/>` : `<${name}${written}>${content}</${name}>`;
};

const text = (
  { x, y, size, text: content }: DiagramSceneText,
  fill: string,
  rest: Record<string, string> = {},
) => tag("text", { x, y, "font-size": size, fill, ...rest }, xml(content));

/** El trazo de una línea, o de su muestra en la leyenda. */
function stroke({ possible, inCycle }: { possible: boolean; inCycle: boolean }, colors: Palette) {
  return {
    fill: "none",
    stroke: inCycle ? colors.minium : colors.faded,
    "stroke-width": inCycle ? CYCLE_LINE : LINE,
    ...(possible ? { "stroke-dasharray": DASHES } : {}),
  };
}

function head({ kind, d }: DiagramSceneHead, color: string, paper: string): string {
  if (kind === "arrow") return tag("path", { d, fill: color });
  const fill = kind === "triangle" ? paper : "none";
  return tag("path", { d, fill, stroke: color, "stroke-width": LINE });
}

function line(edge: DiagramSceneEdge, colors: Palette): string {
  const { d, start, end } = edge;
  const color = edge.inCycle ? colors.minium : colors.faded;
  return [
    tag("path", { d, ...stroke(edge, colors) }),
    ...(start ? [head(start, color, colors.paper)] : []),
    head(end, color, colors.paper),
  ].join("");
}

/** Entre el borde de la función de partida y el segundo que lleva dentro. */
const INNER = 3;

function box(node: DiagramSceneBox, colors: Palette, isOrigin: boolean): string {
  const { x, y, width, height, divider } = node;
  const rect = { x, y, width, height, rx: 4, fill: colors.leaf, stroke: colors.faded };
  const inside = node.texts.map((one) => {
    const { role } = one;
    const isQuiet = role === "type" || role === "path";
    const bold = role === "name" ? { "font-weight": "bold" } : undefined;
    return text(one, isQuiet ? colors.faded : colors.ink, bold);
  });
  // La raya va delante de la primera fila.
  if (divider) {
    const first = node.texts.findIndex(({ role }) => role === "row");
    inside.splice(first, 0, tag("rect", { ...divider, fill: colors.faded }));
  }
  // Un `svg` dentro de otro recorta lo suyo, sin identificadores: hay signos de otras escrituras más
  // anchos de lo que se cuenta. Con la misma `viewBox`, las coordenadas no cambian.
  const view = [x, y, width, height].map(rounded).join(" ");
  return tag(
    "g",
    {},
    [
      tag("title", {}, node.full.map(xml).join("\n")),
      tag("rect", rect),
      // Doble borde: se distingue sin depender del color.
      ...(isOrigin
        ? [
            tag("rect", {
              ...rect,
              x: x + INNER,
              y: y + INNER,
              width: width - 2 * INNER,
              height: height - 2 * INNER,
              rx: 2,
              fill: "none",
              stroke: colors.ink,
            }),
          ]
        : []),
      tag("svg", { x, y, width, height, viewBox: view }, inside.join("")),
    ].join(""),
  );
}

function frame({ x, y, width, height, label }: DiagramSceneGroup, colors: Palette): string {
  const rect = { x, y, width, height, rx: 8, fill: "none", stroke: colors.faded };
  return tag("rect", rect) + text(label, colors.faded);
}

function labelled({ label }: DiagramSceneEdge, colors: Palette): string[] {
  if (!label) return [];
  const background = tag("rect", { ...label.box, fill: colors.paper });
  return [background + text(label, colors.faded, { "text-anchor": "middle" })];
}

const key = ({ sample, text: words }: DiagramSceneKey, colors: Palette): string =>
  (sample ? tag("path", { d: sample.d, ...stroke(sample, colors) }) : "") + text(words, colors.ink);

export function renderSvg(
  graph: DiagramGraph,
  layout: DiagramLayout,
  /** `origin`: la caja de la función de partida de un diagrama de llamadas. */
  options: { theme: "light" | "dark"; title: string; origin?: string },
): string {
  const colors = PALETTES[options.theme];
  const { origin } = options;
  const scene = diagramScene(graph, layout, origin);
  const { x, width, height } = scene;
  const { title } = DIAGRAM_KINDS[graph.kind];
  const description = [
    graph.nodes.length === 0
      ? TEXTS.empty
      : TEXTS.summary(title, graph.nodes.length, scene.edges.length),
    ...(graph.omitted.nodes > 0 || graph.omitted.edges > 0
      ? [TEXTS.omitted(graph.omitted.nodes, graph.omitted.edges)]
      : []),
  ].join(" ");

  const content = [
    tag("title", {}, xml(options.title)),
    tag("desc", {}, xml(description)),
    tag("rect", { x, y: 0, width, height, fill: colors.paper }),
    ...scene.groups.map((group) => frame(group, colors)),
    ...scene.edges.map((edge) => line(edge, colors)),
    ...scene.nodes.map((node) => box(node, colors, node.id === origin)),
    ...scene.edges.flatMap((edge) => labelled(edge, colors)),
    scene.legend.map((entry) => key(entry, colors)).join(""),
  ].join("\n");

  const root = {
    xmlns: "http://www.w3.org/2000/svg",
    width,
    height,
    viewBox: `${rounded(x)} 0 ${width} ${height}`,
    role: "img",
    "font-family": "monospace",
  };
  return `${tag("svg", root, `\n${content}\n`)}\n`;
}
