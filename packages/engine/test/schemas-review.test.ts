// Lo corregido tras la revisión de la 2.6 que no tenía prueba en `schemas-limits.test.ts`.
import { describe, expect, it } from "vitest";
import { buildDiagram } from "../src";
import { analyze } from "./analyze-helpers";
import { describeDiagnostics, describeEntities, read, sql } from "./schema-helpers";

const lines = (...rows: string[]) => rows.join("\n");

function project(files: Record<string, string>) {
  const { entities, diagnostics } = read(files);
  return { tables: describeEntities(entities), problems: describeDiagnostics(diagnostics) };
}

describe("migraciones (R7)", () => {
  it("lo que va tras «down» no se aplica hasta la siguiente «up», aunque falte el `;`", () => {
    expect(
      sql(
        lines(
          "-- +goose Down",
          "DROP TABLE a;",
          "-- +goose Up",
          "CREATE TABLE a (id int)",
          "  -- +goose Down",
          "DROP TABLE a;",
          "-- +goose Up",
          "ALTER TABLE a ADD x int;",
        ),
      ),
    ).toEqual({ tables: ["a", "  id int null", "  x int null"], problems: [] });
  });

  it("una marca dentro de una cadena no es una marca", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE a (x text DEFAULT '",
          "-- migrate:down",
          "');",
          "CREATE TABLE b (id int);",
        ),
      ).tables,
    ).toEqual(["a", "  x text null", "b", "  id int null"]);
  });

  it("Flyway: por versión aunque estén en carpetas distintas, `R__` al final y `U…__` fuera", () => {
    expect(
      project({
        "db/migration/R__views.sql": "ALTER TABLE a ADD r int;",
        "db/migration/old/V1.9__a.sql": "CREATE TABLE a (id int);",
        "db/migration/new/V1.10__b.sql": "ALTER TABLE a ADD x int;",
        "db/migration/new/U1.10__b.sql": "DROP TABLE a;",
        "db/migration/V2__c.sql": "ALTER TABLE a ADD y int;",
      }),
    ).toEqual({
      tables: ["a", "  id int null", "  x int null", "  y int null", "  r int null"],
      problems: [],
    });
  });
});

describe("lo que se quita (R6)", () => {
  it("una clave ajena a una columna que no está se avisa y no da relación", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE a (id int PRIMARY KEY);",
          "CREATE TABLE b (x int REFERENCES a (nope));",
        ),
      ),
    ).toEqual({
      tables: ["a", "  id int pk", "b", "  x int null"],
      problems: ["db/schema.sql:2 columna o restricción que no aparece [a]"],
    });
  });

  it("borrar y volver a crear la columna apuntada no devuelve la relación", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE u (id int, code text UNIQUE);",
          "CREATE TABLE p (c text REFERENCES u (code));",
          "ALTER TABLE u DROP COLUMN code CASCADE;",
          "ALTER TABLE u ADD code text;",
        ),
      ),
    ).toEqual({
      tables: ["u", "  id int null", "  code text null", "p", "  c text null"],
      problems: [],
    });
  });

  it("`CASCADE` sobre un único solo quita las claves de antes que lo usaban", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE u (id int PRIMARY KEY, code text CONSTRAINT uq UNIQUE);",
          "CREATE TABLE p (c text REFERENCES u (code), i int REFERENCES u);",
          "ALTER TABLE u DROP CONSTRAINT uq CASCADE;",
          "ALTER TABLE u ADD CONSTRAINT uq2 UNIQUE (code);",
          "CREATE TABLE q (c text REFERENCES u (code));",
        ),
      ).tables.filter((line) => line.includes("=>")),
    ).toEqual(["  i => u.id 1:N", "  c => u.code 1:N"]);
  });

  it("borrar la columna de la clave primaria quita las que apuntaban a la tabla sin decir columna", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE u (id int PRIMARY KEY, x int);",
          "CREATE TABLE p (u int REFERENCES u);",
          "ALTER TABLE u DROP COLUMN id CASCADE;",
        ),
      ),
    ).toEqual({ tables: ["u", "  x int null", "p", "  u int null"], problems: [] });
  });

  it("tras la coma, SQL Server cambia de clase: `DROP CONSTRAINT a, COLUMN b`", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE t (id int, b int, CONSTRAINT k UNIQUE (id));",
          "ALTER TABLE t DROP CONSTRAINT k, COLUMN b;",
        ),
      ),
    ).toEqual({ tables: ["t", "  id int null"], problems: [] });
  });

  it("las opciones de la misma sentencia siguen sin ser columnas", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE t (id int, a int, b int);",
          "ALTER TABLE t ADD x int, ENGINE=InnoDB, ALGORITHM INPLACE, LOCK NONE;",
          "ALTER TABLE t ADD y int, FORCE;",
          "ALTER TABLE t ADD z int, CHARACTER SET utf8mb4;",
          "ALTER TABLE t ADD w int, OWNER TO admin;",
          "ALTER TABLE t ADD v int, ENGINE InnoDB, COMMENT 'x', ORDER BY id;",
          "ALTER TABLE t DROP a, LOCK=NONE, ALGORITHM INPLACE;",
          "ALTER TABLE t DROP b, FORCE;",
        ),
      ),
    ).toEqual({
      tables: ["t", ...["id", "x", "y", "z", "w", "v"].map((name) => `  ${name} int null`)],
      problems: [],
    });
  });
});

