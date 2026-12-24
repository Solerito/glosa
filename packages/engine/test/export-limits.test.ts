// Límites de lo exportado y de lo copiado en la 1.12: R1, R4 y R5.
import { writeFileSync } from "node:fs";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  createSectionRenderer,
  exportProject,
  languageAdapters,
  openInput,
  readStoredProject,
  type StoredProject,
} from "../src";
import { analyze } from "./analyze-helpers";
import { brokenLinks, OPTIONS, pages } from "./export-helpers";
import { largeProject } from "./export-large";

/** Las claves van partidas, para que nadie las tome por buenas al leer este archivo. */
const k = (head: string, tail: string) => `${head}${tail}`;
const A = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V2w3X4y5Z6a7B8c9D0e1F2";
const HEX = "0123456789abcdef".repeat(5);

const KEYS: Record<string, string> = {
  awsSession: k("AS", "IAQ3EGTRZ7WJXK4MNB"),
  githubOauth: k("gh", `o_${A.slice(0, 36)}`),
  githubPat: k("github_", `pat_${A.slice(0, 40)}`),
  gitlab: k("gl", `pat-${A.slice(0, 24)}`),
  slackApp: k("xa", `pp-1-${A.slice(0, 24)}`),
  telegramBot: k("987654321:", `AA${A.slice(3, 40)}`),
  stripeRestricted: k("rk_", `test_${A.slice(0, 24)}`),
  stripeHook: k("wh", `sec_${A.slice(0, 32)}`),
  openai: k("sk", `-proj-${A.slice(0, 32)}`),
  googleSecret: k("GOC", `SPX-${A.slice(0, 28)}`),
  googleToken: k("ya", `29.${A.slice(0, 32)}`),
  pypi: k("pypi-", `AgE${A.slice(0, 30)}`),
  sendgrid: k("SG", `.${A.slice(0, 22)}.${A.slice(10, 53)}`),
  digitalocean: k("dop_", `v1_${HEX.slice(0, 64)}`),
  shopify: k("shp", `at_${HEX.slice(0, 32)}`),
  telegram: k("123456789:", `AA${A.slice(0, 33)}`),
};

const HOOK = k("T0000000Z/B0000000Z/", A.slice(0, 24));

/** Las que solo se reconocen con lo que las rodea. */
const IN_CONTEXT: Record<string, [written: string, secret: string]> = {
  bearer: [`Bearer ${A.slice(0, 30)}`, A.slice(0, 30)],
  account: [`AccountKey=Zq9xW8vU7tS6rQ5p`, "Zq9xW8vU7tS6rQ5p"],
  connection: [`Server=db;Password=Kx81mmQz9;`, "Kx81mmQz9"],
  webhook: [`https://hooks.slack.com/services/${HOOK}`, HOOK],
};

const ALL = [
  ...Object.entries(KEYS),
  ...Object.entries(IN_CONTEXT).map(([n, [, s]]) => [n, s]),
] as [string, string][];
const WRITTEN = [...Object.values(KEYS), ...Object.values(IN_CONTEXT).map(([written]) => written)];

/** Cada clave, en todos los sitios del código que acaban en una página. */
function source(key: string, i: number): string {
  const q = JSON.stringify(key);
  return [
    `/**`,
    ` * Comentario ${key}`,
    ` * @param a - ${key}`,
    ` * @returns ${key}`,
    ` * @throws {Error} ${key}`,
    ` * @deprecated ${key}`,
    ` * @remarks ${key}`,
    ` * @example`,
    ` * run(${q})`,
    ` * @see [doc](https://example.com/?k=${key})`,
    ` */`,
    `export function f${i}(a: string = ${q}, b: ${q} = ${q}): ${q} { throw new Error(${q}); }`,
    `@Sealed(${q})`,
    `export class C${i} {`,
    `  value: ${q} = ${q};`,
    `  ${q}: number = 1;`,
    `  [${q}]() {}`,
    `  run(@Inject(${q}) x = { key: ${q} }) {}`,
    `}`,
    `export enum E${i} { K = ${q}, ${q} = 2 }`,
    `export interface I${i} { ${q}: ${q}; m(x?: ${q}): void }`,
    `export type T${i}<V extends ${q} = ${q}> = V | ${q};`,
    `export const v${i} = ${q};`,
    `export const o${i} = { ${q}() { return 1; } };`,
    `export namespace N${i} { export const c = ${q}; }`,
    `app.get(${JSON.stringify(`/h${i}/${key}`)}, f${i});`,
    "",
  ].join("\n");
}

