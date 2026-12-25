// R15 y R16 de la 2.6: 1 MB hostil se lee en un segundo y lo que no cabe se dice.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readStoredProject } from "../src";
import { analyze } from "./analyze-helpers";
import { ONE_SECOND } from "./readme-helpers";
import { read } from "./schema-helpers";

const MB = 1_048_576;

/** `piece` repetida hasta 1 MB, detrás de `start`. */
const fill = (start: string, piece: (i: number) => string): string => {
  const parts = [start];
  let size = start.length;
  for (let i = 0; size < MB; i += 1) {
    const part = piece(i);
    parts.push(part);
    size += part.length;
  }
  return parts.join("").slice(0, MB);
};
const repeat = (start: string, piece: string) => fill(start, () => piece);

function timed(files: Record<string, string>) {
  const before = performance.now();
  const result = read(files);
  return { ...result, took: performance.now() - before };
}

const KEYED = "CREATE TABLE a (id int PRIMARY KEY, x int);\n";

const SQL: [string, string][] = [
  ["un millón de `;`", repeat("", ";")],
  ["comillas sin cerrar", repeat("CREATE TABLE a (b int default '", "x")],
  ["comillas escapadas", repeat("'", "\\'a")],
  ["nombres sin cerrar", repeat('CREATE TABLE "', "a")],
  ["corchetes sin cerrar", repeat("", "[a")],
  ["corchetes con `]]`", repeat("[", "a]]")],
  ["dólares", repeat("", "$a")],
  ["etiquetas de dólar", repeat("", "$a$ ")],
  ["comentarios anidados sin cerrar", repeat("", "/* /* */ ")],
  ["comentarios abiertos", repeat("", "/*")],
  ["paréntesis anidados", repeat("CREATE TABLE a (b int default ", "(")],
  ["paréntesis sueltos", repeat("CREATE TABLE a ", "(")],
  ["paréntesis de cierre", repeat("CREATE TABLE a (", ")")],
  ["modificadores de CREATE", repeat("CREATE ", "OR ")],
  ["IF sin fin", repeat("", "IF ")],
  ["CREATE en cada línea", repeat("", "\nCREATE")],
  ["ALTER TABLE en cada línea", repeat("", "\nALTER TABLE")],
  ["nombre con puntos", repeat("CREATE TABLE a", ".a")],
  ["una palabra enorme", repeat("CREATE TABLE ", "a")],
  ["un tipo sin fin", repeat("CREATE TABLE a (x int", " varying")],
  ["operadores", repeat("CREATE TABLE a (x int DEFAULT ", "+ ")],
  ["miles de columnas", fill("CREATE TABLE a (", (i) => `c${i} int,`)],
  ["miles de tablas", fill("", (i) => `CREATE TABLE t${i}(id int primary key);\n`)],
  ["la misma tabla miles de veces", repeat("", "CREATE TABLE a(x int);\n")],
  ["miles de INSERT", repeat("", "INSERT INTO a VALUES (1, 'x;y', (2));\n")],
  ["añadir y borrar", repeat(KEYED, "ALTER TABLE a ADD y int; ALTER TABLE a DROP y;\n")],
  [
    "renombrar sin parar",
    repeat(
      `${KEYED}${"CREATE TABLE b (a int REFERENCES a);\n".repeat(1500)}`,
      "ALTER TABLE a RENAME id TO i; ALTER TABLE a RENAME i TO id; RENAME TABLE a TO z, z TO a;\n",
    ),
  ],
  [
    "miles de claves ajenas",
    repeat(`${KEYED}CREATE TABLE b (x int`, ", FOREIGN KEY (x) REFERENCES a"),
  ],
  [
    "miles de claves únicas",
    fill(`${KEYED}CREATE TABLE b (x int`, (i) =>
      i % 2 ? ",UNIQUE(x)" : ",FOREIGN KEY(x) REFERENCES a",
    ),
  ],
  [
    "miles de columnas borradas y claves",
    fill(KEYED, (i) => `ALTER TABLE a ADD c${i} int REFERENCES a; ALTER TABLE a DROP c${i};\n`),
  ],
  ["claves de una columna repetida", repeat(`${KEYED}ALTER TABLE a ADD UNIQUE (x`, ",x")],
  ["DO con código", repeat("DO $", "create ")],
  ["procedimientos", repeat("", "CREATE PROCEDURE p AS SELECT 1;\nGO\n")],
  ["muchos COPY", repeat("", "COPY a FROM stdin;\n")],
  ["sp_rename enorme", repeat("EXEC sp_rename '", "a.")],
  [
    "una clave de una columna repetida y luego repetida",
    repeat(
      `CREATE TABLE a (x int); ALTER TABLE a ADD CONSTRAINT k UNIQUE (x${",x".repeat(49_000)});`,
      "ALTER TABLE a ADD CONSTRAINT k UNIQUE (x);",
    ),
  ],
  ["el mismo índice único", repeat(KEYED, "CREATE UNIQUE INDEX i ON a (x);\n")],
  ["miles de índices únicos", fill(KEYED, (i) => `CREATE UNIQUE INDEX i${i} ON a (x);\n`)],
  ["DROP INDEX sin parar", repeat(`${KEYED}CREATE UNIQUE INDEX i ON a (x);`, "DROP INDEX i;\n")],
  ["miles de bloques DO", repeat(KEYED, "DO $$ BEGIN ALTER TABLE a ADD y int; END $$;\n")],
  ["un bloque DO enorme", repeat("DO $$ BEGIN ", "IF ")],
  ["DELIMITER sin parar", repeat("", "DELIMITER $$\nDELIMITER ;\n")],
  ["un separador que casi llega", repeat("DELIMITER ~~~~~~~~~~~~~~~!\n", "a~~~~~~~~~~~~~~~")],
  ["el separador en cada pieza", repeat("DELIMITER ;;\n", ";;")],
  ["marcas «down» sin «up»", repeat("", "-- +goose Down\n")],
  ["marcas «up» y «down»", repeat("", "-- migrate:down\nx\n-- migrate:up\n")],
  ["comentarios de línea", repeat("", "--\n")],
  ["ARRAY sin cerrar", repeat("CREATE TABLE a (x int DEFAULT ", "ARRAY[")],
  ["tamaños sin cerrar", repeat("", "[1 ")],
  ["CASE sin END", repeat("CREATE TABLE a (x int DEFAULT ", "CASE ")],
  [
    "claves quitadas con CASCADE",
    repeat(
      `${KEYED}CREATE TABLE b (x int REFERENCES a);\n`,
      "ALTER TABLE a ADD CONSTRAINT k UNIQUE (x), DROP CONSTRAINT k CASCADE;\n",
    ),
  ],
  [
    "miles de claves ajenas a una primaria de 500 columnas",
    repeat(
      `CREATE TABLE w (${Array.from({ length: 500 }, (_, i) => `c${i} int`).join(",")}, PRIMARY KEY (${Array.from({ length: 500 }, (_, i) => `c${i}`).join(",")}));\n`,
      "ALTER TABLE w ADD FOREIGN KEY (c0) REFERENCES w;\n",
    ),
  ],
  ["opciones tras cada coma", repeat(`${KEYED}ALTER TABLE a ADD y int`, ", lock none")],
  ["quitar lo que se llama como una opción", repeat(`${KEYED}ALTER TABLE a DROP x`, ", force")],
  ["temporales", repeat("", "CREATE TEMP TABLE t (x int); DROP TABLE t;\n")],
];

