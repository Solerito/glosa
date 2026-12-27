// Límites del lote 2 del repaso (3.9) en el adaptador de TypeScript y JavaScript. El número es el de
// la fila; lo que está en rojo sigue roto.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { prepare } from "../src/adapters/typescript/prepare";
import { extract, names } from "./adapter-helpers";
import { EXPRESS, FASTIFY, routes } from "./endpoints-helpers";
import { relations } from "./linking-helpers";

const F = "function f() {}\n";
/** Las rutas que se dan por seguras: las probables acaban en `?`. */
const safe = (found: string[]) => found.filter((line) => !line.endsWith("?"));

describe("fallo 11: texto que parece una marca de conflicto en código válido", () => {
  const read = async (source: string) => {
    const result = await extract(source);
    return { names: names(result), codes: result.diagnostics.map(({ code }) => code) };
  };

  it("en una plantilla que la cierra en la línea de la marca", async () => {
    const source = `export const fixture = \`
<<<<<<< HEAD
a
=======
b
>>>>>>> branch\`;
export function one() {}
export const two = \`x\`;
export function three() {}
`;
    expect(await read(source)).toEqual({ names: ["fixture", "one", "two", "three"], codes: [] });
  });

  it("en una plantilla con huecos, dentro de una función", async () => {
    const source = `export function conflict(ours: string, theirs: string) {
  return \`
<<<<<<< \${ours}
mine
=======
yours
>>>>>>> \${theirs}\`;
}
export function after() {}
`;
    expect(await read(source)).toEqual({ names: ["conflict", "after"], codes: [] });
  });

  it("en un comentario que se cierra en la línea de la marca", async () => {
    const source = `/**
 * Ejemplo:
<<<<<<< HEAD
=======
>>>>>>> rama */
export function one() {}
/** dos */
export function two() {}
`;
    expect(await read(source)).toEqual({ names: ["one", "two"], codes: [] });
  });

  it("con BOM, la marca de la primera línea", async () => {
    const source =
      "<<<<<<< HEAD\nconst a = 1;\n=======\nconst b = 2;\n>>>>>>> f\nfunction after() {}\n";
    expect((await read(`\uFEFF${source}`)).names).toEqual((await read(source)).names);
  });

  it("propiedad: preparar no cambia la longitud ni los saltos, solo las líneas de marca", async () => {
    const line = fc.oneof(
      fc.constantFrom("<<<<<<< HEAD", "=======", "||||||| base", ">>>>>>> r", "<<<<<<<x"),
      fc.string({ unit: "binary", maxLength: 12 }).map((text) => text.replace(/[\r\n]/g, "")),
    );
    const file = fc
      .array(fc.tuple(line, fc.constantFrom("\n", "\r\n")), { maxLength: 30 })
      .map((lines) => lines.map(([text, end]) => `${text}${end}`).join(""));
    await fc.assert(
      fc.property(file, (source) => {
        const out = prepare(source);
        expect(out.length).toBe(source.length);
        const before = source.split("\n");
        const after = out.split("\n");
        expect(after.length).toBe(before.length);
        before.forEach((text, i) => {
          if (!/^(<{7}|\|{7}|={7}|>{7})([ \t\r]|$)/.test(text)) expect(after[i]).toBe(text);
        });
      }),
    );
  });
});

describe("fallo 111: un nombre al que se le da otra cosa deja de ser el enrutador", () => {
  it("`let t = app; t = new Map()`", async () => {
    const source = `${FASTIFY}${F}let t: any = app;\nt = new Map();\nt.get("/a", f);`;
    expect(safe(await routes({ "a.ts": source }))).toEqual([]);
  });

  it("`let x = r1; x = r2` no pone la ruta bajo el prefijo de `r1`", async () => {
    const source = `${EXPRESS}${F}const r1 = Router();
const r2 = Router();
let x = r1;
x = r2;
x.get("/a", f);
app.use("/uno", r1);
app.use("/dos", r2);`;
    expect(safe(await routes({ "a.ts": source }))).not.toContain("GET /uno/a a.ts#f");
  });

  it("exportado con `let` y reasignado, desde otro archivo", async () => {
    const files = {
      "a.ts": `import { Router } from "express";
const r = Router();
r.get("/a", () => {});
const s = Router();
s.get("/b", () => {});
export let api = r;
api = s;`,
      "app.ts": `${EXPRESS}import { api } from "./a";\napp.use("/p", api);`,
    };
    expect(safe(await routes(files))).not.toContain("GET /p/a -");
  });
});