function expectClean(where: string, text: string): void {
  const plain = text.replaceAll("\\", "");
  const found = ALL.filter(([, key]) => plain.includes(key)).map(([name]) => name);
  expect([where, found]).toEqual([where, []]);
}

describe("claves de todos los tipos", () => {
  it("R5: ni el zip, ni lo copiado, ni el guardado vuelto a abrir llevan ninguna", async () => {
    const files: Record<string, string> = {
      "package.json": '{ "dependencies": { "express": "5.0.0" } }',
    };
    WRITTEN.forEach((key, i) => {
      files[`m${i}.ts`] =
        `import express from "express";\nconst app = express();\n${source(key, i)}`;
    });
    const project = await analyze(
      files,
      {},
      {
        kind: "folder",
        folderName: `demo ${KEYS.gitlab} ${KEYS.openai}`,
      },
    );
    const reopened = readStoredProject(structuredClone(project));
    if (!reopened.ok) throw new Error(reopened.reason);

    for (const stored of [project, reopened.project]) {
      const out = pages(stored);
      expect(out.size).toBeGreaterThan(WRITTEN.length);
      // La prueba mira lo que cree: las páginas traen lo tapado.
      expect(out.get("modulos/m0.ts.md")).toContain("Comentario ***");
      for (const [name, text] of out) expectClean(name, `${name}\n${text}`);
      const zip = exportProject(stored, OPTIONS);
      expectClean("nombre del zip", zip.ok ? zip.fileName : "");
      const render = createSectionRenderer(stored.model);
      for (const { id } of stored.model.symbols) expectClean(id, render({ symbol: id }) ?? "");
    }
  });
});

// Árboles de clases y espacios de nombres, con privados, sobrecargas y nombres repetidos.
const name = fc.constantFrom("a", "b", "$", "ñ", "a_1", "constructor", "toString");
const { member } = fc.letrec<{ member: string }>((tie) => ({
  member: fc.oneof(
    { depthSize: "small" },
    name.map((n) => `${n}() {}`),
    name.map((n) => `private ${n}() {}`),
    name.map((n) => `#${n === "$" ? "d" : n}() {}`),
    name.map((n) => `static ${n} = 1;`),
    name.map((n) => `${n}(x: string): void;\n${n}(x: unknown) {}`),
    fc
      .tuple(
        fc.constantFrom("", "private ", "protected "),
        name,
        fc.array(tie("member"), { maxLength: 2 }),
      )
      .map(([v, n, inner]) => `${v}static ${n} = class { ${inner.join("\n")} };`),
  ),
}));
const declaration = fc.oneof(
  fc
    .tuple(name, fc.array(member, { maxLength: 4 }))
    .map(([n, m]) => `export class ${n} {\n${m.join("\n")}\n}`),
  fc
    .tuple(name, fc.array(member, { maxLength: 3 }))
    .map(([n, m]) => `export namespace ${n} { export class ${n} {\n${m.join("\n")}\n} }`),
  name.map((n) => `export interface ${n} { ${n}(): void }`),
  name.map((n) => `export function ${n}() {}`),
);

