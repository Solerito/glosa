// Fallos de la 3.9 en los hechos del proyecto, la cobertura, la entrada y lo que dice el zip.
import { describe, expect, it } from "vitest";
import { openInput } from "../src";
import { languageAdapters } from "../src/adapters/registry";
import { analyze } from "./analyze-helpers";
import { classes } from "./diagram-helpers";
import { pages } from "./export-helpers";
import { factsOf, values } from "./facts-helpers";
import { sectionOf } from "./readme-helpers";
import { buildZip } from "./zip-builder";

const testsOf = async (scripts: Record<string, string>, devDependencies: object) => {
  const manifest = JSON.stringify({ scripts, devDependencies });
  return values((await factsOf({ "package.json": manifest })).facts.tests);
};

describe("fallo 13: la orden de las pruebas es la que las lanza", () => {
  it.each([
    [
      { postinstall: "cypress install", e2e: "cypress run" },
      "cypress",
      { framework: "Cypress", script: "e2e" },
    ],
    [{ pretest: "jest --clearCache", unit: "jest" }, "jest", { framework: "Jest", script: "unit" }],
    [
      { bench: "vitest bench", unit: "vitest run" },
      "vitest",
      { framework: "Vitest", script: "unit" },
    ],
    [
      { check: "cypress verify", ui: "cypress open" },
      "cypress",
      { framework: "Cypress", script: "ui" },
    ],
  ])("%j", async (scripts, dependency, expected) => {
    expect(await testsOf(scripts, { [dependency]: "^1" })).toEqual([expected]);
  });

  it.each([
    ["cypress", "Cypress", "cypress install"],
    ["cypress", "Cypress", "cypress verify"],
    ["vitest", "Vitest", "vitest list"],
    ["vitest", "Vitest", "vitest bench"],
    ["mocha", "Mocha", "mocha --version"],
    ["jest", "Jest", "jest --listTests"],
    ["@playwright/test", "Playwright", "playwright test --list"],
  ])("fallo 13: si ninguno las lanza, ninguno (%s: %s)", async (dependency, framework, command) => {
    expect(await testsOf({ other: command }, { [dependency]: "^1" })).toEqual([
      { framework, script: null },
    ]);
  });
});

describe("fallo 126: también a través de una cobertura o de `node`", () => {
  it.each([
    ["mocha", "Mocha", "nyc mocha"],
    ["mocha", "Mocha", "c8 --reporter lcov mocha test/"],
    ["mocha", "Mocha", "c8 -r html --all mocha"],
    ["jest", "Jest", "node --experimental-vm-modules node_modules/jest/bin/jest.js"],
    ["mocha", "Mocha", "node --import tsx ./node_modules/mocha/bin/mocha.js"],
    ["vitest", "Vitest", "node node_modules/vitest/vitest.mjs run"],
    ["@playwright/test", "Playwright", "node node_modules/@playwright/test/cli.js test"],
  ])("%s: %s", async (dependency, framework, command) => {
    expect(await testsOf({ t: command }, { [dependency]: "^1" })).toEqual([
      { framework, script: "t" },
    ]);
  });
});

describe("fallo 46: un choque de gestores en la raíz no se contagia a una carpeta", () => {
  const files = {
    "package.json": JSON.stringify({ packageManager: "pnpm@9.1.0" }),
    "package-lock.json": "{}",
    "web/package.json": JSON.stringify({ scripts: { dev: "vite" } }),
    "web/package-lock.json": "{}",
  };

  it("fallo 46: en `web` no hay conflicto y su orden sale", async () => {
    const model = await factsOf(files);
    const { packageManager, install } = model.facts;
    for (const fact of [packageManager, install]) {
      if (fact.status !== "found") throw new Error(fact.status);
      const inWeb = fact.items.filter(({ sources }) =>
        sources.some(({ path }) => path.startsWith("web/")),
      );
      expect(inWeb.map(({ conflict }) => conflict)).toEqual([false]);
      for (const { conflict, sources } of fact.items) {
        if (conflict) expect(sources.every(({ path }) => !path.includes("/"))).toBe(true);
      }
    }
    const section = sectionOf(model, "install");
    expect(section.markdown).toContain("### En `web`\n\n```sh\nnpm install\n```");
    expect(section.pending.join(" ")).not.toContain("web/");
  });
});

const utf16 = (text: string) => new Uint8Array(Buffer.from(text, "utf16le"));

