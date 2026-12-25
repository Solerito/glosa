// Lee esquemas escritos en la prueba y los cuenta en líneas, para compararlos con los escritos a mano.
import { readSchemas } from "../src/analysis/schemas/read";
import type { DataEntity, Diagnostic } from "../src/model/project";

export const read = (files: Record<string, string>) => readSchemas(Object.entries(files));

const CARDINALITY = { "one-to-one": "1:1", "one-to-many": "1:N", "many-to-many": "N:M" };

/** `nombre tipo [null] [pk] [uq]` por campo y `campos => tabla.campos 1:N` por relación. */
export function describeEntities(entities: readonly DataEntity[]): string[] {
  return entities.flatMap(({ name, fields, relations }) => [
    name,
    ...fields.map((field) =>
      [
        " ",
        field.name,
        ...(field.type === "" ? [] : [field.type]),
        ...(field.nullable ? ["null"] : []),
        ...(field.primaryKey ? ["pk"] : []),
        ...(field.unique ? ["uq"] : []),
      ].join(" "),
    ),
    ...relations.map(
      ({ fromFields, toEntity, toFields, cardinality }) =>
        `  ${fromFields.join(",")} => ${toEntity}.${toFields.join(",")} ${CARDINALITY[cardinality]}`,
    ),
  ]);
}

/** `ruta:línea problema [tabla]` */
export const describeDiagnostics = (diagnostics: readonly Diagnostic[]): string[] =>
  diagnostics.map(({ code, params, at }) =>
    [
      `${at?.path}:${at?.span?.startLine ?? "-"}`,
      code === "schema-unsupported" ? String(params.problem) : `limit ${params.limit}`,
      ...(params.table === undefined ? [] : [`[${params.table}]`]),
    ].join(" "),
  );

/** Las tablas de un solo archivo SQL y sus avisos. */
export function sql(text: string) {
  const { entities, diagnostics } = read({ "db/schema.sql": text });
  return { tables: describeEntities(entities), problems: describeDiagnostics(diagnostics) };
}

export function prisma(text: string) {
  const { entities, diagnostics } = read({ "prisma/schema.prisma": text });
  return { tables: describeEntities(entities), problems: describeDiagnostics(diagnostics) };
}
