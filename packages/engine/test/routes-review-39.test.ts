// Fallos del repaso (3.9) en las rutas de TypeScript y JavaScript. El número es el de la fila.
import { describe, expect, it } from "vitest";
import { EXPRESS, FASTIFY, routes } from "./endpoints-helpers";

const F = "function f() {}\n";
const NEST = 'import { Controller, Get } from "@nestjs/common";\n';
const CATS = `${NEST}@Controller("cats") export class Cats { @Get() all() {} }`;
const MAIN = 'import { NestFactory } from "@nestjs/core";\nimport { M } from "./m";\n';

describe("fallo 9: propiedades abreviadas", () => {
  it("`register(plugin, { prefix })`", async () => {
    const source = `${FASTIFY}const prefix = "/v1";
async function plugin(s) { s.get("/x", f); }
${F}app.register(plugin, { prefix });`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /v1/x a.ts#f"]);
  });

  it("`{ …, handler }`, en `route` y en las opciones", async () => {
    const source = `${FASTIFY}function handler() {}
app.route({ method: "GET", url: "/x", handler });
app.post("/y", { handler });`;
    expect(await routes({ "a.ts": source })).toEqual([
      "GET /x a.ts#handler",
      "POST /y a.ts#handler",
    ]);
  });

  it("`{ …, url }`", async () => {
    const source = `${FASTIFY}const url = "/u";\n${F}app.route({ method: "GET", url, handler: f });`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /u a.ts#f"]);
  });

  it("`{ method, url, handler }`", async () => {
    const source = `${FASTIFY}const method = "POST";
const url = "/u";
function handler() {}
app.route({ method, url, handler });`;
    expect(await routes({ "a.ts": source })).toEqual(["POST /u a.ts#handler"]);
  });

  it("`@Controller({ path })`", async () => {
    const source = `${NEST}const path = "cats";
@Controller({ path }) export class Cats { @Get() all() {} }`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /cats a.ts#Cats.all"]);
  });

  it("sin poder resolver la constante, la ruta sale como probable", async () => {
    const source = `${FASTIFY}${F}export function add(method, url) {
  app.route({ method: "GET", url, handler: f });
  app.route({ method, url: "/m", handler: f });
}`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /{url} a.ts#f ?", "ANY /m a.ts#f ?"]);
  });
});

describe("fallo 25: controlador sin nombre", () => {
  it.each([
    ["con nombre", '@Controller("c") export default class C { @Get("g") h() {} }'],
    ["sin nombre", '@Controller("c") export default class { @Get("g") h() {} }'],
    ["decorador tras `default`", 'export default @Controller("c") class { @Get("g") h() {} }'],
  ])("%s", async (_, head) => {
    const found = await routes({ "a.ts": `${NEST}${head}` });
    expect(found.map((line) => line.split(" ").slice(0, 2).join(" "))).toEqual(["GET /c/g"]);
  });
});

describe("fallo 81: llamadas con `await` y tipos", () => {
  it("`register` y `get` con `await` y tipos dan las mismas rutas", async () => {
    const source = `${FASTIFY}${F}async function plugin(s) { s.get("/x", f); }
async function start() {
  await app.register<Opts>(plugin, { prefix: "/v1" });
  await app.get<Opts>("/y", f);
  !app.post!<Opts>("/z", f);
}`;
    expect(await routes({ "a.ts": source })).toEqual([
      "GET /v1/x a.ts#f",
      "GET /y a.ts#f",
      "POST /z a.ts#f",
    ]);
  });

  it("`await NestFactory.create<X>(M)` no pierde el prefijo global", async () => {
    const main = `${MAIN}async function start() {
  const app = await NestFactory.create<NestExpressApplication>(M);
  app.setGlobalPrefix("api");
}`;
    expect(await routes({ "main.ts": main, "cats.ts": CATS })).toEqual([
      "GET /api/cats cats.ts#Cats.all",
    ]);
  });
});

describe("fallo 82: `NestFactory.create(M).then(…)`", () => {
  it.each([
    ["flecha", "NestFactory.create(M).then((app) => { app.setGlobalPrefix('api'); });"],
    ["sin paréntesis", "NestFactory.create(M).then(app => app.setGlobalPrefix('api'));"],
    [
      "función",
      "NestFactory.create(M).then(async function (app) { app.setGlobalPrefix('api'); });",
    ],
    ["con tipos", "NestFactory.create<X>(M).then((app) => { app.setGlobalPrefix('api'); });"],
  ])("%s", async (_, start) => {
    expect(await routes({ "main.ts": `${MAIN}${start}`, "cats.ts": CATS })).toEqual([
      "GET /api/cats cats.ts#Cats.all",
    ]);
  });

  it("el `then` de otra cosa no pone prefijo", async () => {
    const main = "load().then((app) => { app.setGlobalPrefix('api'); });";
    expect(await routes({ "main.ts": main, "cats.ts": CATS })).toEqual([
      "GET /cats cats.ts#Cats.all",
    ]);
  });
});

