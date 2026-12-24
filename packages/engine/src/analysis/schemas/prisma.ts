// Los modelos de un esquema de Prisma, que pueden repartirse en varios archivos (R1 a R4 de la 2.6).
import type { DataEntity, Diagnostic, EntityField, EntityRelation } from "../../model/project";
import { blocksOf, type Field, type Model, modelOf } from "./prisma-blocks";
import { MAX_FIELDS, MAX_NAME, Report } from "./report";

const SCALARS = new Set([
  ...["String", "Boolean", "Int", "BigInt", "Float", "Decimal", "DateTime", "Json", "Bytes"],
  "Unsupported",
]);

/** Lo que se ha declarado en el esquema, por nombre. */
interface Declared {
  models: Map<string, Model>;
  views: Set<string>;
  /** `enum` y `type`: sus campos son columnas. */
  values: Set<string>;
  /** Los que no caben. */
  ignored: Set<string>;
}

function declare(
  files: Iterable<readonly [string, string]>,
  maxTables: number,
  found: Diagnostic[],
): Declared {
  const declared: Declared = {
    models: new Map(),
    views: new Set(),
    values: new Set(),
    ignored: new Set(),
  };
  for (const [path, text] of files) {
    const report = new Report(path, text, found);
    for (const block of blocksOf(text, report)) {
      const { kind, name, start, end } = block;
      if (kind === "enum" || kind === "type") declared.values.add(name);
      else if (kind === "view") declared.views.add(name);
      else if (kind !== "model") continue;
      else if (name.length > MAX_NAME) report.add("block", start, end);
      else if (declared.models.has(name)) report.add("twice", start, end, name);
      else if (declared.models.size >= maxTables) {
        declared.ignored.add(name);
        report.limit({ limit: "entities" });
      } else declared.models.set(name, modelOf(block));
    }
  }
  return declared;
}

const isColumn = ({ type }: Field, { models, values }: Declared): boolean =>
  !models.has(type) && (SCALARS.has(type) || values.has(type));

interface Table {
  model: Model;
  columns: Map<string, EntityField>;
  /** Cada relación, con la posición de su campo. */
  relations: { at: number; relation: EntityRelation }[];
  /** Columnas únicas por sí solas, y conjuntos únicos. */
  single: Set<string>;
  sets: Set<string>;
  truncated: boolean;
}

const setKey = (names: readonly string[]): string => [...new Set(names)].sort().join("\u0000");

function tableOf(model: Model, declared: Declared): Table {
  const table: Table = {
    model,
    columns: new Map(),
    relations: [],
    single: new Set(),
    sets: new Set(),
    truncated: false,
  };
  const id = new Set(model.id);
  const uniques = new Set(model.uniques.flatMap((names) => (names.length === 1 ? names : [])));
  for (const field of model.fields) {
    if (!isColumn(field, declared)) continue;
    if (table.columns.size >= MAX_FIELDS) {
      table.truncated = true;
      model.report.limit({ limit: "entity-fields" });
      break;
    }
    const primaryKey = field.id || id.has(field.name);
    const unique = field.unique || uniques.has(field.name);
    table.columns.set(field.name, {
      name: field.name,
      type: field.list ? `${field.type}[]` : field.type,
      nullable: field.optional && !primaryKey,
      primaryKey,
      unique,
    });
    if (unique || field.id) table.single.add(field.name);
  }
  for (const names of [model.id, ...model.uniques]) {
    if (names.length === 1) table.single.add(names[0] as string);
    if (names.length > 0) table.sets.add(setKey(names));
  }
  return table;
}

/** Un campo de relación y la tabla en la que está. */
interface End {
  table: Table;
  field: Field;
  at: number;
}

/** Las dos puntas de cada relación: las une el nombre y la pareja de modelos. */
function pairs(tables: ReadonlyMap<string, Table>, declared: Declared): End[][] {
  const found = new Map<string, End[]>();
  for (const table of tables.values()) {
    const { model } = table;
    for (const [at, field] of model.fields.entries()) {
      if (isColumn(field, declared)) continue;
      const { type, start, end, relation } = field;
      if (!declared.models.has(type)) {
        // Las vistas no son tablas, y de lo que no cabe ya se ha avisado.
        if (declared.views.has(type) || declared.ignored.has(type)) continue;
        if (relation?.fields.length) model.report.add("foreign", start, end, type);
        else model.report.add("relation", start, end, model.name);
        continue;
      }
      const key = JSON.stringify([relation?.name ?? "", ...[model.name, type].sort()]);
      const ends = found.get(key);
      if (ends) ends.push({ table, field, at });
      else found.set(key, [{ table, field, at }]);
    }
  }
  return [...found.values()];
}

/** Dos listas enfrentadas son muchos a muchos; si no, manda la punta que dice `fields`. */
function relate(ends: readonly End[], tables: ReadonlyMap<string, Table>): void {
  const add = ({ table, field, at }: End, cardinality: EntityRelation["cardinality"]) => {
    const { fields = [], references = [] } = field.relation ?? {};
    const relation = {
      toEntity: field.type,
      fromFields: fields,
      toFields: references,
      cardinality,
    };
    table.relations.push({ at, relation });
  };
  const first = ends.find(({ field }) => field.list);
  const other = ends.find(
    (end) =>
      end !== first &&
      end.field.list &&
      end.table.model.name === first?.field.type &&
      end.field.type === first.table.model.name,
  );
  if (first && other) {
    add(first, "many-to-many");
    return;
  }

  const owners = ends.filter(({ field }) => field.relation && field.relation.fields.length > 0);
  if (owners.length === 0) {
    const [{ table, field }] = ends as [End, ...End[]];
    table.model.report.add("relation", field.start, field.end, table.model.name);
  }
  for (const owner of owners) {
    const { table, field } = owner;
    const { fields, references } = field.relation as NonNullable<Field["relation"]>;
    const target = tables.get(field.type) as Table;
    const exists = (side: Table, names: string[]) =>
      side.truncated || names.every((name) => side.columns.has(name));
    if (
      fields.length !== references.length ||
      !exists(table, fields) ||
      !exists(target, references)
    ) {
      table.model.report.add("relation", field.start, field.end, table.model.name);
      continue;
    }
    const isOne = fields.some((name) => table.single.has(name)) || table.sets.has(setKey(fields));
    add(owner, isOne ? "one-to-one" : "one-to-many");
  }
}

export function readPrisma(
  files: Iterable<readonly [string, string]>,
  maxTables: number,
  found: Diagnostic[],
): DataEntity[] {
  const declared = declare(files, maxTables, found);
  const tables = new Map(
    [...declared.models].map(([name, model]) => [name, tableOf(model, declared)]),
  );
  for (const ends of pairs(tables, declared)) relate(ends, tables);
  return [...tables.values()].map(({ model, columns, relations }) => ({
    name: model.name,
    source: "prisma",
    fields: [...columns.values()],
    relations: relations.sort((a, b) => a.at - b.at).map(({ relation }) => relation),
    at: { path: model.report.path, span: model.report.span(model.start, model.end) },
  }));
}
