// R25 y R26 de la 1.5: topes y código hostil.
import { describe, expect, it } from "vitest";
import { languageAdapters, linkProject } from "../src";
import { extract } from "./adapter-helpers";
import { EXPRESS, FASTIFY } from "./endpoints-helpers";
import { isStorable, link, prepare } from "./linking-helpers";

const MB = 1_048_576;
const limits = (diagnostics: { params: Record<string, string | number> }[]) =>
  diagnostics.map(({ params }) => params.limit).filter((limit) => limit !== undefined);

const gets = (count: number) =>
  Array.from({ length: count }, (_, i) => `app.get("/r${i}", f);`).join("\n");
const uses = (count: number) =>
  Array.from({ length: count }, (_, i) => `app.use("/r${i}", r);`).join("\n");
const HEAD = `${EXPRESS}function f() {}\nconst r = Router();\n`;

describe("R25: por archivo", () => {
  it.each([
    ["endpoints", gets],
    ["montajes", uses],
  ])("1.000 %s caben sin aviso", async (_, body) => {
    const result = await extract(HEAD + body(1_000));
    expect(result.endpoints.length + result.mounts.length).toBe(1_000);
    expect(limits(result.diagnostics)).toEqual([]);
  });

  it.each([
    ["endpoints", gets],
    ["montajes", uses],
  ])("con 1.001 %s, se avisa", async (_, body) => {
    const result = await extract(HEAD + body(1_001));
    expect(result.endpoints.length + result.mounts.length).toBe(1_000);
    expect(limits(result.diagnostics)).toEqual(["endpoints"]);
  });
});

describe("R25: nombres que no caben", () => {
  const long = "n".repeat(501);

  it("quien atiende con un nombre enorme no se sabe", async () => {
    const result = await extract(`${EXPRESS}app.get("/x", ${long});\napp.get("/y", a.${long});`);
    expect(result.endpoints.map(({ handler }) => handler)).toEqual([null, null]);
  });

  it.each([
    ["un nombre", long],
    ["un miembro", `a.${long}`],
    ["quien lo crea", `${long}()`],
  ])("un hijo que es %s enorme no se monta, y se avisa", async (_, child) => {
    const declared = `function ${long}() {}\nconst a = make();\n`;
    const result = await extract(`${EXPRESS}${declared}app.use("/x", ${child});`);
    expect(result.mounts).toEqual([]);
    expect(limits(result.diagnostics)).toEqual(["endpoints"]);
  });
});

describe("R25: sin más trabajo para prefijos", () => {
  it("las rutas salen sin ellos e `inferred`, no desaparecen", async () => {
    const long = "x".repeat(480);
    const many = (count: number, line: (i: number) => string) =>
      Array.from({ length: count }, (_, i) => line(i)).join("\n");
    const head = `${EXPRESS}function f() {}\nexport const r0 = Router();\n`;
    const first = [
      head,
      many(100, (i) => `app.use("/${long}${i}", r0);`),
      many(4, (n) => `const r${n + 1} = Router(); r${n + 1}.get("/a", f);`),
      many(900, (i) => `r0.use("/p${i}", r${(i % 4) + 1});`),
    ].join("\n");
    const second = [
      'import { Router } from "express";\nimport { r0 } from "./a";\nfunction f() {}',
      "const s = Router(); const last = Router();",
      many(300, (i) => `r0.use("/q${i}", s);`),
      'r0.use("/z", last);\ns.get("/s", f); last.get("/last", f);',
    ].join("\n");
    const result = await link({ "a.ts": first, "b.ts": second });
    const found = result.endpoints.filter(({ rawPath }) => rawPath === "/last");
    expect(found.map(({ path, confidence }) => `${path} ${confidence}`)).toEqual([
      "/last inferred",
    ]);
    expect(limits(result.diagnostics)).toContain("endpoints");
  });
});

