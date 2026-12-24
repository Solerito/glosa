// R8b, R9, R10 y R12 de la 2.6: índices únicos, bloques `DO`, `DELIMITER`, el `.prisma` en su
// subcarpeta y lo que se queda sin cerrar.
import { describe, expect, it } from "vitest";
import { readSchemas } from "../src/analysis/schemas/read";
import { analyze } from "./analyze-helpers";
import { describeEntities, prisma, sql } from "./schema-helpers";

describe("R8b: índices únicos", () => {
  it("cuentan como UNIQUE; los de expresiones, con WHERE o sin UNIQUE, no", () => {
    const found = sql(`
      CREATE TABLE "User" ("id" int PRIMARY KEY, "email" text, "nick" text, "a" int, "b" int);
      CREATE TABLE "Profile" ("userId" int REFERENCES "User", "x" int, "y" int,
        FOREIGN KEY ("x", "y") REFERENCES "User" ("a", "b"));
      CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ON ONLY public."User" USING btree ("a" DESC NULLS LAST);
      CREATE UNIQUE INDEX lower_nick ON "User" (lower("nick"));
      CREATE UNIQUE INDEX sum ON "User" (("a" + "b"));
      CREATE UNIQUE INDEX partial ON "User" ("b") INCLUDE ("a") WHERE "b" > 0;
      CREATE INDEX plain ON "User" ("nick");
      CREATE UNIQUE INDEX on_view ON some_materialized_view (id);
      CREATE UNIQUE INDEX "Profile_userId_key" ON "Profile"("userId");
      CREATE UNIQUE INDEX "Profile_x_y_key" ON "Profile"("x", "y");
    `);

    expect(found).toEqual({
      problems: [],
      tables: [
        "User",
        "  id int pk",
        "  email text null uq",
        "  nick text null",
        "  a int null uq",
        "  b int null",
        "Profile",
        "  userId int null uq",
        "  x int null",
        "  y int null",
        "  userId => User.id 1:1",
        "  x,y => User.a,b 1:1",
      ],
    });
  });

  it("DROP INDEX lo quita, también tras renombrarlo y con `ON tabla`", () => {
    const found = sql(`
      CREATE TABLE t (a int, b int, c int, d int, e int, f int, g int UNIQUE);
      CREATE UNIQUE INDEX a_key ON t (a);
      CREATE UNIQUE INDEX b_key USING BTREE ON t (b(10));
      CREATE UNIQUE NONCLUSTERED INDEX [c_key] ON [dbo].[t] ([c] ASC) WITH (PAD_INDEX = OFF) ON [PRIMARY];
      CREATE UNIQUE INDEX d_key ON t (d);
      CREATE UNIQUE INDEX e_key ON t (e);
      CREATE UNIQUE INDEX f_key ON t (f);
      DROP INDEX CONCURRENTLY IF EXISTS public.a_key, never CASCADE;
      DROP INDEX b_key ON t;
      DROP INDEX [c_key] ON [dbo].[t];
      ALTER INDEX d_key RENAME TO d_new;
      DROP INDEX d_new;
      DROP INDEX t.e_key;
      ALTER TABLE t RENAME INDEX f_key TO f_new, DROP INDEX f_new;
    `);

    expect(found).toEqual({
      problems: [],
      tables: [
        "t",
        "  a int null",
        "  b int null",
        "  c int null",
        "  d int null",
        "  e int null",
        "  f int null",
        "  g int null uq",
      ],
    });
  });

  it("sp_rename de un índice", () => {
    const found = sql(`
      CREATE TABLE t (a int);
      CREATE UNIQUE INDEX old_key ON t (a);
      EXEC sp_rename 'dbo.t.old_key', 'new_key', 'INDEX';
      DROP INDEX new_key;
    `);

    expect(found).toEqual({ problems: [], tables: ["t", "  a int null"] });
  });

  it("borrar la tabla deja libre el nombre de su índice", () => {
    const found = sql(`
      CREATE TABLE t (a int);
      CREATE UNIQUE INDEX k ON t (a);
      DROP TABLE t;
      CREATE TABLE t (b int);
      CREATE UNIQUE INDEX IF NOT EXISTS k ON t (b);
    `);

    expect(found).toEqual({ problems: [], tables: ["t", "  b int null uq"] });
  });
});

