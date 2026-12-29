// Rutas, comentarios, README y diagramas de la 3.10, buscando lo que se pierde o se inventa.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildDiagram, buildReadme, mergeReadme, renderMerge, renderMermaid } from "../src";
import { blocks } from "../src/generators/markdown";
import { analyze } from "./analyze-helpers";
import { EXPRESS, FASTIFY, routes } from "./endpoints-helpers";
import { link } from "./linking-helpers";
import { readMermaid } from "./mermaid-judge";
import { found, list, modelOf } from "./readme-helpers";

const NEST = 'import { Controller, Get } from "@nestjs/common";\n';

describe("rutas", () => {
  it("R11: la función que registra sobre la `app` que recibe sale o se avisa, importe o no Flask", async () => {
    const result = await link({
      "views.py": "def register(app):\n    @app.route('/y')\n    def y():\n        return 1\n",
      "main.py":
        "from flask import Flask\nfrom views import register\napp = Flask(__name__)\nregister(app)\n",
    });
    const isSaid = result.diagnostics.some(({ params }) => params.limit === "unread-routes");
    expect(result.endpoints.length > 0 || isSaid).toBe(true);
  });

  it("R12: un método `static` de la hija no tapa la ruta heredada", async () => {
    const source = `${NEST}export class Base { @Get("b") b() {} }
@Controller("c") export class C extends Base { static b() {} }`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /c/b a.ts#Base.b"]);
  });

  it("R12: un plugin sin encapsular dentro de uno con prefijo conserva el de fuera", async () => {
    const source = `${FASTIFY}import fp from "fastify-plugin";
function g() {}
const inner = fp(async function (s) { s.get("/y", g); });
async function outer(s) { s.register(inner, { prefix: "/no" }); }
app.register(outer, { prefix: "/api" });`;
    expect(await routes({ "main.ts": source })).toEqual(["GET /api/y main.ts#g"]);
  });

  it("R10: un parámetro con el nombre de una función no le presta su prefijo a las rutas de esta", async () => {
    const source = `${EXPRESS}function f() {}
function base() { const r = express.Router(); r.get("/x", f); return r; }
function wrapper(base) { return base(); }
app.use("/pre", wrapper(other));`;
    expect(await routes({ "main.ts": source })).toEqual(["GET /x main.ts#f ?"]);
  });
});

describe("comentarios", () => {
  const docOf = async (comment: string) => {
    const project = await analyze({ "a.ts": `${comment}\nexport function f() {}\n` });
    return project.model.symbols[0]?.doc;
  };

  it("R13: el segundo párrafo de `@description`, alineado bajo el primero, no se vuelve código", async () => {
    const doc = await docOf(`/**
 * @description Primer párrafo.
 *
 *              Segundo párrafo, alineado.
 */`);
    const painted = blocks([doc?.summary, doc?.description].join("\n\n"));
    expect(painted).not.toContain("```");
    expect(painted).not.toMatch(/^ {4}Segundo/m);
  });

  it("R13: con varias etiquetas de texto a la vez, cada texto sale una sola vez", async () => {
    const tag = fc.constantFrom("", "@summary", "@description", "@desc", "@classdesc");
    await fc.assert(
      fc.asyncProperty(fc.array(tag, { minLength: 1, maxLength: 6 }), async (tags) => {
        const lines = tags.map((name, i) => ` * ${name} texto${i}fin`);
        const doc = await docOf(`/**\n${lines.join("\n *\n")}\n */`);
        const said = JSON.stringify(doc);
        for (const [i] of tags.entries()) expect(said.split(`texto${i}fin`)).toHaveLength(2);
      }),
      { numRuns: 60 },
    );
  });
});

describe("README unido", () => {
  const sections = buildReadme(
    modelOf({
      name: found("taller", "package.json"),
      install: list(["npm install", "package-lock.json"]),
    }),
    "essential",
  ).sections.filter((section) => section.included);

  it("R18: lo escrito a mano sigue entero y en su orden", async () => {
    const piece = fc.constantFrom(
      ...["\\", "<!--", "-->", "<details>", "</details>", "`", "\n", "\n\n", " ", "texto"],
      ...["## Notas\n", "# T\n", "- ", "> ", "```\n"],
    );
    await fc.assert(
      fc.property(fc.array(piece, { maxLength: 30 }), (pieces) => {
        const existing = pieces.join("");
        const merged = renderMerge(mergeReadme(existing, sections));
        let at = 0;
        for (const line of existing.split("\n").filter((one) => one.trim() !== "")) {
          const next = merged.indexOf(line.trimEnd(), at);
          expect(next).toBeGreaterThanOrEqual(0);
          at = next + line.trimEnd().length;
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe("diagramas", () => {
  it("R19: `Result<T>` y la función de partida con un nombre hostil se leen en Mermaid", async () => {
    const hostile = 'a"b]c;d\\n%%{init}%%</text><script>';
    const project = await analyze({
      "a.cs": "public class Result {}\npublic class Result<T> {}\n",
      "b.ts": `export class K { ${JSON.stringify(hostile)}() {} }\n`,
    });
    const scope = { tests: false, groups: new Map<string, "open" | "closed">() };
    const classes = buildDiagram(project.model, {
      kind: "classes",
      related: false,
      folder: null,
      ...scope,
    });
    const read = await readMermaid(renderMermaid(classes));
    expect(read.boxes).toHaveLength(3);
    expect(read.extras).toEqual([]);

    const method = project.model.symbols.find(({ kind }) => kind === "method");
    if (!method) throw new Error("sin método");
    const calls = buildDiagram(project.model, {
      kind: "calls",
      from: method.id,
      depth: 1,
      direction: "both",
      possible: true,
      ...scope,
    });
    const origin = calls.nodes[0]?.id as string;
    const started = await readMermaid(renderMermaid(calls, { origin }));
    expect(started.boxes).toHaveLength(1);
    expect(started.extras).toEqual([]);
  });
});