describe("R25: en el proyecto", () => {
  const router = 'import { Router } from "express";\nfunction f() {}\nexport const r = Router();\n';
  const mounts = (count: number) =>
    `${EXPRESS}import { r } from "./r";\n${Array.from({ length: count }, (_, i) => `app.use("/p${i}", r);`).join("\n")}`;

  it.each([
    [100, []],
    [101, ["endpoints"]],
  ])("%i prefijos de un enrutador", async (count, warned) => {
    const result = await link({ "a.ts": mounts(count), "r.ts": `${router}r.get("/x", f);` });
    expect(result.endpoints).toHaveLength(Math.min(count, 100));
    expect(limits(result.diagnostics)).toEqual(warned);
  });

  it.each([
    [200, []],
    [201, ["endpoints"]],
  ])("20.000 endpoints como mucho: 100 prefijos por %i rutas", async (count, warned) => {
    const routes = Array.from({ length: count }, (_, i) => `r.get("/x${i}", f);`).join("\n");
    const result = await link({ "a.ts": mounts(100), "r.ts": router + routes });
    expect(result.endpoints).toHaveLength(20_000);
    expect(limits(result.diagnostics)).toEqual(warned);
  });

  it("montajes en círculo entre archivos: termina", async () => {
    const file = (other: string) =>
      `import { Router } from "express";\nimport { r as next } from "./${other}";\nfunction f() {}\nexport const r = Router();\nr.use("/${other}", next);\nr.get("/x", f);`;
    const result = await link({ "a.ts": file("b"), "b.ts": file("c"), "c.ts": file("a") });
    expect(result.endpoints.length).toBeGreaterThanOrEqual(3);
    expect(result.endpoints.every(({ confidence }) => confidence === "inferred")).toBe(true);
  });

  it("una cadena de 2.000 montajes no desborda la pila ni crece sin fin", async () => {
    const chain = Array.from(
      { length: 1_000 },
      (_, i) => `const r${i + 1} = Router(); r${i}.use("/a", r${i + 1});`,
    );
    const source = `${EXPRESS}function f() {}\nconst r0 = Router();\n${chain.join("\n")}\napp.use(r0);\nr1000.get("/x", f);`;
    const result = await link({ "a.ts": source });
    expect(result.endpoints[0]?.path.length).toBeLessThanOrEqual(1_000);
    expect(result.endpoints[0]?.confidence).toBe("inferred");
  });
});

const NEST = 'import { Controller, Get } from "@nestjs/common";\n';
const list = (item: string, count: number) => `[${`${item},`.repeat(count)}]`;
const repeat = (unit: string, head = "") =>
  head + unit.repeat(Math.floor((MB - head.length) / unit.length));

const paths = `[${Array.from({ length: 1_000 }, (_, i) => `"/${i}"`).join(",")}]`;
const huge = "n".repeat(400_000);

