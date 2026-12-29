// Un Mermaid que se puede pegar en GitHub (R12 a R15 de la 2.7). Los identificadores son propios y
// de cada texto del proyecto solo quedan tal cual las letras, los números y unos pocos signos: lo
// demás va como `#código;`, que Mermaid pinta como el carácter. Así ningún nombre es sintaxis.
import type { DiagramGraph } from "../../model/output";
import { edgeText, nameOf, numbers, pathOf, repeatedNames, typeOf } from "./box";
import { KeyMap } from "./key-map";
import { shorten } from "./label";
import { nesting } from "./nesting";
import { DIAGRAM_TEXTS as TEXTS } from "./texts";

type Node = DiagramGraph["nodes"][number];
type Edge = DiagramGraph["edges"][number];

/** `maxTextSize` de Mermaid: con más, no lee el diagrama. */
const LIMIT = 50_000;
/** El tope de líneas de las versiones anteriores a la 13. */
const MANY_LINES = 500;

/** Las celdas de un texto sin acortar: las de `fitLabel`. */
const FULL = 48;
/** Cuánto se escribe: se baja de nivel hasta que quepa. */
const LEVELS = [
  { rows: true, cells: FULL },
  { rows: false, cells: FULL },
  { rows: false, cells: 16 },
];
type Level = (typeof LEVELS)[number];

const SYNTAX = /[^\p{L}\p{M}\p{N} .,_/…·×]/gu;

/** Mermaid toma por una orden de sentido la línea que lleve `direction TB`, esté donde esté. */
const DIRECTION = /direction(?= +(?:TB|BT|RL|LR|TD))/g;

const escaped = (text: string): string =>
  text.replace(SYNTAX, (char) => `#${char.codePointAt(0)};`).replace(DIRECTION, "#100;irection");

/** Un campo de una tabla: `nombre: tipo · PK, FK`, como lo escribe el grafo de entidades. */
const MARKS = / · (PK|FK|PK, FK)$/;
// Las claves son palabras reservadas, también seguidas de un signo.
const NAME = /^(?!(?:pk|fk|uk)\b)[A-Za-z_][A-Za-z0-9_-]*$/i;
const TYPE = /^(?!(?:pk|fk|uk)\b)[A-Za-z_][A-Za-z0-9_.-]*(?:\([0-9]+(?:,[0-9]+)?\))?(?:\[\])*\??$/i;

/** `tipo nombre claves` si Mermaid lo sabe leer; si no, la fila entera como comentario. */
function attribute(row: string, at: number): string {
  const marks = MARKS.exec(row);
  const [name = "", ...type] = row.slice(0, marks?.index).split(": ");
  const written = type.join(": ");
  if (NAME.test(name) && TYPE.test(written)) {
    return `${written} ${name}${marks ? ` ${marks[1]}` : ""}`;
  }
  return `… f${at + 1} "${escaped(row)}"`;
}

/** Con qué se distingue una caja: su nombre y, si hace falta, dónde está y cuántas lleva. */
function title(node: Node, repeated: ReadonlySet<string>, { cells }: Level): string {
  const path = pathOf(node, repeated);
  const parts = [
    nameOf(node.label),
    ...(path === null ? [] : [path]),
    ...(node.type === "folder" ? [typeOf(node)] : []),
  ];
  return parts.map((part) => shorten(part, cells)).join(" · ");
}

/** Sin las vacías: en Mermaid no dicen nada. */
const rowsOf = ({ rows }: Node, level: Level) =>
  level.rows ? rows.map((row) => shorten(row, level.cells)).filter(Boolean) : [];

/** En un diagrama de clases, qué es lo que no es una clase. */
const annotation = (graph: DiagramGraph, node: Node): string[] =>
  graph.kind !== "classes" || node.type === "class" || node.type === "folder"
    ? []
    : [`<<${typeOf(node)}>>`];

