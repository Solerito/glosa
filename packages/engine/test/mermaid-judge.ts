// `mermaid` en modo estricto como juez: lee un diagrama y lo cuenta en cajas, líneas y grupos.
// Solo para las pruebas: `mermaid` no entra en el código del motor.
import mermaid from "mermaid";

mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });

export interface Read {
  type: string;
  title: string;
  boxes: { id: string; text: string; rows: string[]; notes: string[] }[];
  lines: { from: string; to: string; text: string; dashed: boolean; thick: boolean }[];
  groups: { text: string; inside: string[] }[];
  /** Enlaces, llamadas y avisos: no tiene que haber ninguno. */
  extras: unknown[];
}

/** Lo que Mermaid pinta de `#60;`: el propio carácter. */
const decode = (text: unknown): string =>
  String(text ?? "").replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)));

// El modelo de cada tipo de diagrama no tiene tipos públicos.
// biome-ignore lint/suspicious/noExplicitAny: se comprueba lo que se lee, no su forma.
type Model = any;

function flowchart(model: Model): Pick<Read, "boxes" | "lines" | "groups" | "extras"> {
  return {
    boxes: model.vertices.map((vertex: Model) => ({
      id: vertex.id,
      text: decode(vertex.text),
      rows: [],
      notes: [],
    })),
    lines: model.edges.map((edge: Model) => ({
      from: edge.start,
      to: edge.end,
      text: decode(edge.text),
      dashed: edge.stroke === "dotted",
      thick: edge.stroke === "thick",
    })),
    groups: model.subgraphs.map((group: Model) => ({
      text: decode(group.title),
      inside: group.nodes,
    })),
    extras: [...model.links, ...model.callbacks, ...model.tooltips, ...model.classes],
  };
}

function classes(model: Model): Pick<Read, "boxes" | "lines" | "groups" | "extras"> {
  const member = ({ visibility, name, parameters, returnType, classifier, kind }: Model) =>
    decode(
      kind === "method"
        ? `${visibility}${name}(${parameters})${returnType}${classifier}`
        : `${visibility}${name}${classifier}`,
    );
  return {
    boxes: model.classes.map((box: Model) => ({
      id: box.id,
      text: decode(box.label),
      rows: [...box.attributes, ...box.methods].map(member),
      notes: box.annotations.map(decode),
    })),
    lines: model.relations.map((relation: Model) => {
      // La punta va en la base: `B <|-- A` es «A hereda de B».
      const [from, to] =
        relation.start.type === "none"
          ? [relation.start.id, relation.end.id]
          : [relation.end.id, relation.start.id];
      const text = decode(relation.label);
      return { from, to, text, dashed: relation.line === "dotted", thick: false };
    }),
    groups: [],
    extras: [...model.callbacks, ...model.notes, ...model.interfaces, ...model.namespaces],
  };
}

function entities(model: Model): Pick<Read, "boxes" | "lines" | "groups" | "extras"> {
  return {
    boxes: model.entities.map((entity: Model) => ({
      id: entity.name,
      text: decode(entity.alias),
      rows: entity.attributes.map((field: Model) =>
        field.comment
          ? decode(field.comment)
          : [`${field.name}: ${field.type}`, field.keys.join(", ")].filter(Boolean).join(" · "),
      ),
      notes: [],
    })),
    lines: model.relationships.map((relation: Model) => ({
      from: relation.from.name,
      to: relation.to.name,
      text: decode(relation.label),
      dashed: !relation.identifying,
      thick: false,
    })),
    groups: [],
    extras: [...model.subgraphs, ...model.classes],
  };
}

export async function readMermaid(source: string): Promise<Read> {
  await mermaid.parse(source);
  const { diagramType, config, parse, warnings } = await mermaid.prepare(source);
  const model = parse.model as Model;
  const read =
    diagramType === "classDiagram" ? classes : diagramType === "er" ? entities : flowchart;
  const { extras, ...found } = read(model);
  // Mermaid las guarda como van escritas, y las sueltas van delante de los grupos.
  found.boxes.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  // Una directiva colada se vería en la configuración.
  const changed = config.securityLevel === "strict" ? [] : [config.securityLevel];
  return {
    type: diagramType,
    title: String(model.title ?? ""),
    ...found,
    extras: [...extras, ...warnings, ...changed],
  };
}