describe("columnas que se llaman como una opción (R6)", () => {
  it("`reset` tras la coma es una columna, y `RESET (…)` sigue siendo una opción", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE t (id int);",
          "ALTER TABLE t ADD title int, reset int;",
          "ALTER TABLE t ADD x int, RESET (fillfactor);",
        ),
      ),
    ).toEqual({
      tables: ["t", "  id int null", "  title int null", "  reset int null", "  x int null"],
      problems: [],
    });
  });
});

describe("corchetes (R5 y R9)", () => {
  it.each([
    "tags text[] DEFAULT ARRAY['a','b'] NOT NULL",
    "tags bool[] DEFAULT ARRAY[true,false] NOT NULL",
    "tags bool[] DEFAULT ARRAY[ true , false ] NOT NULL",
    "tags int[] NOT NULL DEFAULT ARRAY[ARRAY[1,2],ARRAY[NULL,3]]",
  ])("`%s` es una sola columna y no avisa", (column) => {
    const { tables, problems } = sql(`CREATE TABLE t (${column}, id int);`);

    expect({ rest: tables.slice(2), problems }).toEqual({
      rest: ["  id int null"],
      problems: [],
    });
    expect(tables[1]).toMatch(/^ {2}tags \w+\[\]$/);
  });

  it("un nombre que empieza por cifra y lleva espacios, y los tamaños siguen siendo tamaños", () => {
    expect(sql("CREATE TABLE t ([2024 Sales] int, g int[3][3], h int[1:2]);").tables).toEqual([
      "t",
      "  2024 Sales int null",
      "  g int[][] null",
      "  h int[] null",
    ]);
  });
});