describe("R9: bloques DO", () => {
  it("sus claves ajenas se aplican y repetidas no se duplican", () => {
    const found = sql(`
      CREATE TABLE a (id int PRIMARY KEY);
      CREATE TABLE b (a_id int, c_id int);
      DO $$ BEGIN
       ALTER TABLE "b" ADD CONSTRAINT "b_a_fk" FOREIGN KEY ("a_id") REFERENCES "public"."a"("id");
      EXCEPTION
       WHEN duplicate_object THEN null;
      END $$;
      DO $$ BEGIN
       ALTER TABLE "b" ADD CONSTRAINT "b_a_fk" FOREIGN KEY ("a_id") REFERENCES "a"("id");
      EXCEPTION WHEN duplicate_object THEN null; END $$;
      ALTER TABLE b ADD FOREIGN KEY (a_id) REFERENCES a;
    `);

    expect(found).toEqual({
      problems: [],
      tables: ["a", "  id int pk", "b", "  a_id int null", "  c_id int null", "  a_id => a.id 1:N"],
    });
  });

  it("y al borrar la restricción repetida desaparece", () => {
    const found = sql(`
      CREATE TABLE a (id int PRIMARY KEY);
      CREATE TABLE b (a_id int, CONSTRAINT fk FOREIGN KEY (a_id) REFERENCES a);
      DO $x$ BEGIN ALTER TABLE b ADD CONSTRAINT fk FOREIGN KEY (a_id) REFERENCES a; END $x$;
      ALTER TABLE b DROP CONSTRAINT fk;
    `);

    expect(found).toEqual({ problems: [], tables: ["a", "  id int pk", "b", "  a_id int null"] });
  });

  it("lo que ya existe o falta, dentro de un IF, no es un aviso", () => {
    const found = sql(`
      CREATE TABLE a (id int, old int);
      DO $$
      DECLARE n int;
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'a') THEN
          CREATE TABLE a (id int);
        END IF;
        IF NOT EXISTS (SELECT 1) THEN ALTER TABLE a ADD COLUMN old int;
        ELSIF true THEN ALTER TABLE a ADD COLUMN extra int; END IF;
        ALTER TABLE a DROP COLUMN gone;
        ALTER TABLE a DROP CONSTRAINT gone;
        CREATE TABLE c (id int);
      END $$;
    `);

    expect(found).toEqual({
      problems: [],
      tables: ["a", "  id int null", "  old int null", "  extra int null", "c", "  id int null"],
    });
  });

  it("lo demás que toque tablas no se aplica y se dice, con su línea", () => {
    const found = sql(`CREATE TABLE a (id int);
      DO $$ BEGIN
        DROP TABLE a;
        EXECUTE format('ALTER TABLE %I ADD x int', 'a');
        ALTER TABLE unknown ADD x int;
      END $$;
      DO 'BEGIN DROP TABLE a; END';`);

    expect(found.tables).toEqual(["a", "  id int null"]);
    expect(found.problems.sort()).toEqual([
      "db/schema.sql:3 sentencia sobre tablas que no se entiende",
      "db/schema.sql:4 sentencia sobre tablas que no se entiende",
      "db/schema.sql:5 tabla que no se ha visto crear [unknown]",
      "db/schema.sql:7 sentencia sobre tablas que no se entiende",
    ]);
  });
});