describe("fallo 88: `%5F` en las carpetas de Next", () => {
  const GET = "export function GET() {}";

  it.each([
    ["app/%5Finternal/route.ts", "/_internal"],
    ["app/api/%5fx/[id]/route.ts", "/api/_x/:id"],
  ])("%s", async (path, served) => {
    // El identificador de quien atiende escribe `%` como `%25`.
    const id = `${path.replace("%", "%25")}#GET`;
    expect(await routes({ [path]: GET })).toEqual([`GET ${served} ${id}`]);
  });

  it("una carpeta que empieza por `_` sigue sin dar rutas", async () => {
    expect(await routes({ "app/_internal/route.ts": GET })).toEqual([]);
  });
});

describe("fallo 103: un middleware declarado con `function`", () => {
  const app = (auth: string) => `${EXPRESS}${auth}
const r = express.Router();
${F}r.get("/x", f);
app.use(auth, r);`;

  it.each(["function auth() {}", "export function auth() {}", "async function auth() {}"])(
    "%s",
    async (auth) => {
      expect(await routes({ "a.ts": app(auth) })).toEqual(["GET /x a.ts#f"]);
    },
  );

  it("uno desconocido sigue dejando las rutas como probables", async () => {
    expect(await routes({ "a.ts": app("") })).toEqual(["GET /x a.ts#f ?"]);
  });
});

describe("fallo 108: un enrutador creado por una función y montado desde otro archivo", () => {
  const CRUD = `import { Router } from "express";
function f() {}
export function crud() {
  const r = Router();
  r.get("/", f);
  return r;
}
`;
  const main = (names: string) => `${EXPRESS}import { ${names} } from "./r";\n`;

  it("conserva el prefijo", async () => {
    const files = {
      "r.ts": `${CRUD}export const libros = crud();`,
      "a.ts": `${main("libros")}app.use("/libros", libros);`,
    };
    expect(await routes(files)).toEqual(["GET /libros r.ts#f"]);
  });

  it("con dos, salen los dos y ninguno en `/`", async () => {
    const files = {
      "r.ts": `${CRUD}export const libros = crud();\nexport const autores = crud();`,
      "a.ts": `${main("libros, autores")}app.use("/libros", libros);\napp.use("/autores", autores);`,
    };
    expect(await routes(files)).toEqual(["GET /libros r.ts#f", "GET /autores r.ts#f"]);
  });

  it("con la función en un tercer archivo y la constante exportada por defecto", async () => {
    const files = {
      "crud.ts": CRUD,
      "r.ts": 'import { crud } from "./crud";\nconst libros = crud();\nexport default libros;',
      "a.ts": `${EXPRESS}import libros from "./r";\napp.use("/libros", libros);`,
    };
    expect(await routes(files)).toEqual(["GET /libros crud.ts#f"]);
  });

  it("en Python, también", async () => {
    const files = {
      "lib.py": `from fastapi import APIRouter

def crud():
    router = APIRouter()

    @router.get("/todo")
    def listar():
        pass

    return router

libros = crud()
autores = crud()
`,
      "main.py": `from fastapi import FastAPI
from lib import libros, autores

app = FastAPI()
app.include_router(libros, prefix="/libros")
app.include_router(autores, prefix="/autores")
`,
    };
    const found = await routes(files);
    expect(found.map((line) => line.replace(/ lib\.py\S*| -/, ""))).toEqual([
      "GET /libros/todo",
      "GET /autores/todo",
    ]);
  });
});