const PRISMA: [string, string][] = [
  ["bloques sin cerrar", repeat("", "model a {\n")],
  ["llaves", repeat("", "{")],
  ["comillas", repeat("model a {\n", '"')],
  ["cadenas con barras", repeat('"', "\\\\")],
  ["listas sin cerrar", repeat("model a {\n@@id(", "[")],
  ["paréntesis anidados", repeat("model a {\n x String @relation", "(")],
  ["atributos", repeat("model a {\n x String ", "@a.")],
  ["miles de campos", fill("model a {\n", (i) => `c${i} Int\n`)],
  ["miles de modelos", fill("", (i) => `model m${i} {\n id Int @id\n}\n`)],
  [
    "miles de relaciones entre dos",
    fill("model b {\n id Int @id\n}\nmodel a {\n", (i) => `r${i} b[]\n`),
  ],
  [
    "miles de claves ajenas",
    fill(
      "model b {\n id Int @id\n}\nmodel a {\n x Int\n",
      (i) => `r${i} b @relation("${i}", fields: [x], references: [id])\n`,
    ),
  ],
];

describe("R15: entradas hostiles", () => {
  it.each(SQL)("SQL: %s", (_, text) => {
    expect(timed({ "a.sql": text }).took).toBeLessThan(ONE_SECOND);
  });

  it.each(PRISMA)("Prisma: %s", (_, text) => {
    expect(timed({ "a.prisma": text }).took).toBeLessThan(ONE_SECOND);
  });

  const piece = fc.constantFrom(
    ...["CREATE TABLE ", "ALTER TABLE ", "DROP ", "RENAME ", "ADD ", "a", "b", " ", "\n", ";"],
    ...["(", ")", ",", ".", "'", '"', "`", "[", "]", "$$", "/*", "*/", "--", "#", "\\"],
    ...["GO", "IF ", "DO ", "EXEC sp_rename ", "REFERENCES ", "PRIMARY KEY", "FOREIGN KEY"],
    ...["model ", "enum ", "{", "}", "@", "@@", "@relation", ":", "?", "int", "DEFAULT "],
    ...["DELIMITER $$\n", "DO $$ ", "CREATE UNIQUE INDEX ", "ON ", "DROP INDEX ", "WHERE "],
  );
  const noise = fc.oneof(
    fc.string(),
    fc.array(piece, { maxLength: 60 }).map((pieces) => pieces.join("")),
  );

  it("nunca lanza con texto al azar", async () => {
    let runs = 0;
    await fc.assert(
      fc.property(noise, noise, (sql, prisma) => {
        runs += 1;
        read({ "a.sql": sql, "b.prisma": prisma });
      }),
      { numRuns: 20_000 },
    );
    expect(runs).toBe(20_000);
  });
});

