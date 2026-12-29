// Fallos de la 3.9 en los hechos del proyecto, la cobertura, la entrada y lo que dice el zip.
import { describe, expect, it } from "vitest";
import { openInput, readStoredProject } from "../src";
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

describe("fallo 14: qué servicios no arranca `docker compose up` por sí solo", () => {
  const onDemand = async (compose: string) => {
    const { facts } = await factsOf({ "compose.yaml": compose });
    return Object.fromEntries(
      values(facts.docker).map((value) => [value.name, "onDemand" in value]),
    );
  };

  it.each([
    ["con perfil", "profiles: [debug]", true],
    ["con la lista de perfiles vacía", "profiles: []", false],
    ["con `scale: 0`", "scale: 0", true],
    ["con `scale: 1`", "scale: 1", false],
    ["con `deploy.replicas: 0`", "deploy: {replicas: 0}", true],
    ["con `scale`, que manda sobre las réplicas", "scale: 1\n    deploy: {replicas: 0}", false],
    ["con un número que sale de una variable", "scale: $N", false],
  ])("fallo 14: %s", async (_, setting, expected) => {
    expect(await onDemand(`services:\n  web:\n    ${setting}\n`)).toEqual({ web: expected });
  });

  it.each([
    ["heredado con `<<`", "x-a: &a {profiles: [p]}\nservices:\n  web:\n    <<: *a\n", true],
    [
      "heredado de una lista de anclas",
      "x-a: &a {image: i}\nx-b: &b {scale: 0}\nservices:\n  web:\n    <<: [*a, *b]\n",
      true,
    ],
    [
      "lo propio manda sobre lo heredado",
      "x-a: &a {profiles: [p]}\nservices:\n  web:\n    <<: *a\n    profiles: []\n",
      false,
    ],
    [
      "heredado en cadena",
      "x-a: &a {profiles: [p]}\nx-b: &b {<<: *a}\nservices:\n  web:\n    <<: *b\n",
      true,
    ],
    ["el servicio entero es un alias", "x-a: &a {scale: 0}\nservices:\n  web: *a\n", true],
    ["la lista de perfiles es un alias", "x-p: &p [p]\nservices:\n  web: {profiles: *p}\n", true],
    [
      "las réplicas en un `deploy` heredado",
      "x-d: &d {replicas: 0}\nservices:\n  web: {deploy: *d}\n",
      true,
    ],
  ])("fallo 14: %s", async (_, compose, expected) => {
    expect(await onDemand(compose)).toEqual({ web: expected });
  });

  it("fallo 14: un proyecto guardado sin el campo sigue valiendo, y con él también", async () => {
    const project = await analyze({
      "a.ts": "export const a = 1;\n",
      "compose.yaml": "services:\n  web: {image: i}\n  tool: {image: i, profiles: [p]}\n",
    });
    const fieldsOf = (stored: typeof project) =>
      stored.model.facts.docker.status === "found"
        ? stored.model.facts.docker.items.map(({ value }) => value)
        : [];
    expect(fieldsOf(project)).toContainEqual({ kind: "service", name: "tool", onDemand: true });
    expect(readStoredProject(structuredClone(project)).ok).toBe(true);

    const old = structuredClone(project);
    for (const value of fieldsOf(old)) delete value.onDemand;
    expect(old.model.modelVersion).toBe(1);
    expect(readStoredProject(old).ok).toBe(true);
  });
});

describe("fallo 14: lo que `up` arranca se junta como lo hace Compose", () => {
  const flags = async (files: Record<string, string>) =>
    values((await factsOf(files)).facts.docker).map(({ name, ...rest }) => [
      name,
      "onDemand" in rest,
    ]);
  const db = (setting: string) => `services:\n  db:\n    ${setting}\n`;

  it.each([
    ["un segundo documento sube las copias", `${db("scale: 0")}---\n${db("scale: 1")}`, ""],
    ["`deploy: !reset` las quita", db("deploy: {replicas: 0}"), db("deploy: !reset {}")],
    ["`scale: !reset` las quita", db("scale: 0"), db("scale: !reset null")],
    [
      "las réplicas de una variable no son cero",
      db("deploy: {replicas: 0}"),
      db("deploy: {replicas: $N}"),
    ],
  ])("fallo 14: %s", async (_, base, override) => {
    const files = { "compose.yaml": base, ...(override && { "compose.override.yaml": override }) };
    expect(await flags(files)).toEqual([["db", false]]);
  });

  it.each([
    ["los perfiles se suman", db("profiles: [a]"), db("profiles: []")],
    ["`scale` manda sobre las réplicas", db("scale: 0"), db("deploy: {replicas: 2}")],
    ["`!override` sustituye las copias", db("image: i"), db("scale: !override 0")],
  ])("fallo 14: %s", async (_, base, override) => {
    const found = await flags({ "compose.yaml": base, "compose.override.yaml": override });
    expect(found).toEqual([["db", true]]);
  });

  it("fallo 14: de dos `override`, solo el primero", async () => {
    const found = await flags({
      "compose.yaml": db("image: i"),
      "compose.override.yaml": db("image: j"),
      "docker-compose.override.yaml": db("profiles: [p]"),
    });
    expect(found).toEqual([["db", false]]);
  });

  it("fallo 14: un archivo que `up` no lee no lleva la marca", async () => {
    const found = await flags({
      "compose.yaml": db("image: i"),
      "compose.dev.yaml": db("scale: 0"),
    });
    expect(found).toEqual([["db", false]]);
  });
});

describe("fallo 13: cada herramienta tiene sus subórdenes", () => {
  it.each([
    ["vitest", "Vitest", "vitest cache"],
    ["mocha", "Mocha", "mocha list"],
    ["mocha", "Mocha", "mocha install"],
    ["jest", "Jest", "jest list"],
  ])("fallo 13: %s, %s: %s es un filtro", async (dependency, framework, command) => {
    expect(await testsOf({ t: command }, { [dependency]: "^1" })).toEqual([
      { framework, script: "t" },
    ]);
  });

  it.each([
    ["@playwright/test", "Playwright", "playwright install"],
    ["cypress", "Cypress", "cypress cache list"],
    ["jasmine", "Jasmine", "jasmine init"],
  ])("fallo 13: %s, %s: %s no lanza nada", async (dependency, framework, command) => {
    expect(await testsOf({ t: command }, { [dependency]: "^1" })).toEqual([
      { framework, script: null },
    ]);
  });
});

describe("fallo 30: el modelo dice si `lookedIn` son nombres buscados", () => {
  const manifest = JSON.stringify({ name: "a" });

  it("fallo 30: leído un archivo, no; sin ninguno, sí", async () => {
    const { facts } = await factsOf({ "package.json": manifest });
    expect(facts.description).toEqual({ status: "missing", lookedIn: ["package.json"] });
    expect(facts.scripts).not.toHaveProperty("sought");
    expect(facts.docker).toMatchObject({ status: "missing", sought: true });
    expect(facts.license).not.toHaveProperty("sought");
  });

  it("fallo 30: con un proyecto guardado con el campo o sin él", async () => {
    const project = await analyze({ "a.ts": "export const a = 1;\n" });
    expect(project.model.facts.license).toHaveProperty("sought", true);
    expect(readStoredProject(structuredClone(project)).ok).toBe(true);
    const old = structuredClone(project);
    for (const fact of Object.values(old.model.facts)) {
      delete (fact as { sought?: true }).sought;
    }
    expect(readStoredProject(old).ok).toBe(true);
  });
});