describe("fallo 110: un enrutador creado por asignación", () => {
  it.each([
    ["encadenada", "const app = module.exports = express();"],
    ["después de declararlo", "let app;\napp = express();"],
    ["declarado con su tipo", "let app: Express;\napp = express();"],
    [
      "dentro de una función",
      "function start() {\n  let app;\n  app = express();\n  app.get('/x', f);\n}",
    ],
    ["`Router` encadenado", "var app = module.exports = express.Router();"],
  ])("%s", async (_, head) => {
    const use = head.includes("app.get") ? "" : "app.get('/x', f);";
    const source = `import express from "express";\n${F}${head}\n${use}`;
    const found = await routes({ "a.ts": source });
    expect(found.map((line) => line.replace(" ?", ""))).toEqual(["GET /x a.ts#f"]);
  });

  it("asignado en otra función a la variable del módulo", async () => {
    const source = `${F}import express from "express";
let app;
export function start() { app = express(); }
app.get("/x", f);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f"]);
  });

  it("asignar otra cosa no crea un enrutador", async () => {
    const source = `${F}let cache;\ncache = new Map();\ncache.get("/x", f);`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});

describe("fallo 111: otro nombre del mismo enrutador", () => {
  it.each([
    ["`withTypeProvider`", "const t = app.withTypeProvider<Z>();"],
    ["sin tipos", "const t = app.withTypeProvider();"],
    ["una copia", "const t = app;"],
    ["una copia de la copia", "const s = app;\nconst t = s;"],
  ])("%s", async (_, alias) => {
    const source = `${FASTIFY}${F}${alias}\nt.get("/a", f);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /a a.ts#f"]);
  });

  it("dentro de un plugin, conserva el prefijo", async () => {
    const source = `${FASTIFY}${F}async function plugin(s) {
  const t = s.withTypeProvider<Z>();
  t.get("/a", f);
}
app.register(plugin, { prefix: "/p" });`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /p/a a.ts#f"]);
  });

  it("exportado con otro nombre y montado desde otro archivo", async () => {
    const files = {
      "r.ts": `import { Router } from "express";
${F}const router = Router();
router.get("/a", f);
export const api = router;`,
      "a.ts": `${EXPRESS}import { api } from "./r";\napp.use("/p", api);`,
    };
    expect(await routes(files)).toEqual(["GET /p/a r.ts#f"]);
  });

  it("`const R = express.Router` sigue sin ser un enrutador, y lo que crea sí", async () => {
    const source = `import express from "express";\n${F}const R = express.Router;
R.get("/no", f);
const r = R();
r.get("/a", f);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /a a.ts#f ?"]);
  });
});

describe("fallo 112: opciones de `route` envueltas", () => {
  const options = '{ method: "GET", url: "/x", handler: f }';

  it.each([
    `${options} satisfies RouteOptions`,
    `${options} as const`,
    `${options} as RouteOptions`,
    `(${options})`,
  ])("%s", async (written) => {
    const source = `${FASTIFY}${F}app.route(${written});`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f"]);
  });
});

describe("fallo 123: enrutadores desestructurados", () => {
  it("de lo que da `require`", async () => {
    const source = `const express = require("express");
const { Router } = express;
const app = express();
const r = Router();
${F}r.get("/x", f);
app.use("/p", r);`;
    expect(await routes({ "a.js": source })).toEqual(["GET /p/x a.js#f"]);
  });

  it("de un `import` por defecto, con otro nombre", async () => {
    const source = `${EXPRESS}const { Router: make } = express;
const r = make();
${F}r.get("/x", f);
app.use("/p", r);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /p/x a.ts#f"]);
  });

  it.each([
    ["({ app }: { app: Application })", "app"],
    ["({ app: server }: { app: Application })", "server"],
    ["(other: string, { app }: { app: Application; n: number })", "app"],
  ])("un parámetro %s", async (parameters, name) => {
    const source = `import type { Application } from "express";
${F}export function setup${parameters} { ${name}.get("/x", f); }`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f"]);
  });

  it("desestructurar otra cosa no crea un enrutador", async () => {
    const source = `${F}const { cache } = deps;\ncache.get("/x", f);`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});

describe("fallo 124: el manejador es un campo con una flecha", () => {
  const source = (member: string, handler: string) => `import { Router } from "express";
export class C {
  router = Router();
  ${member}
  constructor() { this.router.get("/a", ${handler}); }
}`;

  it.each([
    ["list = async (req, res) => {};", "this.list", "C.list"],
    ["list = function () {};", "this.list", "C.list"],
    ["list = (req, res) => {};", "this.list.bind(this)", "C.list"],
    ["static list = () => {};", "C.list", "C.list"],
  ])("%s", async (member, handler, expected) => {
    expect(await routes({ "a.ts": source(member, handler) })).toEqual([
      `GET /a a.ts#${expected} ?`,
    ]);
  });

  it.each(["list = 5;", "list = wrap(async () => {});", "list: Handler;"])(
    "%s no se sabe si se puede llamar",
    async (member) => {
      expect(await routes({ "a.ts": source(member, "this.list") })).toEqual(["GET /a - ?"]);
    },
  );
});

describe("fallo 125: el método de `route` no es un texto", () => {
  it.each(["M.Get", "getMethod()", "[M.Get, 'POST']"])("%s", async (method) => {
    const source = `${FASTIFY}${F}app.route({ method: ${method}, url: "/a", handler: f });`;
    expect(await routes({ "a.ts": source })).toEqual(["ANY /a a.ts#f ?"]);
  });

  it("un texto que no es un verbo sigue sin dar ruta", async () => {
    const source = `${FASTIFY}${F}app.route({ method: "LOCK", url: "/a", handler: f });`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});

describe("fallo 146: métodos encadenados que no declaran rutas", () => {
  it.each([
    ['app.disable("x-powered-by").use(cors()).get("/status", f);'],
    ['app.enable("trust proxy").set("views", "x").engine("h", h).get("/status", f);'],
    ['express().set("x", 1).get("/status", f);'],
    ['const s = express().disable("x");\ns.get("/status", f);'],
  ])("Express: %s", async (line) => {
    expect(await routes({ "a.ts": `${EXPRESS}${F}${line}` })).toEqual(["GET /status a.ts#f"]);
  });

  it.each([
    ['fastify().decorate("a", 1).get("/status", f);'],
    ['app.decorateRequest("u", null).addHook("onRequest", h).get("/status", f);'],
    ['app.addSchema({}).setErrorHandler(h).setNotFoundHandler(h).get("/status", f);'],
  ])("Fastify: %s", async (line) => {
    const source = `${FASTIFY}import fastify from "fastify";\n${F}${line}`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /status a.ts#f"]);
  });

  it('`app.get("env")` y lo que se le encadene no son rutas', async () => {
    const source = `${EXPRESS}${F}app.get("env");\nconst v = app.set("env");\nv.get("/x", f);`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});

describe("fallo 157: decoradores de métodos en JavaScript", () => {
  const body = '@Controller("cats") export class Cats { @Get(":id") one() {} }';

  it.each(["a.ts", "a.js", "a.jsx", "a.mjs"])("%s", async (path) => {
    expect(await routes({ [path]: `${NEST}${body}` })).toEqual([`GET /cats/:id ${path}#Cats.one`]);
  });

  it.each([
    ["a.cjs", 'const { Controller, Get } = require("@nestjs/common");', body],
    [
      "a.js",
      'import * as n from "@nestjs/common";',
      '@n.Controller("cats") export class Cats { @n.Get(":id") one() {} }',
    ],
  ])("%s", async (path, head, written) => {
    expect(await routes({ [path]: `${head}\n${written}` })).toEqual([
      `GET /cats/:id ${path}#Cats.one`,
    ]);
  });
});

describe("fallo 173: el tipo de un parámetro está en el JSDoc", () => {
  const F_JS = "function f() {}\n";

  it.each([
    [
      "`import()`",
      '/** @param {import("fastify").FastifyInstance} app */\nexport default async function (app) {',
    ],
    [
      "`@typedef`",
      '/** @typedef {import("fastify").FastifyInstance} App */\n/** @param {App} app */\nexport default async function (app) {',
    ],
    [
      "CommonJS",
      '/**\n * @param {import("fastify").FastifyInstance} app\n */\nmodule.exports = async function (app) {',
    ],
    [
      "flecha",
      '/** @param {import("fastify").FastifyInstance} app */\nconst plugin = async app => {',
    ],
  ])("Fastify con %s", async (_, head) => {
    const found = await routes({ "a.js": `${F_JS}${head}\n  app.get("/x", f);\n};` });
    expect(found).toEqual(["GET /x a.js#f ?"]);
  });

  it("Express", async () => {
    const source = `${F_JS}/** @param {import("express").Express} app */
export function setup(app) { app.get("/x", f); }`;
    expect(await routes({ "a.js": source })).toEqual(["GET /x a.js#f"]);
  });

  it("en TypeScript no cuenta, y un comentario de otra función tampoco", async () => {
    const comment = '/** @param {import("express").Express} app */';
    const ts = `${F_JS}${comment}\nexport function setup(app) { app.get("/x", f); }`;
    expect(await routes({ "a.ts": ts })).toEqual([]);
    const js = `${F_JS}${comment}\nexport function other() {}\nexport function setup(app) { app.get("/x", f); }`;
    expect(await routes({ "a.js": js })).toEqual([]);
  });
});