describe("fallo 108: la función no devuelve su enrutador", () => {
  // «Decisiones por revisar» de la 3.9 acepta no comprobarlo; el resultado es una ruta inventada.
  const app = (name: string) =>
    `${EXPRESS}import { ${name} } from "./l";\napp.use("/pre", ${name});`;
  const lib = (result: string) => `import { Router } from "express";
import { ready } from "./r";
export function make() {
  const r = Router();
  r.get("/x", () => {});
  return ${result};
}
export const made = make();`;

  it.each([
    ["un middleware", "(q: any, s: any, next: any) => next()"],
    ["un objeto", '{ name: "n" }'],
    ["otro enrutador", "ready"],
  ])("devuelve %s: su ruta no sale como segura bajo el prefijo", async (_, result) => {
    const files = {
      "l.ts": lib(result),
      "r.ts": 'import { Router } from "express";\nexport const ready = Router();',
      "app.ts": app("made"),
    };
    expect(safe(await routes(files))).not.toContain("GET /pre/x -");
  });
});

describe("fallo 81: más formas de llamar con tipos", () => {
  const HEAD = `${F}function tag() {}\n`;

  it.each([
    ["n + await f<T>();", "n + await f();"],
    ["const s = n + f<T>(1);", "const s = n + f(1);"],
    ["await f?.<T>(1);", "await f?.(1);"],
    ["tag<A, B>`a`;", "tag`a`;"],
    ["tag<'x' | 'y'>`a`;", "tag`a`;"],
    ["tag<T>`a`.length;", "tag`a`.length;"],
  ])("`%s` da lo mismo que sin los tipos", async (typed, plain) => {
    const found = async (line: string) =>
      await relations({ "a.ts": `${HEAD}export async function g(n: number) { ${line} }` });
    const expected = await found(plain);
    expect(expected).toHaveLength(1);
    expect(await found(typed)).toEqual(expected);
  });
});

describe("fallo 173: el comentario de fuera no da tipo a lo de dentro", () => {
  const DOC = '/** @param {import("fastify").FastifyInstance} s */\n';

  it.each([
    ["una flecha interior", 'export default (s) => cache.forEach(s => s.get("/a", "x"))'],
    ["una función tras otra sentencia", 'start()\nfunction g(s) { s.get("/a", () => {}); }'],
  ])("%s no es un enrutador", async (_, code) => {
    expect(await routes({ "a.js": `const cache = new Map();\n${DOC}${code}` })).toEqual([]);
  });
});

describe("lo que aguanta: otras extensiones y CRLF (filas 9, 103, 110, 111, 123, 146)", () => {
  const source = `const express = require("express");
const { Router } = express;
let app;
app = express();
const api = Router();
const other = api;
function handler() {}
function auth(req, res, next) { next(); }
const url = "/u";
other.get(url, handler);
app.disable("x-powered-by").use(auth, api);
app.route({ method: "GET", url, handler });
`.replace(/\n/g, "\r\n");

  it.each(["js", "cjs", "mjs", "jsx"])(".%s", async (extension) => {
    const path = `a.${extension}`;
    expect(await routes({ [path]: source })).toEqual([
      `GET /u ${path}#handler`,
      `GET /u ${path}#handler`,
    ]);
  });

  it("fila 111: unos alias en círculo no dan rutas ni cuelgan", async () => {
    const source = `${FASTIFY}${F}const a = b;\nconst b = a;\na.get("/a", f);`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});