describe("R9: DELIMITER", () => {
  it("cambia el separador: los `;` de un procedimiento no cortan", () => {
    const found = sql(`
      CREATE TABLE a (id int);
      DELIMITER $$
      CREATE DEFINER=root@localhost PROCEDURE p()
      BEGIN
        SELECT 1;
        CREATE TABLE no1 (id int);
        DROP TABLE a;
      END $$
      CREATE TRIGGER t BEFORE INSERT ON a FOR EACH ROW BEGIN
        ALTER TABLE a ADD no int;
      END$$
      DELIMITER ;
      CREATE TABLE b (id int);
      delimiter //
      CREATE TABLE c (id int)//
      DELIMITER ;;
      CREATE TABLE d (id int);;
      DELIMITER ;
      CREATE TABLE e (delimiter text,
        delimiter2 int);
    `);

    expect(found).toEqual({
      problems: [],
      tables: [
        ...["a", "  id int null", "b", "  id int null", "c", "  id int null", "d", "  id int null"],
        ...["e", "  delimiter text null", "  delimiter2 int null"],
      ],
    });
  });
});

describe("R10: el `.prisma` en su propia subcarpeta", () => {
  const files: [string, string][] = [
    ["api/prisma/schema/user.prisma", "model User {\n  id Int @id\n}"],
    ["api/prisma/migrations/1_init/migration.sql", 'CREATE TABLE "User" (id int);'],
  ];
  const lock = "api/prisma/migrations/migration_lock.toml";
  const names = (paths: string[]) => describeEntities(readSchemas(files, paths).entities);

  it("con `migration_lock.toml`, las migraciones de al lado no se leen", () => {
    expect(names([lock])).toEqual(["User", "  id Int pk"]);
  });

  it("sin él, o si es de otra carpeta, sí", () => {
    const both = ["User", "  id int null", "User", "  id Int pk"];

    expect(names([])).toEqual(both);
    expect(names(["api/other/migrations/migration_lock.toml"])).toEqual(both);
  });

  it("en el análisis, aunque el `.toml` no se lea", async () => {
    const { model } = await analyze({
      "a.ts": "export const a = 1;",
      "prisma/schema/user.prisma": "model User {\n  id Int @id\n}",
      "prisma/migrations/1_init/migration.sql": 'CREATE TABLE "User" (id int);',
      "prisma/migrations/migration_lock.toml": 'provider = "postgresql"',
    });

    expect(model.entities.map(({ source }) => source)).toEqual(["prisma"]);
  });
});

describe("R12: lo que se queda sin cerrar", () => {
  it.each([
    ["una cadena", "INSERT INTO a VALUES ('x);\nCREATE TABLE no (id int);"],
    ["un nombre", 'SELECT "x;\nCREATE TABLE no (id int);'],
    ["un comentario", "/* sin cerrar\nCREATE TABLE no (id int);"],
    ["un `$$`", "SELECT $$ x;\nCREATE TABLE no (id int);"],
  ])("%s da su aviso en la línea donde empieza", (_, broken) => {
    expect(sql(`CREATE TABLE a (id int);\n${broken}`)).toEqual({
      tables: ["a", "  id int null"],
      problems: ["db/schema.sql:2 cadena o comentario sin cerrar"],
    });
  });

  it("también dentro de un bloque DO", () => {
    const found = sql("\nDO $$\nBEGIN\n  RAISE NOTICE 'x;\nEND $$;");

    expect(found.problems).toEqual(["db/schema.sql:4 cadena o comentario sin cerrar"]);
  });

  it("y en Prisma", () => {
    const found = prisma('model A {\n  id Int @id\n  x String @default("a)\n  y Int\n}');

    expect(found).toEqual({
      tables: ["A", "  id Int pk", "  x String", "  y Int"],
      problems: ["prisma/schema.prisma:3 cadena o comentario sin cerrar"],
    });
  });
});

describe("R15: una columna repetida en una clave", () => {
  it("cuenta una vez", () => {
    const found = sql("CREATE TABLE a (x int, UNIQUE (x, x, x), FOREIGN KEY (x, x) REFERENCES a);");

    expect(found.tables).toEqual(["a", "  x int null uq", "  x => a. 1:1"]);
  });
});