describe("R16: topes", () => {
  it("2.000 entidades como mucho, sumando los esquemas", () => {
    const tables = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => `CREATE TABLE t${from + i} (id int);`).join("\n");
    const { entities, diagnostics } = read({
      "a/s.sql": tables(0, 1500),
      "b/s.sql": `${tables(0, 600)}\nALTER TABLE t599 ADD x int;`,
    });

    expect(entities).toHaveLength(2000);
    expect(diagnostics).toEqual([
      {
        severity: "warning",
        code: "limit-reached",
        params: { limit: "entities" },
        at: { path: "b/s.sql", span: null },
      },
    ]);
  });

  it("500 campos como mucho por tabla, en SQL y en Prisma", () => {
    const columns = Array.from({ length: 600 }, (_, i) => `c${i} int`);
    const sql = `CREATE TABLE a (${columns.join(",")}, PRIMARY KEY (c599));`;
    const model = `model b {\n${columns.map((_, i) => `c${i} Int`).join("\n")}\n@@id([c599])\n}`;
    const { entities, diagnostics } = read({ "a.sql": sql, "b.prisma": model });

    expect(entities.map(({ fields }) => fields.length)).toEqual([500, 500]);
    expect(diagnostics.map(({ params, at }) => `${at?.path} ${params.limit}`)).toEqual([
      "b.prisma entity-fields",
      "a.sql entity-fields",
    ]);
  });

  it("un proyecto con los topes llenos se guarda", async () => {
    const columns = Array.from({ length: 500 }, (_, i) => `c${i} int`).join(",");
    const text = Array.from({ length: 30 }, (_, i) => `CREATE TABLE t${i} (${columns});`).join(
      "\n",
    );
    const stored = await analyze({ "a.ts": "export const a = 1;", "s.sql": text });

    expect(stored.model.entities).toHaveLength(30);
    expect(readStoredProject(JSON.parse(JSON.stringify(stored))).ok).toBe(true);
  });
});
