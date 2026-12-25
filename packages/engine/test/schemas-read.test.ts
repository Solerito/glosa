// Qué archivos forman un esquema y en qué orden se aplican (R7, R10 y R11 de la 2.6).
import { describe, expect, it } from "vitest";
import { describeDiagnostics, describeEntities, read } from "./schema-helpers";

const found = (files: Record<string, string>) => {
  const { entities, diagnostics } = read(files);
  return { tables: describeEntities(entities), problems: describeDiagnostics(diagnostics) };
};

describe("R7: esquemas", () => {
  it("las migraciones se aplican por ruta, con los números como números", () => {
    const migrations = {
      "db/migrations/10_last/up.sql": "ALTER TABLE a ALTER COLUMN x TYPE bigint;",
      "db/migrations/2_second/up.sql": "ALTER TABLE a ADD x int;",
      "db/migrations/1_first.sql": "CREATE TABLE a (id int);",
      "db/migrations/1_first.down.sql": "DROP TABLE a;",
      "db/migrations/2_second/down.sql": "DROP TABLE a;",
      "db/migrations/2_second/Down.SQL": "DROP TABLE a;",
    };

    expect(found(migrations)).toEqual({
      tables: ["a", "  id int null", "  x bigint null"],
      problems: [],
    });
  });

  it.each(["migration", "migrate", "Migrations"])("también cuelgan de `%s`", (folder) => {
    const files = {
      [`${folder}/a/1.sql`]: "CREATE TABLE t (id int);",
      [`${folder}/b/2.sql`]: "ALTER TABLE t ADD x int;",
    };

    expect(found(files).problems).toEqual([]);
    expect(found(files).tables).toEqual(["t", "  id int null", "  x int null"]);
  });

  it("sin carpeta de migraciones, cada carpeta es un esquema", () => {
    const files = {
      "one/1.sql": "CREATE TABLE t (id int);",
      "two/2.sql": "ALTER TABLE t ADD x int;",
    };

    expect(found(files)).toEqual({
      tables: ["t", "  id int null"],
      problems: ["two/2.sql:1 tabla que no se ha visto crear [t]"],
    });
  });
});

describe("R10: con Prisma mandan sus modelos", () => {
  const model = "model User { id Int @id }";
  const create = 'CREATE TABLE "User" (id int);';

  it("las migraciones que cuelgan de su carpeta no se leen; lo demás, sí", () => {
    const files = {
      "api/prisma/schema.prisma": model,
      "api/prisma/migrations/1_init/migration.sql": create,
      "api/prisma/seed/a.sql": "CREATE TABLE seed (id int);",
      "other/migrations/1.sql": "CREATE TABLE other (id int);",
    };

    expect(found(files).tables).toEqual([
      "User",
      "  id Int pk",
      "seed",
      "  id int null",
      "other",
      "  id int null",
    ]);
  });

  it("con el `.prisma` en la raíz, ninguna migración", () => {
    const files = { "schema.prisma": model, "migrations/1.sql": create };

    expect(found(files).tables).toEqual(["User", "  id Int pk"]);
  });
});

describe("R11: dos esquemas", () => {
  it("con tablas del mismo nombre no se mezclan y cada relación va a la suya", () => {
    const schema = (type: string) =>
      `CREATE TABLE user (id ${type} PRIMARY KEY); CREATE TABLE post (u ${type} REFERENCES user);`;
    const { entities, diagnostics } = read({
      "a/s.sql": schema("int"),
      "b/s.sql": schema("text"),
      "a/s.prisma": "model user { id Int @id }",
    });

    expect(diagnostics).toEqual([]);
    expect(entities.map(({ name, source, at }) => `${name} ${source} ${at.path}`)).toEqual([
      "user prisma a/s.prisma",
      "user sql a/s.sql",
      "post sql a/s.sql",
      "user sql b/s.sql",
      "post sql b/s.sql",
    ]);
  });
});

describe("el origen de cada tabla", () => {
  it("es la sentencia que la crea, también tras renombrarla", () => {
    const text = "\n  CREATE TABLE a (\n    id int\n  );\nALTER TABLE a RENAME TO b;";
    const [table] = read({ "s.sql": text }).entities;

    expect(table?.name).toBe("b");
    expect(table?.at.path).toBe("s.sql");
    const { span } = table?.at ?? {};
    expect(span).toMatchObject({ startLine: 2, startColumn: 2, endLine: 4, endColumn: 3 });
    expect(text.slice(span?.startOffset, span?.endOffset)).toBe(
      "CREATE TABLE a (\n    id int\n  );".slice(0, -1),
    );
  });

  it("los archivos con algo sin entender quedan apuntados", () => {
    const { partial } = read({
      "a/ok.sql": "CREATE TABLE a (id int);",
      "b/bad.sql": "ALTER TABLE nope ADD x int;",
    });

    expect([...partial]).toEqual(["b/bad.sql"]);
  });
});

describe("R1 y R5: único es lo que se declara único, sea o no parte de la clave", () => {
  const expected = ["a", "  x int pk uq", "  y int pk"];

  it("en SQL", () => {
    const text = "CREATE TABLE a (x int, y int, PRIMARY KEY (x, y), UNIQUE (x));";

    expect(found({ "s.sql": text }).tables).toEqual(expected);
  });

  it("en Prisma", () => {
    const text = "model a {\n  x int\n  y int\n  @@id([x, y])\n  @@unique([x])\n}\nenum int { A }";

    expect(found({ "s.prisma": text }).tables).toEqual(expected);
  });
});
