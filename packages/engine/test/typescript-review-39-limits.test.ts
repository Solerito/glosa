// Límites del lote 2 del repaso (3.9) en el adaptador de TypeScript y JavaScript. El número es el de
// la fila; lo que está en rojo sigue roto.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { prepare } from "../src/adapters/typescript/prepare";
import { extract, names } from "./adapter-helpers";
import { EXPRESS, FASTIFY, routes } from "./endpoints-helpers";
import { link, prepare as prepare2, relations } from "./linking-helpers";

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

// Segunda pasada, tras las correcciones de la ronda 1.

const VARIOS = 60_000;
const MADE = `from fastapi import APIRouter

def make():
    r = APIRouter()

    @r.get("/x")
    def x():
        pass

    return r
`;
const CRUD = `import { Router } from "express";
export function make() {
  const r = Router();
  r.get("/x", () => {});
  return r;
}
`;
const lines = (count: number, line: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => line(i)).join("\n");

describe("fallo 108: la función recibe un enrutador, monta el suyo y devuelve el recibido", () => {
  it("su ruta queda bajo los dos prefijos y no se inventa otra", async () => {
    const files = {
      "l.ts": `import { Router } from "express";
export function make(base: any) {
  const r = Router();
  r.get("/x", () => {});
  base.use("/in", r);
  return base;
}`,
      "app.ts": `${EXPRESS}import { make } from "./l";
const m = make(Router());
app.use("/p", m);`,
    };
    expect(await routes(files)).toEqual(["GET /p/in/x -"]);
  });
});

describe("fallo 108: puede devolver uno u otro", () => {
  const ready = 'import { Router } from "express";\nexport const ready = Router();';
  const project = (body: string) => ({
    "r.ts": ready,
    "l.ts": `import { Router } from "express";
import { ready } from "./r";
export function make(flag: boolean) {
  let r = Router();
  r.get("/x", () => {});
${body}
}
export const made = make(true);`,
    "app.ts": `${EXPRESS}import { made } from "./l";\napp.use("/pre", made);`,
  });

  it.each([
    ["según una condición", "  if (flag) return ready;\n  return r;"],
    ["tras reasignar su variable", "  r = ready;\n  return r;"],
  ])("%s: la ruta del suyo no sale como segura", async (_, body) => {
    expect(safe(await routes(project(body)))).not.toContain("GET /pre/x -");
  });

  it("en Python, según una condición", async () => {
    const files = {
      "l.py": `from fastapi import APIRouter
ready = APIRouter()

def make(flag):
    r = APIRouter()

    @r.get("/x")
    def x():
        pass

    if flag:
        return ready
    return r

made = make(True)
`,
      "app.py": `from fastapi import FastAPI
from l import made
app = FastAPI()
app.include_router(made, prefix="/pre")
`,
    };
    expect(safe(await routes(files)).filter((line) => line.startsWith("GET /pre/x"))).toEqual([]);
  });
});

describe("fallo 111: una constante de una función a la que luego se le da otra cosa", () => {
  it("exportada con `let` y vaciada: su ruta no sale como segura", async () => {
    const files = {
      "l.ts": `${CRUD}export let made: any = make();\nmade = null;`,
      "app.ts": `${EXPRESS}import { made } from "./l";\napp.use("/pre", made);`,
    };
    expect(safe(await routes(files))).not.toContain("GET /pre/x -");
  });

  it("`module.exports` dado dos veces: manda el último", async () => {
    const files = {
      "l.js": `const { Router } = require("express");
function make() { const r = Router(); r.get("/x", () => {}); return r; }
module.exports = make();
module.exports = require("./r");`,
      "r.js": 'const { Router } = require("express");\nconst r = Router();\nmodule.exports = r;',
      "app.js": `const express = require("express");
const app = express();
app.use("/pre", require("./l"));`,
    };
    expect(safe(await routes(files))).not.toContain("GET /pre/x -");
  });
});

