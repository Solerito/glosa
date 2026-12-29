// Fallos de la 3.9 en el README: dónde dice que ha mirado, qué no ha leído y cómo se une.
import { describe, expect, it } from "vitest";
import {
  buildReadme,
  type FileRecord,
  mergeReadme,
  type ReadmeSectionId,
  type ReadmeTemplate,
  renderMerge,
  renderReadme,
  type SkipReason,
} from "../src";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";
import { found, list, missing, modelOf, sectionOf } from "./readme-helpers";

const pendingOf = async (files: Record<string, string>, id: ReadmeSectionId) =>
  sectionOf((await analyze(files)).model, id).pending.join("\n");

/** Los archivos que cada pendiente dice haber mirado. */
const lookedAt = (markdown: string): string[] =>
  [...markdown.matchAll(/Se ha mirado en ([^\n]*?)\.(?= |\n|$)/g)].flatMap((found) =>
    [...(found[1] ?? "").matchAll(/`([^`]+)`/g)].map((name) => name[1] as string),
  );

describe("fallo 30: no se dice que se ha mirado en un archivo que no está", () => {
  it.each(["essential", "complete", "portfolio"] as ReadmeTemplate[])(
    "fallo 30: con solo `main.py`, plantilla %s",
    async (template) => {
      const { model } = await analyze({ "main.py": "def f():\n    pass\n" });
      const all = renderReadme(buildReadme(model, template).sections);
      expect(lookedAt(all)).toEqual([]);
      expect(all).toContain("Ese dato se busca en");
    },
  );
});

const record = (path: string, rest: Partial<FileRecord> = {}): FileRecord => ({
  path,
  size: 1,
  hash: null,
  role: "manifest",
  language: null,
  isTest: false,
  status: { kind: "analyzed" },
  ...rest,
});
const skipped = (path: string, reason: SkipReason) =>
  record(path, { status: { kind: "skipped", reason } });

/** Un reloj que se pasa del límite al empezar a analizar el código. */
function outOfTime() {
  let time = 0;
  return {
    now: () => time,
    onProgress: ({ phase }: { phase: string }) => {
      if (phase === "parse") time = 200_000;
    },
  };
}

describe("fallo 72: lo cortado o excluido no sale como mirado", () => {
  it.each([
    [".env.example", "environment"],
    ["package.json", "tests"],
    ["docker-compose.yml", "docker"],
  ] as const)("fallo 72: %s excluido a mano", (path, id) => {
    const model = modelOf(
      { environment: missing(path), tests: missing(path), docker: missing(path) },
      { files: [skipped(path, "user-excluded")] },
    );
    const pending = sectionOf(model, id).pending.join(" ");
    expect(pending).not.toContain("Se ha mirado");
    expect(pending).toContain(`Ese dato se busca en ${path}.`);
  });

  it("fallo 72: con el análisis cortado, el manifiesto no se ha leído", async () => {
    const { model } = await analyze(
      { "a.ts": "export const a = 1;\n", "package.json": '{"name":"x"}', LICENSE: "MIT" },
      outOfTime(),
    );
    const all = renderReadme(buildReadme(model, "complete").sections);
    expect(lookedAt(all)).not.toContain("package.json");
    expect(all).toContain("No se ha leído `package.json`");
  });

  it("fallo 72: una licencia que no ha dado tiempo a leer", () => {
    const files = [skipped("LICENSE", "limit")];
    const section = sectionOf(modelOf({ license: missing("LICENSE*") }, { files }), "license");
    expect(section.pending).toEqual([
      "No se sabe la licencia. Ese dato se busca en LICENSE*. No se ha leído LICENSE.",
    ]);
  });

  it("fallo 72: el README, el índice y la cobertura dicen que es parcial", async () => {
    const project = await analyze(
      { "a.ts": "export function f() {}\n", "b.ts": "export function g() {}\n" },
      outOfTime(),
    );
    const zip = pages(project, {
      readme: renderReadme(buildReadme(project.model, "essential").sections),
    });
    for (const page of ["README.md", "indice.md", "cobertura.md"]) {
      expect(zip.get(page)).toContain("El análisis se cortó por tiempo");
      expect(zip.get(page)).toContain("1 archivo de código no se ha podido leer");
    }
  });
});

describe("fallo 72: una ruta con `*` es esa ruta y no un patrón", () => {
  const pendingWith = (paths: string[], files: FileRecord[]) =>
    sectionOf(modelOf({ tests: missing(...paths) }, { files }), "tests").pending;

  it("fallo 72: no arrastra a otros archivos que encajarían", () => {
    const files = [record("a*.csproj"), skipped("ab.csproj", "limit")];
    expect(pendingWith(["a*.csproj"], files)).toEqual([
      "No se han encontrado pruebas. Se ha mirado en a*.csproj.",
    ]);
  });

  it("fallo 72: con 20.000 rutas así no se vuelve cuadrático", () => {
    const paths = Array.from({ length: 20_000 }, (_, at) => `a${at}*.csproj`);
    const files = paths.map((path) => record(path));
    const start = performance.now();
    pendingWith(paths, files);
    expect(performance.now() - start).toBeLessThan(3_000);
  }, 60_000);
});

describe("fallo 105: con código sin leer, el README lo dice en las tres plantillas", () => {
  it.each(["essential", "complete", "portfolio"] as ReadmeTemplate[])(
    "fallo 105: %s",
    (template) => {
      const source = (path: string, rest: Partial<FileRecord>) =>
        record(path, { role: "source", ...rest });
      const files = [
        source("a.ts", {}),
        source("b.ts", { status: { kind: "failed", reason: "crashed" } }),
        source("c.ts", { status: { kind: "skipped", reason: "binary" } }),
      ];
      const without = buildReadme(modelOf({}, { files: files.slice(0, 1) }), template);
      const model = modelOf({}, { files });
      const document = buildReadme(model, template);
      expect(renderReadme(document.sections.filter(({ included }) => included))).toContain(
        "2 archivos de código no se han podido leer",
      );
      // Sin añadir secciones.
      expect(document.sections.filter(({ included }) => included).map(({ id }) => id)).toEqual(
        without.sections.filter(({ included }) => included).map(({ id }) => id),
      );
    },
  );
});

describe("fallo 62: con pruebas a la vista no se dice que no las hay", () => {
  const NONE = "No se han encontrado pruebas.";

  it.each([
    ["node --test", { "package.json": '{"scripts":{"test":"node --test"}}' }],
    ["tsx --test", { "package.json": '{"scripts":{"test":"tsx --test"}}' }],
    ["bun test", { "package.json": '{"scripts":{"test":"bun test"}}' }],
    ["node test/x.mjs", { "test/x.mjs": "export const x = 1;\n" }],
    ["unittest", { "test_a.py": "import unittest\n" }],
    ["el tests.py de Django", { "app/tests.py": "from django.test import TestCase\n" }],
    ["deno test", { "a_test.ts": 'Deno.test("x", () => {});\n' }],
  ])("fallo 62: %s", async (_, files) => {
    const pending = await pendingOf({ "a.ts": "export const a = 1;\n", ...files }, "tests");
    expect(pending).not.toContain(NONE);
    expect(pending).toContain("No se ha reconocido ningún framework de pruebas");
  });

  it.each([
    ["sin nada", {}],
    [
      "con el script que pone npm",
      { "package.json": '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' },
    ],
    ["con un ejemplo que tiene pruebas", { "examples/a.test.ts": "export const x = 1;\n" }],
  ])("fallo 62: %s, sí se dice", async (_, files) => {
    const pending = await pendingOf({ "a.ts": "export const a = 1;\n", ...files }, "tests");
    expect(pending).toContain(NONE);
  });

  it("fallo 62: la sección sigue sin datos inventados", () => {
    const model = modelOf(
      { scripts: list([{ name: "test", command: "node --test" }, "package.json"]) },
      { files: [record("package.json")] },
    );
    expect(sectionOf(model, "tests")).toMatchObject({ state: "empty", data: [] });
  });
});

describe("fallo 15: lo añadido no cae dentro de un comentario abierto en HTML", () => {
  const sections = buildReadme(
    modelOf({ license: found("MIT", "LICENSE") }),
    "essential",
  ).sections.map((section) => ({ ...section, markdown: `## ⟦${section.id}⟧` }));

  it.each([
    ["<div>", "<div>\n<!--\n\n-->\n---\n"],
    ["<div> y el comentario en su línea", "<div><!--\n\n-->\n---\n"],
    ["<p>", "<p>\n<!--\n\n-->\n---\n"],
    ["subrayado con `=`", "<div>\n<!--\n\n-->\n===\n"],
    ["el README que encontró la semilla", "<div>\n<!--\n\n-->\n---\ntitle: x\n---\n"],
  ])("fallo 15: con %s, nada queda dentro del comentario", (_, existing) => {
    const out = renderMerge(mergeReadme(existing, sections));
    const added = [...out.matchAll(/## ⟦/g)].map(({ index }) => out.slice(0, index));
    expect(added.length).toBeGreaterThan(0);
    for (const before of added) {
      expect(before.lastIndexOf("<!--")).toBeLessThanOrEqual(before.lastIndexOf("-->"));
    }
  });
});

describe("fallo 14: lo que solo arranca si se pide no sale como si lo levantara `up`", () => {
  const COMMAND = "```sh\ndocker compose up\n```";
  const ON_DEMAND = "**Servicios que solo arrancan si se piden**";
  const dockerOf = async (files: Record<string, string>) =>
    sectionOf((await analyze({ "a.ts": "export const a = 1;\n", ...files })).model, "docker")
      .markdown;
  /** Las filas de la tabla de servicios, antes y después de `ON_DEMAND`. */
  const tables = (markdown: string) => {
    const rows = (text: string) =>
      [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((found) => found[1]);
    const [before = "", after = ""] = markdown.split(ON_DEMAND);
    return { up: rows(before), asked: rows(after) };
  };
  const base = "services:\n  web: {image: i}\n  tool: {image: i}\n";

  it("fallo 14: con y sin perfil mezclados", async () => {
    const markdown = await dockerOf({
      "compose.yaml": "services:\n  web: {image: i}\n  tool: {image: i, profiles: [p]}\n",
    });
    expect(markdown).toContain(COMMAND);
    expect(tables(markdown)).toEqual({ up: ["web"], asked: ["tool"] });
  });

  it("fallo 14: todos a demanda, sin la orden", async () => {
    const markdown = await dockerOf({
      "compose.yaml": "services:\n  web: {image: i, scale: 0}\n  tool: {profiles: [p]}\n",
    });
    expect(markdown).not.toContain("```sh");
    expect(tables(markdown)).toEqual({ up: [], asked: ["web", "tool"] });
  });

  it("fallo 14: el perfil lo pone el `override`", async () => {
    const markdown = await dockerOf({
      "compose.yaml": base,
      "compose.override.yaml": "services:\n  tool: {profiles: [p]}\n",
    });
    expect(tables(markdown)).toEqual({ up: ["web"], asked: ["tool"] });
    expect(markdown).toContain("| `tool` | `compose.override.yaml` y `compose.yaml` |");
  });

  it("fallo 14: el perfil está en la base y el `override` añade otra cosa", async () => {
    const markdown = await dockerOf({
      "compose.yaml": "services:\n  web: {image: i}\n  tool: {profiles: [p]}\n",
      "compose.override.yaml": "services:\n  tool: {image: j}\n",
    });
    expect(tables(markdown)).toEqual({ up: ["web"], asked: ["tool"] });
  });

  it("fallo 14: con más servicios de los que caben, ninguno pierde que es a demanda", async () => {
    // Del `override` se lee antes: la declaración con perfil, la última de la base, no cabría.
    const many = Array.from({ length: 54 }, (_, at) => `  s${at + 10}: {image: i}\n`).join("");
    const markdown = await dockerOf({
      "compose.yaml": `services:\n${many}  s64: {profiles: [p]}\n`,
      "compose.override.yaml": "services:\n  s64: {image: j}\n",
    });
    expect(tables(markdown).asked).toEqual(["s64"]);
    expect(tables(markdown).up).not.toContain("s64");
    expect(markdown).toContain("Y 5 elementos más que no caben aquí.");
  });

  it("fallo 14: un perfil en un archivo que `up` no lee no cambia nada", async () => {
    const markdown = await dockerOf({
      "compose.yaml": base,
      "compose.dev.yaml": "services:\n  tool: {profiles: [p]}\n",
    });
    expect(markdown).not.toContain(ON_DEMAND);
    expect(tables(markdown).up).toEqual(["tool", "web"]);
  });
});

describe("fallo 30: solo se nombra lo que los hechos dicen haber mirado", () => {
  const SOUGHT = "Ese dato se busca en package.json";

  it.each(["license", "intro"] as ReadmeSectionId[])(
    "fallo 30: con dos manifiestos y ninguno en la raíz, %s",
    async (id) => {
      const manifest = '{"license": "MIT", "name": "a", "description": "b"}';
      const pending = await pendingOf(
        { "a.ts": "export const a = 1;\n", "web/package.json": manifest, "api/package.json": "{}" },
        id,
      );
      expect(pending).not.toContain("Se ha mirado");
      expect(pending).toContain(SOUGHT);
    },
  );

  it("fallo 30: un proyecto guardado sin el campo no empareja por el nombre", () => {
    const model = modelOf(
      { license: missing("package.json", "LICENSE*") },
      { files: [record("src/package.json")] },
    );
    expect(sectionOf(model, "license").pending).toEqual([
      "No se sabe la licencia. Ese dato se busca en package.json y LICENSE*.",
    ]);
  });

  it("fallo 30: de las variables sin ejemplo, solo los archivos que dieron alguno", async () => {
    const pending = await pendingOf(
      {
        "a.ts": "export const a = 1;\n",
        ".env.example": "PORT=1\n",
        ".env.sample": "",
        "compose.yaml": `services:\n  web:\n    image: \${IMAGE}\n`,
      },
      "environment",
    );
    expect(pending).toContain("Se ha mirado en .env.example.");
  });

  it("fallo 30: sin ningún ejemplo, se dice dónde se busca", async () => {
    const pending = await pendingOf(
      {
        "a.ts": "export const a = 1;\n",
        "compose.yaml": `services:\n  w:\n    image: \${IMAGE}\n`,
      },
      "environment",
    );
    expect(pending).toContain("Ese dato se busca en .env.example");
  });
});

describe("fallo 14: la orden se decide con todos los servicios", () => {
  const dockerOf = async (files: Record<string, string>) =>
    sectionOf((await analyze({ "a.ts": "export const a = 1;\n", ...files })).model, "docker");

  it("fallo 14: 55 en `compose.prod.yaml` no esconden el `compose.yaml`", async () => {
    const many = Array.from({ length: 55 }, (_, at) => `  s${at + 10}: {image: i}\n`).join("");
    const section = await dockerOf({
      "compose.yaml": "services:\n  web: {image: i}\n",
      "compose.prod.yaml": `services:\n${many}`,
    });
    expect(section.markdown).toContain("```sh\ndocker compose up\n```");
    expect(section.pending).toEqual([]);
    expect(section.markdown).not.toMatch(/\| --- \|\n\n/);
  });

  it("fallo 14: lo que solo está en el segundo `override` no se levanta", async () => {
    const section = await dockerOf({
      "compose.yaml": "services:\n  web: {image: i}\n",
      "compose.override.yaml": "services:\n  web: {image: j}\n",
      "docker-compose.override.yaml": "services:\n  tool: {image: i}\n",
    });
    const [, after = ""] = section.markdown.split("no levanta**");
    expect(after).toContain("| `tool` |");
  });

  it("fallo 14: aunque el primer `override` no tenga servicios", async () => {
    const section = await dockerOf({
      "compose.yaml": "services:\n  web: {image: i}\n",
      "compose.override.yaml": "networks: {n: {}}\n",
      "docker-compose.override.yaml": "services:\n  tool: {image: i}\n",
    });
    const [, after = ""] = section.markdown.split("no levanta**");
    expect(after).toContain("| `tool` |");
  });
});

describe("fallo 62: la frase dice lo visto", () => {
  it("fallo 62: no afirma que haya pruebas", async () => {
    const pending = await pendingOf(
      { "a.ts": "export const a = 1;\n", "package.json": '{"scripts":{"test":"tsc --noEmit"}}' },
      "tests",
    );
    expect(pending).toBe(
      "No se ha reconocido ningún framework de pruebas. Hay un script test o archivos con " +
        "nombre de prueba: hay que decir cómo se lanzan.",
    );
  });
});