describe("SQL dentro de una cadena (R12)", () => {
  it.each([
    "EXEC('ALTER TABLE t ADD x int')",
    "EXECUTE (N'CREATE TABLE u (id int)')",
    "EXEC sp_executesql N'CREATE TABLE u (id int)'",
    "EXEC sys.sp_executesql N'DROP TABLE t'",
    "SET NOCOUNT ON\nEXEC('ALTER TABLE t ADD x int')",
    "IF 1 = 1\nBEGIN\n  EXEC(N'ALTER TABLE t ADD x int');\nEND",
  ])("`%s` se avisa", (statement) => {
    const { tables, problems } = sql(`CREATE TABLE t (id int);\n${statement};`);

    expect(tables).toEqual(["t", "  id int null"]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("sentencia sobre tablas que no se entiende");
  });

  it("si la cadena no toca las tablas, o no la ejecuta, no se dice nada", () => {
    expect(
      sql(
        lines(
          "EXEC('GRANT SELECT ON t TO x');",
          "EXEC sp_executesql N'SELECT 1';",
          "EXEC sys.sp_addextendedproperty @value = N'CREATE TABLE ghost (a int)';",
        ),
      ).problems,
    ).toEqual([]);
  });
});

describe("temporales y propias de SQLite (R5)", () => {
  it("borrar o cambiar una temporal no toca la tabla que se llama igual", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE users (id int);",
          "CREATE TEMP TABLE users (x int);",
          "ALTER TABLE users ADD y int;",
          "DROP TABLE users;",
          "ALTER TABLE users ADD z int;",
        ),
      ),
    ).toEqual({ tables: ["users", "  id int null", "  z int null"], problems: [] });
  });

  it("la temporal de un archivo no esconde nada en el siguiente", () => {
    expect(
      project({
        "db/migrations/1.sql": "CREATE TABLE a (id int); CREATE TEMPORARY TABLE a (x int);",
        "db/migrations/2.sql": "DROP TABLE a;",
      }),
    ).toEqual({ tables: [], problems: [] });
  });

  it("`DEFAULT CASE … END` no dice nada de la columna", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE t (",
          "  a int DEFAULT CASE WHEN 1 IS NOT NULL THEN 1 ELSE CASE WHEN true THEN 2 END END,",
          "  b int DEFAULT CASE WHEN 1 IS NULL THEN 1 END NOT NULL",
          ");",
        ),
      ),
    ).toEqual({ tables: ["t", "  a int null", "  b int"], problems: [] });
  });

  it("las `sqlite_*` no son del proyecto", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE sqlite_sequence(name,seq);",
          "CREATE TABLE main.sqlite_stat1(tbl,idx,stat);",
          "ALTER TABLE sqlite_sequence ADD x int;",
          "CREATE TABLE t (id int);",
        ),
      ),
    ).toEqual({ tables: ["t", "  id int null"], problems: [] });
  });
});

describe("archivos en UTF-16, como los que guarda SSMS", () => {
  const TEXT = "CREATE TABLE [año] ([id] int PRIMARY KEY)\r\nGO\r\n";

  it.each([
    ["LE", false],
    ["BE", true],
  ])("con BOM, en %s, se leen", async (_, big) => {
    const bytes = new Uint8Array(2 + TEXT.length * 2);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, 0xfeff, !big);
    for (let i = 0; i < TEXT.length; i += 1) {
      view.setUint16(2 + i * 2, TEXT.charCodeAt(i), !big);
    }
    const { model } = await analyze({
      "a.ts": "export const a = 1;\n",
      "db/schema.sql": bytes,
    });

    expect(describeEntities(model.entities)).toEqual(["año", "  id int pk"]);
    expect(model.diagnostics).toEqual([]);
  });
});

describe("grupos cerrados (R14)", () => {
  // Una relación no sale de su esquema, y un esquema es una sola carpeta: no hay línea con un solo
  // extremo dentro de un grupo cerrado, se cierre la carpeta que se cierre.
  const SCHEMA = lines(
    "CREATE TABLE u (id int PRIMARY KEY);",
    "CREATE TABLE p (a int REFERENCES u, b int REFERENCES u);",
  );
  const FILES = {
    "a.ts": "export const a = 1;\n",
    "db/migrations/v1/1.sql": "CREATE TABLE u (id int PRIMARY KEY);",
    "db/migrations/v2/2.sql": "CREATE TABLE p (a int REFERENCES u, b int REFERENCES u);",
    "db/migrations/v2/migrations/1.sql": SCHEMA,
    "db/other/s.sql": SCHEMA,
  };
  const FOLDERS = ["db", "db/migrations", "db/migrations/v2", "db/migrations/v2/migrations"];

  it.each([...FOLDERS, "db/other"])(
    "cerrando `%s`, ninguna línea llega a su caja",
    async (path) => {
      const { model } = await analyze(FILES);
      for (const folder of [null, "db/migrations/v2"]) {
        const graph = buildDiagram(model, {
          kind: "entities",
          folder,
          tests: false,
          groups: new Map([[`g:${path}`, "closed"]]),
        });
        const closed = new Set(
          graph.nodes.filter(({ type }) => type === "folder").map((n) => n.id),
        );

        expect(graph.edges.filter((e) => closed.has(e.from) || closed.has(e.to))).toEqual([]);
      }
    },
  );
});