/** De cada caja, lo que se escribe en este nivel; las que se leerían igual, numeradas. */
function boxesOf(graph: DiagramGraph, level: Level) {
  const repeated = repeatedNames(graph);
  const boxes = graph.nodes.map((node) => ({
    node,
    name: title(node, repeated, level),
    notes: annotation(graph, node),
    rows: rowsOf(node, level),
  }));
  const numbered = numbers(
    boxes.map(({ name, notes, rows }) => JSON.stringify([name, notes, rows])),
  );
  return boxes.map((box, i) => {
    const at = numbered[i];
    return at ? { ...box, name: `${box.name} · ${TEXTS.numbered(at)}` } : box;
  });
}

/** El texto de una línea, con la duda dicha con palabras donde el trazo no basta. */
const word = (edge: Edge, level: Level) => {
  const text = edgeText(edge);
  if (text === null) return null;
  // Ya viene cortado como en el SVG: solo se acorta más si el nivel lo pide.
  return escaped(level.cells < FULL ? shorten(text, level.cells) : text);
};

function flowchart(
  graph: DiagramGraph,
  level: Level,
  ids: KeyMap<string>,
  origin: string | undefined,
): string[] {
  /** Las líneas de cada grupo abierto; `null`, fuera de todos. */
  const open = graph.groups.filter(({ collapsed }) => !collapsed);
  const inside = new KeyMap<string[]>();
  for (const { id } of open) inside.set(id, []);
  const loose: string[] = [];
  for (const { node, name, rows } of boxesOf(graph, level)) {
    // Solo las de arquitectura llevan filas aquí: van detrás del nombre.
    const text = [name, ...rows].join(" · ");
    const into = node.groupId === null ? undefined : inside.get(node.groupId);
    // La función de partida lleva doble borde y lo dice.
    const isOrigin = node.id === origin;
    const written = `"${escaped(isOrigin ? `${text} · ${TEXTS.origin}` : text)}"`;
    const shape = isOrigin ? `[[${written}]]` : `[${written}]`;
    (into ?? loose).push(`${ids.get(node.id)}${shape}`);
  }

  // Cada grupo dentro del que lo contiene.
  const named = open.map(({ id, label }, i) => ({ id, label, name: `g${i + 1}` }));
  const out: string[] = [];
  let depth = 0;
  const closeDownTo = (level: number) => {
    while (depth > level) {
      depth -= 1;
      out.push(`${"  ".repeat(depth)}end`);
    }
  };
  for (const { group, depth: around } of nesting(named)) {
    closeDownTo(around);
    const indent = "  ".repeat(around);
    const label = escaped(shorten(group.label, level.cells) || TEXTS.unnamed);
    out.push(`${indent}subgraph ${group.name}["${label}"]`);
    for (const node of inside.get(group.id) ?? []) out.push(`${indent}  ${node}`);
    depth = around + 1;
  }
  closeDownTo(0);

  const links: string[] = [];
  /** No hay flecha gruesa y discontinua: el grosor se le pone aparte, por su posición. */
  const thick: string[] = [];
  for (const edge of graph.edges) {
    const from = ids.get(edge.from);
    const to = ids.get(edge.to);
    if (from === undefined || to === undefined) continue;
    const isDoubtful = edge.confidence !== "exact";
    if (isDoubtful && edge.inCycle) thick.push(`linkStyle ${links.length} stroke-width:3px`);
    const arrow = isDoubtful ? "-.->" : edge.inCycle ? "==>" : "-->";
    const text = word(edge, level);
    links.push(`${from} ${arrow}${text === null ? "" : `|"${text}"|`} ${to}`);
  }

  return [...loose, ...out, ...links, ...thick];
}

function classDiagram(graph: DiagramGraph, level: Level, ids: KeyMap<string>): string[] {
  const boxes = boxesOf(graph, level).flatMap(({ node, name, notes, rows }) => {
    const header = `class ${ids.get(node.id)}["${escaped(name)}"]`;
    const members = [...notes, ...rows.map(escaped)];
    if (members.length === 0) return [header];
    return [`${header} {`, ...members.map((member) => `  ${member}`), "}"];
  });
  const lines = graph.edges.flatMap((edge) => {
    const from = ids.get(edge.from);
    const to = ids.get(edge.to);
    if (from === undefined || to === undefined) return [];
    const isDoubtful = edge.confidence !== "exact";
    // Como en UML, la punta va en la base y «implementa» es discontinua.
    const stroke = isDoubtful || edge.kind === "implements" ? ".." : "--";
    const text = [word(edge, level), isDoubtful ? TEXTS.possible : null].filter(Boolean).join(" ");
    return [`${to} <|${stroke} ${from}${text === "" ? "" : ` : ${text}`}`];
  });
  return [...boxes, ...lines];
}

