// Tipos `long …`, `DROP SCHEMA` de MySQL e índices `HASH` de SQL Server.
import { describe, expect, it } from "vitest";
import { read, sql } from "./schema-helpers";

describe("tipos que empiezan por `long`", () => {
  it.each(["long raw", "long text", "long blob", "long varbinary", "long varchar"])(
    "`%s` sale entero",
    (type) => {
      expect(sql(`CREATE TABLE t (a ${type} NOT NULL);`).tables).toEqual(["t", `  a ${type}`]);
    },
  );

  it("también al cambiar el tipo", () => {
    const text = "CREATE TABLE t (a int);\nALTER TABLE t ALTER COLUMN a TYPE long raw;";
    expect(sql(text).tables).toEqual(["t", "  a long raw null"]);
  });

  it("`long` solo y columnas que se llaman como lo que sigue no cambian", () => {
    const text = "CREATE TABLE t (a long NOT NULL, text text, b long, raw int, big text);";
    expect(sql(text).tables).toEqual([
      "t",
      "  a long",
      "  text text null",
      "  b long null",
      "  raw int null",
      "  big text null",
    ]);
  });

  it("tras otro prefijo, `text` no se une", () => {
    expect(sql("CREATE TABLE t (a big text);").tables).toEqual(["t", "  a big null"]);
  });
});

describe("`DROP SCHEMA` en MySQL", () => {
  const DUMP = [
    "CREATE SCHEMA `shop`;",
    "CREATE TABLE `shop`.`orders` (`id` int PRIMARY KEY);",
    "CREATE TABLE `users` (`id` int PRIMARY KEY);",
    "DROP SCHEMA IF EXISTS `shop`;",
  ].join("\n");

  it("sin `CASCADE` se lleva sus tablas, y las demás se quedan", () => {
    expect(sql(DUMP).tables).toEqual(["users", "  id int pk"]);
  });

  it.each([
    ["AUTO_INCREMENT", "CREATE TABLE shop.a (id int AUTO_INCREMENT PRIMARY KEY);"],
    ["ENGINE=", "CREATE TABLE shop.a (id int) ENGINE=InnoDB;"],
  ])("se reconoce también por `%s`", (_, create) => {
    expect(sql(`${create}\nDROP SCHEMA shop;`).tables).toEqual([]);
  });

  it.each([
    ["sin nada de MySQL", "CREATE TABLE shop.a (id int);\nDROP SCHEMA shop;"],
    ["con `RESTRICT`", "CREATE TABLE shop.a (id int);\nDROP SCHEMA shop RESTRICT;"],
    [
      "con la comilla invertida solo en un texto",
      "CREATE TABLE shop.a (id int);\nCOMMENT ON TABLE shop.a IS 'usa `id`';\nDROP SCHEMA shop;",
    ],
    [
      "con una columna llamada `engine`",
      "CREATE TABLE shop.a (engine int DEFAULT 1 CHECK (engine = 1));\nDROP SCHEMA shop;",
    ],
  ])("%s las tablas siguen", (_, text) => {
    expect(sql(text).tables[0]).toBe("shop.a");
  });

  it("un esquema que se llama como el de por defecto no borra las tablas sin esquema", () => {
    const text = "CREATE TABLE `users` (`id` int);\nDROP SCHEMA `main`;";
    expect(sql(text).tables[0]).toBe("users");
  });
});

describe("índices `HASH` de SQL Server", () => {
  const table = (index: string) => `CREATE TABLE t (name varchar(10) NOT NULL,\n  ${index});`;

  it.each([
    "INDEX ix HASH (name)",
    "INDEX ix HASH (name) WITH (BUCKET_COUNT = 64)",
    "INDEX [ix] HASH ([name])",
  ])("`%s` no da ninguna columna", (index) => {
    expect(sql(table(index))).toEqual({ tables: ["t", "  name varchar(10)"], problems: [] });
  });

  it("con `UNIQUE`, la que es única es la suya", () => {
    expect(sql(table("INDEX ix UNIQUE HASH (name)")).tables).toEqual([
      "t",
      "  name varchar(10) uq",
    ]);
  });

  it("añadido después, tampoco", () => {
    const text = `${table("id int")}\nALTER TABLE t ADD INDEX ix HASH (name);`;
    expect(sql(text).tables).toEqual(["t", "  name varchar(10)", "  id int null"]);
  });

  it("una columna llamada `index` con un tipo `hash` sigue siendo una columna", () => {
    expect(sql("CREATE TABLE t (index hash NOT NULL);").tables).toEqual(["t", "  index hash"]);
  });
});

describe("`DROP SCHEMA` y `DROP DATABASE` se deciden por archivo", () => {
  const tables = (files: Record<string, string>) =>
    read(files)
      .entities.map(({ name }) => name)
      .sort();
  const MYSQL = "CREATE TABLE `shop`.`a` (id int);\n";

  it("un archivo suelto con la orden no borra lo de uno de MySQL", () => {
    expect(tables({ "db/1.sql": MYSQL, "db/2.sql": "DROP SCHEMA shop;\n" })).toEqual(["shop.a"]);
  });

  it("lo de un archivo de MySQL no vale para el siguiente", () => {
    const files = {
      "db/1.sql": MYSQL,
      "db/2.sql": "CREATE TABLE app.b (id int);\nDROP SCHEMA app;\n",
    };
    expect(tables(files)).toEqual(["app.b", "shop.a"]);
  });

  it("el archivo de MySQL sí borra lo que creó uno anterior", () => {
    const files = {
      "db/1.sql": "CREATE TABLE shop.a (id int);\n",
      "db/2.sql": "DROP SCHEMA IF EXISTS `shop`;\n",
    };
    expect(tables(files)).toEqual([]);
  });

  it.each(["DROP DATABASE `shop`;", "DROP DATABASE IF EXISTS shop;"])("`%s` en MySQL", (order) => {
    expect(tables({ "db/1.sql": `${MYSQL}${order}\n` })).toEqual([]);
  });

  it.each(["DROP DATABASE shop;", "DROP DATABASE shop CASCADE;"])(
    "`%s` sin nada de MySQL no borra",
    (order) => {
      const text = `CREATE TABLE shop.a (id int);\n${order}\n`;
      expect(tables({ "db/1.sql": text })).toEqual(["shop.a"]);
    },
  );
});
