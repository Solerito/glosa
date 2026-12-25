// Una caja por tabla y una línea por relación (R11 y R14 de la 2.6).
import { schemaFolder } from "../../model/conventions";
import type { DiagramGraph } from "../../model/output";
import type { DataEntity, ProjectModel } from "../../model/project";
import { cut } from "./classes";
import { assemble, type Box, type Line } from "./graph";
import { KeyMap } from "./key-map";
import { pathFilter } from "./scope";
import { DIAGRAM_TEXTS as TEXTS } from "./texts";
import type { DiagramRequest } from "./types";

const MAX_FIELDS = 20;

/** `nombre: tipo`, con la clave y la ajena detrás, que no se cortan. */
function rows({ fields, relations }: DataEntity): string[] {
  const foreign = new KeyMap<true>();
  for (const { fromFields } of relations) for (const name of fromFields) foreign.set(name, true);
  const shown = fields.slice(0, MAX_FIELDS).map(({ name, type, primaryKey }) => {
    const marks = [
      ...(primaryKey ? [TEXTS.primaryKey] : []),
      ...(foreign.get(name) ? [TEXTS.foreignKey] : []),
    ];
    const written = cut(type === "" ? name : `${name}: ${type}`);
    return marks.length > 0 ? `${written} · ${marks.join(", ")}` : written;
  });
  const rest = fields.length - shown.length;
  return rest > 0 ? [...shown, TEXTS.moreMembers(rest)] : shown;
}

const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function entitiesDiagram(
  model: ProjectModel,
  { folder, tests, groups }: Extract<DiagramRequest, { kind: "entities" }>,
): DiagramGraph {
  const isInside = pathFilter(model, folder, tests);
  const found = model.entities
    .filter(({ at }) => isInside(at.path))
    .map((entity) => {
      const root = schemaFolder(entity.at.path, entity.source);
      // Dos esquemas pueden tener tablas con el mismo nombre: no se mezclan.
      return { entity, root, schema: `${entity.source}\n${root}\n` };
    })
    .sort(
      (a, b) =>
        text(a.schema, b.schema) ||
        text(a.entity.name, b.entity.name) ||
        text(a.entity.at.path, b.entity.at.path) ||
        a.entity.at.span.startOffset - b.entity.at.span.startOffset,
    );

  const indexes = new KeyMap<number>();
  const ids = new KeyMap<number>();
  const boxes: Box[] = found.map(({ entity, root, schema }, i) => {
    const { name, at } = entity;
    indexes.set(`${schema}${name}`, i);
    // Dos nombres tapados por llevar una clave pueden coincidir.
    const base = `e:${at.path}#${name}`;
    const seen = ids.get(base) ?? 0;
    ids.set(base, seen + 1);
    const id = seen === 0 ? base : `${base}~${seen}`;
    const own = { id, label: name, rows: rows(entity), ref: null };
    return { ...own, type: "entity", path: at.path, folder: root };
  });

  const lines: Line[] = [];
  for (const [from, { entity, schema }] of found.entries()) {
    for (const { toEntity, fromFields, cardinality } of entity.relations) {
      const to = indexes.get(`${schema}${toEntity}`);
      if (to === undefined) continue;
      const label = fromFields.length > 0 ? cut(fromFields.join(", ")) : null;
      const line = { from, to, kind: cardinality, label };
      lines.push({ ...line, confidence: "exact", inCycle: false, weight: 1, tag: 0 });
    }
  }
  lines.sort((a, b) => a.from - b.from || a.to - b.to || text(a.label ?? "", b.label ?? ""));
  // Cada relación es su propia línea, también si dos se escriben igual.
  for (const [i, line] of lines.entries()) line.tag = i;

  return assemble("entities", boxes, lines, { groups, root: folder ?? "", closes: true });
}
