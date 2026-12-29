// Fallos de la 3.9 en la lectura de SQL. Lo esperado es lo que hacen las bases de datos.
import { describe, expect, it } from "vitest";
import { sql } from "./schema-helpers";

const columns = (text: string) => sql(text).tables.slice(1);

describe("fallo 16: `DROP SCHEMA … CASCADE` se lleva sus tablas", () => {
  const schema = [
    "create table s.a (id int);",
    "create table s.b (id int);",
    "create table t.c (id int);",
    "create table d (id int);",
  ].join("\n");
  const names = (text: string) =>
    sql(`${schema}\n${text}`).tables.filter((line) => !line.startsWith("  "));

  it.each([
    ["drop schema s cascade;", ["t.c", "d"]],
    ["DROP SCHEMA IF EXISTS s, t CASCADE;", ["d"]],
    ["drop schema public cascade;", ["s.a", "s.b", "t.c"]],
    ["drop schema s;", ["s.a", "s.b", "t.c", "d"]],
    ["drop schema s restrict;", ["s.a", "s.b", "t.c", "d"]],
  ])("fallo 16: %s", (statement, left) => {
    expect(names(statement)).toEqual(left);
    expect(sql(`${schema}\n${statement}`).problems).toEqual([]);
  });

  it("fallo 16: la tabla renombrada sigue en su esquema, y la clave que apuntaba se va", () => {
    const found = sql(
      [
        "create table s.a (id int primary key);",
        "create table d (a int references s.a);",
        "alter table s.a rename to z;",
        "drop schema s cascade;",
      ].join("\n"),
    );
    expect(found).toEqual({ tables: ["d", "  a int null"], problems: [] });
  });
});

describe("fallo 28: un `ALTER TABLE` de una vista o una secuencia no avisa", () => {
  it.each([
    "create view v as select 1;\nalter table v owner to x;",
    "CREATE OR REPLACE VIEW public.v AS\nSELECT id FROM t;\nALTER TABLE public.v OWNER TO x;",
    "create materialized view if not exists v as table t;\nalter table v owner to x;",
    "create sequence s;\nalter table s owner to x;",
    "CREATE TEMPORARY SEQUENCE public.s START 1;\nALTER TABLE public.s OWNER TO x;",
  ])("fallo 28: %s", (text) => {
    expect(sql(text)).toEqual({ tables: [], problems: [] });
  });

  it("fallo 28: de una tabla que no se ha visto, sigue avisando", () => {
    expect(sql("alter table v owner to x;").problems).toEqual([
      "db/schema.sql:1 tabla que no se ha visto crear [v]",
    ]);
  });
});

describe("fallo 84: un índice o un periodo no es una columna", () => {
  const unique = ["  name text null uq"];

  it.each([
    "create table t (name text, unique nulls not distinct (name));",
    "create table t (name text, UNIQUE NULLS DISTINCT (name));",
    "create table t (name text);\nalter table t add unique nulls not distinct (name);",
    "create table t (name text, constraint u unique nulls not distinct (name));",
  ])("fallo 84: %s", (text) => {
    expect(columns(text)).toEqual(unique);
    expect(sql(text).problems).toEqual([]);
  });

  it.each([
    "create table t (name text, period for system_time (a, b));",
    "create table t (name text, fulltext index ft (name));",
    "create table t (name text, spatial index sp (name));",
    "create table t (name text, fulltext key ft (name));",
    "create table t (name text, index ix nonclustered (name));",
    "create table t (name text, index ix clustered columnstore (name));",
    "create table t (name text, key ix using btree (name));",
    "create table t (name text);\nalter table t add fulltext index ft (name);",
    "create table t (name text);\nalter table t add spatial index sp (name);",
    "create table t (name text);\nalter table t add index ix nonclustered (name);",
    "create table t (name text);\nalter table t add period for system_time (a, b);",
  ])("fallo 84: %s", (text) => {
    expect(columns(text)).toEqual(["  name text null"]);
    expect(sql(text).problems).toEqual([]);
  });
});

describe("fallo 92: una columna llamada `key` no es un índice", () => {
  const table = "create table t (id int, key text);\n";

  it.each([
    ["alter table t drop key;", ["  id int null"]],
    ["alter table t drop key cascade;", ["  id int null"]],
    ["alter table t rename key to clave;", ["  id int null", "  clave text null"]],
  ])("fallo 92: %s", (statement, left) => {
    expect(columns(table + statement)).toEqual(left);
    expect(sql(table + statement).problems).toEqual([]);
  });

  it("fallo 92: `key check (…)` es una columna", () => {
    expect(columns("create table t (key check (key <> ''), id int);")).toEqual([
      "  key null",
      "  id int null",
    ]);
  });

  it.each(["drop key u", "drop index u"])(
    "fallo 92: `%s` de MySQL sigue quitando el índice",
    (w) => {
      expect(columns(`create table t (a int, unique key u (a));\nalter table t ${w};`)).toEqual([
        "  a int null",
      ]);
    },
  );

  it("fallo 92: `rename key a to b` de MySQL sigue renombrando el índice", () => {
    const text = [
      "create table t (a int, unique key u (a));",
      "alter table t rename key u to v;",
      "alter table t drop key v;",
    ].join("\n");
    expect(columns(text)).toEqual(["  a int null"]);
    expect(sql(text).problems).toEqual([]);
  });
});

describe("fallo 93: los tipos que empiezan por el signo llegan enteros", () => {
  it("fallo 93: tres columnas", () => {
    const text =
      "create table t (a UNSIGNED BIG INT, b signed integer not null, c unsigned big int default 0);";
    expect(columns(text)).toEqual([
      "  a UNSIGNED BIG INT null",
      "  b signed integer",
      "  c unsigned big int null",
    ]);
  });
});

describe("fallo 84: `INDEX` de SQL Server, con `UNIQUE` y sin él", () => {
  it("fallo 84: con `ALTER TABLE`, y la columna queda única", () => {
    const text = "create table t (name text);\nalter table t add index ix unique clustered (name);";
    expect(columns(text)).toEqual(["  name text null uq"]);
    expect(sql(text).problems).toEqual([]);
  });

  it("fallo 84: un índice filtrado no hace única la columna", () => {
    const item = "index ix unique nonclustered (name) where name is not null";
    expect(columns(`create table t (name text, ${item});`)).toEqual(["  name text null"]);
  });

  it.each([
    ["key text unique", "  key text null uq"],
    ["key int unique", "  key int null uq"],
    ["index varchar(10)", "  index varchar(10) null"],
    ["[index] int unique clustered", "  index int null uq"],
  ])("fallo 84: `%s` es una columna", (item, expected) => {
    expect(columns(`create table t (${item});`)).toEqual([expected]);
  });
});