/** Cuántos a cada lado. No se sabe si son obligatorios, así que ninguno lo afirma. */
const CARDINALITY: Record<string, [string, string]> = {
  "one-to-one": ["o|", "o|"],
  "one-to-many": ["}o", "o|"],
  "many-to-many": ["}o", "o{"],
};

function erDiagram(graph: DiagramGraph, level: Level, ids: KeyMap<string>): string[] {
  const boxes = boxesOf(graph, level).flatMap(({ node, name, rows }) => {
    const header = `${ids.get(node.id)}["${escaped(name)}"]`;
    const fields = rows.map((row, at) => `  ${attribute(row, at)}`);
    return fields.length === 0 ? [header] : [`${header} {`, ...fields, "}"];
  });
  const lines = graph.edges.flatMap((edge) => {
    const from = ids.get(edge.from);
    const to = ids.get(edge.to);
    if (from === undefined || to === undefined) return [];
    const [left, right] = CARDINALITY[edge.kind] ?? ["}o", "o{"];
    const stroke = edge.confidence === "exact" ? "--" : "..";
    return [`${from} ${left}${stroke}${right} ${to} : "${word(edge, level) ?? ""}"`];
  });
  return [...boxes, ...lines];
}

function written(
  graph: DiagramGraph,
  level: Level,
  ids: KeyMap<string>,
  notes: string[],
  origin: string | undefined,
) {
  const [header, body] =
    graph.kind === "classes"
      ? ["classDiagram", classDiagram(graph, level, ids)]
      : graph.kind === "entities"
        ? ["erDiagram", erDiagram(graph, level, ids)]
        : ["flowchart LR", flowchart(graph, level, ids, origin)];
  const isEmpty = graph.nodes.length === 0;
  return [
    // Un diagrama sin cajas no se ve: el título sí.
    ...(isEmpty ? ["---", `title: "${TEXTS.empty}"`, "---"] : []),
    header,
    ...notes.map((note) => `  %% ${note}`),
    // Un diagrama de clases sin nada dentro no es válido.
    ...(isEmpty && graph.kind === "classes" ? ["  direction TB"] : []),
    ...body.map((line) => `  ${line}`),
    "",
  ].join("\n");
}

/** `origin`: la caja de la función de partida de un diagrama de llamadas. */
export function renderMermaid(graph: DiagramGraph, { origin }: { origin?: string } = {}): string {
  const ids = new KeyMap<string>();
  for (const [i, { id }] of graph.nodes.entries()) ids.set(id, `n${i + 1}`);
  const { nodes, edges } = graph.omitted;
  const drawn = graph.edges.filter(
    ({ from, to }) => ids.get(from) !== undefined && ids.get(to) !== undefined,
  );
  const always = [
    ...(nodes > 0 || edges > 0 ? [TEXTS.omitted(nodes, edges)] : []),
    ...(drawn.length >= MANY_LINES ? [TEXTS.manyLines(MANY_LINES)] : []),
  ];
  const hasRows = graph.nodes.some(({ rows }) => rows.length > 0);

  let text = "";
  let notes: string[] = [];
  for (const level of LEVELS) {
    notes = [
      ...always,
      ...(!level.rows && hasRows ? [TEXTS.withoutRows] : []),
      ...(level.cells < FULL ? [TEXTS.shortNames] : []),
    ];
    text = written(graph, level, ids, notes, origin);
    if (text.length <= LIMIT) return text;
  }
  // Las cajas y las líneas no se quitan.
  const last = LEVELS.at(-1) as Level;
  return written(graph, last, ids, [...notes, TEXTS.overLimit(LIMIT)], origin);
}