describe("fallo 70: un archivo que resulta binario al leerlo se dice", () => {
  it("fallo 70: UTF-16 sin marca", async () => {
    const { model } = await analyze({
      "a.ts": "export const a = 1;\n",
      "utf16.ts": utf16("export const b = 2;\n"),
    });
    expect(model.files.find(({ path }) => path === "utf16.ts")?.status).toEqual({
      kind: "skipped",
      reason: "binary",
    });
    expect(model.diagnostics).toContainEqual({
      severity: "warning",
      code: "read-error",
      params: { path: "utf16.ts", binary: 1 },
      at: { path: "utf16.ts", span: null },
    });
  });
});

describe("fallo 78: una ruta repetida en un zip no es un archivo sin leer", () => {
  it("fallo 78: dice cuántas copias había", async () => {
    const zip = buildZip([
      { name: "a.ts", data: "1" },
      { name: "a.ts", data: "2" },
      { name: "./a.ts", data: "3" },
    ]);
    const opened = await openInput(
      { kind: "zip", origin: { kind: "zip", fileName: "a.zip" }, data: new Blob([zip]) },
      languageAdapters,
    );
    if (!opened.ok) throw new Error(opened.code);
    expect(opened.project.inventory.diagnostics.map(({ code, params }) => [code, params])).toEqual([
      ["read-error", { path: "a.ts", copies: 3 }],
    ]);
  });
});

describe("fallo 143: lo que solo lleva `@remarks` está documentado", () => {
  const documented = async (path: string, source: string) =>
    (await analyze({ [path]: source })).model.coverage.documented;

  it("fallo 143: con texto, sí; sin él, no", async () => {
    expect(await documented("a.ts", "/** @remarks Explica. */\nexport function f() {}\n")).toBe(1);
    expect(await documented("a.cs", "/// <remarks>Explica.</remarks>\npublic class A {}\n")).toBe(
      1,
    );
    expect(await documented("a.ts", "/** @remarks */\nexport function f() {}\n")).toBe(0);
  });
});

/** Una función documentada y `count - 1` sin documentar. */
const oneOf = (count: number) =>
  `/** Uno. */\nexport function f0() {}\n${Array.from(
    { length: count - 1 },
    (_, at) => `export function f${at + 1}() {}\n`,
  ).join("")}`;

describe("fallo 31: con algo documentado, nunca 0 %", () => {
  it("fallo 31: 1 de 150", async () => {
    const zip = pages(await analyze({ "a.ts": oneOf(150) }));
    expect(zip.get("cobertura.md")).toContain("Documentados: 1 de 150 (1 %).");
  });
});

describe("fallo 8: el zip dice lo mismo que la web", () => {
  it("fallo 8: llamadas, herencia y motivos sin género", async () => {
    const project = await analyze({
      "a.ts": [
        "export class Base {}",
        "export class Child extends Base {}",
        "export function called() {}",
        "export function caller(x: any) { called(); x.maybe(); }",
        "export class Repo { maybe() {} }",
        "",
      ].join("\n"),
    });
    const zip = pages(project);
    const page = [...zip].find(([name]) => name.endsWith("a.ts.md"))?.[1] ?? "";
    expect(page).toContain("**Heredan de aquí:**");
    expect(page).toContain("**Se llama desde:**");
    expect(page).toContain("**Puede que se llame desde:**");
    expect(zip.get("cobertura.md")).toContain("se llama desde otras partes");
    expect([...zip.values()].join("\n")).not.toMatch(/[Ll]o llaman|Lo heredan|que lo llamen/);
  });
});

describe("fallo 142: un tipo declarado en partes es una sola caja", () => {
  const graphOf = async (files: Record<string, string>) => classes((await analyze(files)).model);

  it("fallo 142: una interfaz de TypeScript en dos partes, con sus miembros y su herencia", async () => {
    const graph = await graphOf({
      "a.ts": [
        "export interface Base {}",
        "export interface Opts { a: string }",
        "export interface Opts extends Base { b: number }",
        "",
      ].join("\n"),
    });
    expect(graph.nodes.map(({ label }) => label)).toEqual(["Base", "Opts"]);
    expect(graph.nodes[1]?.rows).toEqual(["a: string", "b: number"]);
    expect(graph.edges).toHaveLength(1);
  });

  it("fallo 142: una `partial class` de C# en dos partes del mismo archivo", async () => {
    const graph = await graphOf({
      "a.cs":
        "public partial class A { public int X; }\npublic partial class A { public int Y; }\n",
    });
    expect(graph.nodes.map(({ label, rows }) => [label, rows.length])).toEqual([["A", 2]]);
  });

  it("fallo 142: dos tipos con distinto número de genéricos siguen siendo dos", async () => {
    const graph = await graphOf({
      "a.cs": "public class Result {}\npublic class Result<T> {}\n",
    });
    expect(graph.nodes).toHaveLength(2);
  });
});