describe("copiar", () => {
  it("R4: cada parte copiada es un trozo exacto de su página, para cualquier árbol", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(declaration, { minLength: 1, maxLength: 5 }), {
          minLength: 1,
          maxLength: 3,
        }),
        async (modules) => {
          const stored = await analyze(
            Object.fromEntries(modules.map((d, i) => [`m${i}.ts`, d.join("\n")])),
          );
          const out = pages(stored);
          const render = createSectionRenderer(stored.model);
          for (const { path } of stored.model.modules) {
            expect(render({ module: path })).toBe(out.get(`modulos/${path}.md`));
          }
          for (const { id, moduleId } of stored.model.symbols) {
            const section = render({ symbol: id });
            if (section === null) continue;
            const path = stored.model.modules.find((m) => m.id === moduleId)?.path;
            const page = out.get(`modulos/${path}.md`) as string;
            const at = page.indexOf(`\n${section}`);
            expect(at).toBeGreaterThan(-1);
            const rest = page.slice(at + 1 + section.length);
            expect(rest === "" || rest.startsWith("\n#")).toBe(true);
          }
        },
      ),
      { numRuns: 60 },
    );
  }, 120_000);
});

const bytesOf = (project: StoredProject) => {
  const result = exportProject(project, OPTIONS);
  if (!result.ok) throw new Error(result.reason);
  return result.bytes;
};

/** Con el lector de zips del motor, que no es el que lo escribe. */
async function reopen(bytes: Uint8Array) {
  const opened = await openInput(
    {
      kind: "zip",
      origin: { kind: "zip", fileName: "x.zip" },
      data: new Blob([bytes as Uint8Array<ArrayBuffer>]),
    },
    languageAdapters,
  );
  if (!opened.ok) throw new Error(opened.code);
  return opened.project.inventory;
}

describe("zip", () => {
  it("R1: un proyecto sin ningún módulo lleva el índice y la cobertura", async () => {
    const project = await largeProject(0);
    expect([...pages(project).keys()].sort()).toEqual(["cobertura.md", "indice.md"]);
    expect(brokenLinks(pages(project))).toEqual([]);
  });

  it("R1: nombres hostiles y módulos vacíos: todo se abre, enlaza y sale igual dos veces", async () => {
    const long = `${"carpeta-muy-larga/".repeat(20)}x.ts`;
    const files = Object.fromEntries(
      [
        "CON.ts",
        "aux/nul.ts",
        "a b/c#d.ts",
        "p(1)/100%.ts",
        "ñ/語/👨‍👩‍👧.ts",
        "rtl\u202Egpj.ts",
        "A.ts",
        "a.ts",
        "a.ts~2.ts",
        long,
        `${"n".repeat(250)}.ts`,
      ].map((path, i) => [path, i % 2 ? "" : `import "./CON";\nexport const v${i} = ${i};`]),
    );
    const first = await analyze(files);
    const second = await analyze(files);
    const bytes = bytesOf(first);
    expect(Buffer.from(bytes).equals(Buffer.from(bytesOf(second)))).toBe(true);
    const out = pages(first);
    expect(brokenLinks(out)).toEqual([]);
    const inventory = await reopen(bytes);
    expect(inventory.diagnostics).toEqual([]);
    expect(inventory.files.length).toBe(out.size);
    for (const path of out.keys()) {
      expect(path).not.toMatch(/(^|\/)\.\.(\/|$)|^\/|[<>:"\\|?*\u202E]/u);
    }
    // Para abrirlo, además, con otro programa.
    if (process.env.GLOSA_ZIP_OUT) writeFileSync(process.env.GLOSA_ZIP_OUT, bytes);
  });

  it("R1: 5.000 módulos, sin enlaces rotos en una muestra y con la cuenta exacta", async () => {
    const project = await largeProject(5000);
    const bytes = bytesOf(project);
    const out = pages(project);
    expect(out.size).toBe(5002);
    expect((await reopen(bytes)).files.length).toBe(5002);
    const sample = new Map([...out].filter((_, i) => i % 500 === 0));
    const needed = new Map(sample);
    for (const [from, text] of sample) {
      for (const [, target = ""] of text.matchAll(/\]\(([^)\s#]+\.md)/g)) {
        const to = new URL(target, `https://z/${from}`).pathname.slice(1);
        expect(out.has(decodeURIComponent(to))).toBe(true);
        needed.set(to, out.get(to) as string);
      }
    }
    expect(needed.size).toBeGreaterThan(sample.size);
  }, 120_000);
});