describe("fallo 108: un tope no puede quitar un prefijo sin avisar", () => {
  const project = (count: number) => ({
    ts: {
      "l.ts": CRUD,
      "m.ts": `import { z } from "zod";
import { make } from "./l";
${lines(count, (i) => `const n${i} = z.string();`)}
export const libros = make();`,
      "app.ts": `${EXPRESS}import { libros } from "./m";\napp.use("/libros", libros);`,
    },
    py: {
      "l.py": MADE,
      "m.py": `import logging
from l import make
${lines(count, (i) => `n${i} = logging.getLogger("a")`)}
libros = make()
`,
      "app.py": `from fastapi import FastAPI
from m import libros
app = FastAPI()
app.include_router(libros, prefix="/libros")
`,
    },
  });
  const state = async (files: Record<string, string>) => {
    const input = await prepare2(files);
    const result = await link(files);
    const all = [...input.extractions.flatMap((e) => e.diagnostics), ...result.diagnostics];
    return {
      prefixed: result.endpoints.some(({ path }) => path === "/libros/x"),
      warned: all.some(({ code }) => code === "limit-reached"),
    };
  };

  it.each(["ts", "py"] as const)(
    "%s: con 999 constantes de una llamada delante, el prefijo está",
    async (language) => {
      expect(await state(project(999)[language])).toEqual({ prefixed: true, warned: false });
    },
    VARIOS,
  );

  it.each(["ts", "py"] as const)(
    "%s: con 1.000, está el prefijo o hay aviso",
    async (language) => {
      const { prefixed, warned } = await state(project(1_000)[language]);
      expect(prefixed || warned).toBe(true);
    },
    VARIOS,
  );
});

describe("fallo 111: reasignaciones en un archivo sin rutas", () => {
  it(
    "20.001 variables reasignadas no dan «demasiadas rutas»",
    async () => {
      const source = lines(20_001, (i) => `v${i} = 1;`);
      expect((await extract(source)).diagnostics.map(({ code }) => code)).toEqual([]);
    },
    VARIOS,
  );
});

describe("lo que aguanta: fila 11, marcas dentro de texto en un archivo válido", () => {
  const read = async (source: string) => {
    const result = await extract(source);
    return { names: names(result), codes: result.diagnostics.map(({ code }) => code) };
  };

  it(
    "propiedad: da lo mismo que si fueran otros signos",
    async () => {
      const mark = fc.constantFrom("<<<<<<<", "=======", "|||||||", ">>>>>>>");
      const rest = fc.constantFrom("", " HEAD", " */", " `", ' "', " //", " /*", " ${", " </p>");
      // Cada envoltura cierra en la línea que sigue al signo lo que abrió antes.
      const wrap = fc.constantFrom(
        (body: string, i: number) => `export const t${i} = \`\n${body}\`;`,
        (body: string, i: number) => `/*\n${body}*/\nexport function f${i}() {}`,
        (body: string, i: number) => `export const s${i} = "\\\n${body.replace(/\n/g, "\\\n")}";`,
      );
      const block = fc.tuple(wrap, fc.array(fc.tuple(mark, rest), { minLength: 1, maxLength: 4 }));
      const file = fc.tuple(
        fc.array(block, { minLength: 1, maxLength: 4 }),
        fc.boolean(),
        fc.boolean(),
      );
      await fc.assert(
        fc.asyncProperty(file, async ([blocks, crlf, bom]) => {
          const written = blocks.map(([around, marks], i) => {
            // Lo que cerraría antes de tiempo su envoltura no va.
            const body = marks
              .map(([sign, tail]) => `${sign}${tail.replace(/\*\/|`|"|\$\{/g, "")}\n`)
              .join("");
            return around(`<<<<<<< a\n${body}`, i);
          });
          let source = `${written.join("\n")}\nexport function after() {}\n`;
          if (crlf) source = source.replace(/\n/g, "\r\n");
          const plain = source.replace(/<{7}|={7}|\|{7}|>{7}/g, "xxxxxxx");
          const expected = await read(plain);
          expect(expected.codes).toEqual([]);
          expect(await read(bom ? `\uFEFF${source}` : source)).toEqual(expected);
        }),
        { numRuns: 60 },
      );
    },
    VARIOS,
  );
});
