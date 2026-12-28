// Límites de los fallos 16 y 84 de la 3.9.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sql } from "./schema-helpers";

describe("fallo 84: un índice en línea de SQL Server no es una columna", () => {
  it.each([
    ["index ix unique clustered (name)", "  name text null uq"],
    ["index ix unique nonclustered (name)", "  name text null uq"],
    ["index ix unique (name)", "  name text null uq"],
    ["index ix nonclustered hash (name) with (bucket_count = 8)", "  name text null"],
    ["index ix clustered columnstore", "  name text null"],
  ])("fallo 84: %s", (item, column) => {
    expect(sql(`create table t (name text, ${item});`).tables).toEqual(["t", column]);
  });
});

describe("fallo 16: `DROP SCHEMA … CASCADE` quita esos esquemas y ningún otro", () => {
  it("fallo 16: fast-check, con cualquier reparto de tablas", async () => {
    const schema = fc.constantFrom("a", "b", "c");
    await fc.assert(
      fc.property(
        fc.array(schema, { minLength: 1, maxLength: 8 }),
        fc.uniqueArray(schema, { minLength: 1 }),
        fc.boolean(),
        (tables, dropped, ifExists) => {
          const created = tables.map((s, i) => `create table ${s}.t${i} (id int);`).join("\n");
          const guard = ifExists ? "if exists " : "";
          const text = `${created}\ndrop schema ${guard}${dropped.join(", ")} cascade;`;
          const left = tables.flatMap((s, i) => (dropped.includes(s) ? [] : [`${s}.t${i}`]));
          expect(sql(text).tables.filter((line) => !line.startsWith("  "))).toEqual(left);
        },
      ),
    );
  });
});