const HOSTILE: [string, string][] = [
  ["miles de rutas", repeat('app.get("/x", f);', FASTIFY)],
  ["miles de rutas distintas", HEAD + gets(30_000)],
  ["una cadena de miles de métodos", `${repeat(".get(f)", `${EXPRESS}app.route("/x")`)};`],
  ["miles de llamadas anidadas", `${EXPRESS}${"a.use(".repeat(MB / 8)}b${")".repeat(MB / 8)};`],
  ["una ruta sumada miles de veces", `${EXPRESS}app.get(${'"a"+'.repeat(MB / 4)}"a", f);`],
  ["una lista enorme de rutas", `${EXPRESS}app.get(${list('"/a"', MB / 6)}, f);`],
  [
    "miles de listas repetidas en `route`",
    repeat(`app.route({ method: ${list('"GET"', 500)}, url: ${list('"/a"', 500)} });\n`, FASTIFY),
  ],
  [
    "miles de hijos que no son nada en muchos prefijos",
    repeat(`app.use(${list('"/a"', 500)}, ${list("x.y", 500)});\n`, EXPRESS),
  ],
  [
    "decoradores con listas repetidas",
    `${NEST}@Controller(${list('"a"', 1_000)})\nclass C {\n${repeat(`@Get(${list('"b"', 1_000)}) m() {}\n`)}}`,
  ],
  [
    "constantes vacías que se multiplican",
    `${EXPRESS}const k0 = "";\n${Array.from({ length: 6 }, (_, i) => `const k${i + 1} = ${Array(45).fill(`k${i}`).join(" + ")};`).join("\n")}\napp.get(k6, f);`,
  ],
  [
    "una constante que se menciona a sí misma y entre sí",
    `${EXPRESS}const a = a + b; const b = b + a;\napp.get(a + b, f);`,
  ],
  [
    "un nombre enorme en mil rutas",
    `${EXPRESS}const r = ${"n".repeat(MB / 2)}();\n${'r.get("/x", f);\n'.repeat(2_000)}`,
  ],
  [
    "un `require` enorme montado mil veces",
    `${EXPRESS}function g() { const r = require("${"n".repeat(MB / 2)}");\n${"app.use(r);\n".repeat(2_000)}}`,
  ],
  [
    "un campo enorme en mil rutas",
    `${EXPRESS}class C { ${"n".repeat(1_000)} = Router(); m() {\n${repeat(`this.${"n".repeat(1_000)}.get("/x", this.m);\n`)}} }`,
  ],
  ["miles de clases decoradas", repeat("@a() class C { @b() m() {} }\n")],
  ["quien atiende mil rutas, con un nombre enorme", `${EXPRESS}app.get(${paths}, ${huge});`],
  [
    "un hijo con un nombre enorme en mil prefijos",
    `${EXPRESS}function ${huge}() {}\napp.use(${paths}, ${huge});`,
  ],
  [
    "un `require` enorme que crea lo que se monta mil veces",
    `${EXPRESS}app.use(${paths}, require("./${huge}").make());`,
  ],
  [
    "un módulo entero de ruta enorme en mil montajes",
    `${EXPRESS}import * as r from "./${huge}";\napp.use(${paths}, r.make());`,
  ],
  [
    "miles de constantes de ruta encadenadas",
    `const k0 = "/${"a".repeat(400)}";\n${Array.from({ length: 12_000 }, (_, i) => `const k${i + 1} = k${i} + k${i} + k${i};`).join("\n")}`,
  ],
  [
    "una función con un nombre enorme y mil rutas",
    `import type { Express } from "express";\nfunction f() {}\nfunction ${huge}(app: Express) { app.get(${paths}, f); }`,
  ],
  [
    "una clase de Nest con un nombre enorme",
    `${NEST}@Controller() class ${huge} { @Get(${paths}) m() {} }`,
  ],
  [
    "mil rutas que atiende un método de una clase con un nombre enorme",
    `${EXPRESS}class ${huge} { r = Router(); m() { this.r.get(${paths}, this.m); } }`,
  ],
];

describe("R26: 1 MB cualquiera termina pronto y cabe", () => {
  it.each(HOSTILE)(
    "%s",
    async (_, source) => {
      const start = performance.now();
      const result = await extract(source);
      expect(performance.now() - start).toBeLessThan(5_000);
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(50 * MB);
      const input = { extractions: [result], adapters: languageAdapters, files: ["a.ts"] };
      const linked = linkProject({ ...input, configs: new Map() });
      expect(performance.now() - start).toBeLessThan(10_000);
      expect(isStorable({ ...input, configs: new Map() }, linked)).toBe(true);
    },
    60_000,
  );

  it("montajes y rutas repartidos en muchos archivos", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 100; i += 1) {
      files[`f${i}.ts`] =
        `import { Router } from "express";\nimport { r as next } from "./f${(i + 1) % 100}";\nfunction f() {}\nexport const r = Router();\n` +
        Array.from({ length: 50 }, (_, j) => `r.use("/p${j}", next); r.get("/x${j}", f);`).join(
          "\n",
        );
    }
    const input = await prepare(files);
    const start = performance.now();
    const result = linkProject(input);
    expect(performance.now() - start).toBeLessThan(10_000);
    expect(result.endpoints.length).toBeGreaterThan(0);
    expect(result.endpoints.length).toBeLessThanOrEqual(20_000);
  }, 60_000);
});
