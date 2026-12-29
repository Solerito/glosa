// Fallos del repaso (3.9) en las rutas de TypeScript y JavaScript. El número es el de la fila.
import { describe, expect, it } from "vitest";
import { extract } from "./adapter-helpers";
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
    // Un `Router` sin montar: no se sabe bajo qué prefijo queda.
    const doubt = head.includes("Router()") ? " ?" : "";
    expect(found).toEqual([`GET /x a.ts#f${doubt}`]);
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

/** Las rutas que se dan por seguras: las probables acaban en `?`. */
const sure = (found: string[]) => found.filter((line) => !line.endsWith("?"));

describe("fallo 111, ronda 1: se monta lo que se sacó, no otra cosa", () => {
  const ROUTES = `import { Router } from "express";
export const api = Router();
api.get("/a", () => {});
const other = Router();
other.get("/o", () => {});
export default other;`;
  const main = (body: string) => `${EXPRESS}import * as r from "./routes";\n${body}`;

  it.each([
    [
      "const { api } = r, en una función",
      'export function f() { const { api } = r; app.use("/p", api); }',
    ],
    [
      "const x = r.api, en una función",
      'export function f() { const x = r.api; app.use("/p", x); }',
    ],
    ["const { api } = r, en el módulo", 'const { api } = r;\napp.use("/p", api);'],
  ])("%s", async (_, body) => {
    const found = await routes({ "routes.ts": ROUTES, "a.ts": main(body) });
    expect(sure(found)).toEqual(["GET /p/a -"]);
  });

  it("con `require` desestructurado dentro de una función", async () => {
    const files = {
      "r.js": `const { Router } = require("express");
const api = Router();
api.get("/a", () => {});
const other = Router();
other.get("/o", () => {});
module.exports = other;
module.exports.api = api;`,
      "a.js": `const express = require("express");
const app = express();
function f() { const { api } = require("./r"); app.use("/p", api); }`,
    };
    expect(sure(await routes(files))).not.toContain("GET /p/o -");
  });

  const ROUTER =
    'import { Router } from "express";\nexport const router = Router();\nrouter.get("/a", () => {});';

  it.each([
    ["en el módulo", 'const v1 = router;\napp.use("/p", v1);'],
    ["en una función", 'export function f() { const v1 = router; app.use("/p", v1); }'],
  ])("un alias local de un enrutador importado conserva el prefijo, %s", async (_, body) => {
    const files = { "r.ts": ROUTER, "a.ts": `${EXPRESS}import { router } from "./r";\n${body}` };
    expect(await routes(files)).toEqual(["GET /p/a -"]);
  });

  it.each(["[t] = [new Map()];", "({ t } = other);", "t ||= new Map();", "t ??= new Map();"])(
    "`%s` también le da otra cosa",
    async (written) => {
      const source = `${FASTIFY}${F}let t: any = app;\n${written}\nt.get("/a", f);`;
      expect(sure(await routes({ "a.ts": source }))).toEqual([]);
    },
  );
});

describe("fallo 110, ronda 1: `var app = module.exports = express()` se exporta", () => {
  const EX = 'const express = require("express");\n';
  const main = `${EX}const app = express();\nconst r = require("./r");\napp.use("/admin", r);`;
  const route = '\napp.get("/a", (q, s) => 1);';

  it.each([
    "var app = module.exports = express();",
    "const app = exports = module.exports = express();",
    "var app = module.exports = exports = express.Router();",
    "var app = express.Router();\nexports = module.exports = app;",
    "var app;\napp = module.exports = express();",
  ])("%s", async (written) => {
    const files = { "a.js": main, "r.js": `${EX}${written}${route}` };
    expect(await routes(files)).toEqual(["GET /admin/a -"]);
  });
});

const CRUD = `import { Router } from "express";
export function crud(_?: unknown) {
  const r = Router();
  r.get("/", () => {});
  return r;
}
`;

describe("fallo 108, ronda 1: el enrutador que devuelve una función", () => {
  const app = (names: string, body: string) => `${EXPRESS}import ${names} from "./l";\n${body}`;
  const use = app("{ libros }", 'app.use("/libros", libros);');
  const made = (written: string, head = "") =>
    `import { crud } from "./c";\n${head}export const libros = ${written};`;

  it.each([["con una llamada de argumento", made("crud(db())", 'import { db } from "./db";\n')]])(
    "%s",
    async (_, source) => {
      const files = {
        "c.ts": CRUD,
        "db.ts": "export function db() {}",
        "l.ts": source,
        "a.ts": use,
      };
      expect(await routes(files)).toEqual(["GET /libros -"]);
    },
  );

  it("con `C.crud()`", async () => {
    const files = {
      "c.ts": `import { Router } from "express";
export class C { static crud() { const r = Router(); r.get("/", () => {}); return r; } }`,
      "l.ts": 'import { C } from "./c";\nexport const libros = C.crud();',
      "a.ts": use,
    };
    expect(await routes(files)).toEqual(["GET /libros -"]);
  });

  it("con `export default crud()`", async () => {
    const files = {
      "c.ts": CRUD,
      "l.ts": 'import { crud } from "./c";\nexport default crud();',
      "a.ts": app("libros", 'app.use("/libros", libros);'),
    };
    expect(await routes(files)).toEqual(["GET /libros -"]);
  });

  it("con `exports.libros = crud()`", async () => {
    const files = {
      "c.js": `const express = require("express");
exports.crud = function crud() { const r = express.Router(); r.get("/", () => {}); return r; };`,
      "l.js": 'const { crud } = require("./c");\nexports.libros = crud();',
      "a.js": `const express = require("express");
const app = express();
const { libros } = require("./l");
app.use("/libros", libros);`,
    };
    expect(await routes(files)).toEqual(["GET /libros -"]);
  });

  it("si no se ve que lo devuelva, la ruta sale como probable", async () => {
    const files = {
      "c.ts": CRUD.replace("return r;", "return wrap(r);"),
      "l.ts": made("crud()"),
      "a.ts": use,
    };
    expect(await routes(files)).toEqual(["GET /libros - ?"]);
  });

  it("en el mismo archivo, segura", async () => {
    const source = `${EXPRESS}${CRUD.replace('import { Router } from "express";\n', "").replace("Router()", "express.Router()")}const libros = crud();
app.use("/libros", libros);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /libros -"]);
  });

  it("una constante que nadie monta no cambia las rutas de la función", async () => {
    const files = {
      "l.ts": `import express from "express";
import { createServer } from "node:http";
function make() { const app = express(); app.get("/x", () => {}); return createServer(app); }
export const server = make();`,
    };
    expect(await routes(files)).toEqual(["GET /x -"]);
  });
});

describe("fallo 108, ronda 1: lo que se añade a una constante es solo suyo", () => {
  const extra = 'a.get("/only-a", () => {});';
  const mounts = 'app.use("/a", a);\napp.use("/b", b);';
  const expected = ["GET /a -", "GET /a/only-a -", "GET /b -"];

  it("desde otro archivo", async () => {
    const files = {
      "c.ts": CRUD,
      "l.ts": `import { crud } from "./c";\nexport const a = crud();\nexport const b = crud();\n${extra}`,
      "a.ts": `${EXPRESS}import { a, b } from "./l";\n${mounts}`,
    };
    expect((await routes(files)).sort()).toEqual(expected);
  });

  it("en el mismo archivo", async () => {
    const own = `function crud() { const r = express.Router(); r.get("/", () => {}); return r; }`;
    const source = `${EXPRESS}${own}\nconst a = crud();\nconst b = crud();\n${extra}\n${mounts}`;
    expect((await routes({ "a.ts": source })).sort()).toEqual(expected);
  });

  it("dentro de una función", async () => {
    const own = `function crud() { const r = express.Router(); r.get("/", () => {}); return r; }`;
    const source = `${EXPRESS}${own}
export function setup() {
  const a = crud();
  const b = crud();
  ${extra}
  ${mounts}
}`;
    expect((await routes({ "a.ts": source })).sort()).toEqual(expected);
  });

  it("lo que se añade a la aplicación que da una función sigue siendo seguro", async () => {
    const files = {
      "c.ts": `import express from "express";
export function build() { const app = express(); app.get("/base", () => {}); return app; }`,
      "l.ts": `import { build } from "./c";\nconst app = build();\napp.get("/extra", () => {});`,
    };
    expect((await routes(files)).sort()).toEqual(["GET /base -", "GET /extra -"]);
  });
});

describe("fallo 108, ronda 1: otras formas de guardar y de devolver lo creado", () => {
  const app = (body: string) => `${EXPRESS}import { libros } from "./l";\n${body}`;
  const mounted = 'app.use("/libros", libros);';

  it.each([
    ["con su tipo escrito", 'import type { Router } from "express";\n', ": Router", "crud()"],
    ["tras un `await`", "", "", "await crud()"],
  ])("%s", async (_, head, type, made) => {
    const files = {
      "c.ts": CRUD,
      "l.ts": `import { crud } from "./c";\n${head}export const libros${type} = ${made};`,
      "a.ts": app(mounted),
    };
    expect(await routes(files)).toEqual(["GET /libros -"]);
  });

  it("lo que devuelve encadenado, `return r.use(x)`, se ve que es su enrutador", async () => {
    const files = {
      "c.ts": CRUD.replace("return r;", "return r.use(log);"),
      "l.ts": 'import { crud } from "./c";\nexport const libros = crud();',
      "a.ts": app(mounted),
    };
    expect(await routes(files)).toEqual(["GET /libros -"]);
  });

  it("con `module.exports = crud()`", async () => {
    const files = {
      "c.js": `const express = require("express");
module.exports = function crud() { const r = express.Router(); r.get("/", () => {}); return r; };`,
      "l.js": 'const crud = require("./c");\nmodule.exports = crud();',
      "a.js": `const express = require("express");
const app = express();
app.use("/libros", require("./l"));`,
    };
    expect(await routes(files)).toEqual(["GET /libros -"]);
  });

  it("con `exports.libros = crud()` usado como `require(…).libros`", async () => {
    const files = {
      "c.js": `const express = require("express");
exports.crud = function crud() { const r = express.Router(); r.get("/", () => {}); return r; };`,
      "l.js": 'const { crud } = require("./c");\nexports.libros = crud();',
      "a.js": `const express = require("express");
const app = express();
const l = require("./l");
app.use("/libros", l.libros);`,
    };
    expect(await routes(files)).toEqual(["GET /libros -"]);
  });

  const inline = (result: string) => ({
    "c.ts": `import { Router } from "express";
export function make() { const r = Router(); r.get("/x", () => {}); return ${result}; }`,
    "a.ts": `${EXPRESS}import { make } from "./c";\napp.use("/pre", make());`,
  });

  it("montada al llamarla y sin devolver su enrutador, probable", async () => {
    expect(await routes(inline("(q, s, next) => next()"))).toEqual(["GET /pre/x - ?"]);
  });

  it("montada al llamarla y devolviéndolo, segura", async () => {
    expect(await routes(inline("r"))).toEqual(["GET /pre/x -"]);
  });

  it("lo añadido a lo que no se ve que sea un enrutador no sale como seguro", async () => {
    const source = `${EXPRESS}function make() { const r = express(); r.get("/x", () => {}); return wrap(r); }
const client = make();
client.get("/y", () => {});`;
    expect((await routes({ "a.ts": source })).sort()).toEqual(["GET /x -", "GET /y - ?"]);
  });

  const passed = `function setup(r) { r.use("/sub", sub); return r; }
const api = setup(express.Router());
app.use("/p", api);`;
  const sub = 'const sub = Router();\nsub.get("/x", () => {});\n';

  it.each([
    ["en el mismo archivo", { "a.ts": `${EXPRESS}${sub}${passed}` }],
    [
      "en otro",
      {
        "s.ts": `import { Router } from "express";\n${sub}export function setup(r) { r.use("/sub", sub); return r; }`,
        "a.ts": `${EXPRESS}import { setup } from "./s";\nconst api = setup(express.Router());\napp.use("/p", api);`,
      },
    ],
  ])(
    "lo que la función monta en el que recibe y devuelve conserva el prefijo, %s",
    async (_, files) => {
      expect(await routes(files)).toEqual(["GET /p/sub/x -"]);
    },
  );

  it("unas constantes que se llaman en círculo no cuelgan ni dan rutas", async () => {
    const source = `${EXPRESS}const a = b();\nconst b = a();\nconst c = c();
a.get("/a", () => {});\napp.use("/c", c);`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});

describe("fallo 108, ronda 1: en Python, también", () => {
  const CRUD_PY = `from fastapi import APIRouter

def crud(_=None):
    router = APIRouter(prefix="/c")

    @router.get("/todo")
    def listar():
        pass

    return router
`;
  const main = (names: string, body: string) =>
    `from fastapi import FastAPI\nfrom lib import ${names}\n\napp = FastAPI()\n${body}\n`;
  const found = async (files: Record<string, string>) =>
    (await routes(files)).map((line) => line.replace(/ \w+\.py#\S+| -/, "")).sort();
  const two = 'app.include_router(a, prefix="/a")\napp.include_router(b, prefix="/b")';
  const extra = '@a.get("/only-a")\ndef x():\n    pass\n';
  const expected = ["GET /a/c/only-a", "GET /a/c/todo", "GET /b/c/todo"];

  it("lo añadido a una constante es solo suyo, en el mismo archivo", async () => {
    const files = {
      "lib.py": `${CRUD_PY}\na = crud()\nb = crud()\n\n${extra}`,
      "main.py": main("a, b", two),
    };
    expect(await found(files)).toEqual(expected);
  });

  it("con una llamada de argumento y la función en otro archivo", async () => {
    const files = {
      "c.py": CRUD_PY,
      "lib.py": "from c import crud\n\nlibros = crud(db())\n",
      "main.py": main("libros", 'app.include_router(libros, prefix="/libros")'),
    };
    expect(await found(files)).toEqual(["GET /libros/c/todo"]);
  });

  it("si no devuelve su enrutador, no sale como segura", async () => {
    const files = {
      "lib.py": `${CRUD_PY.replace("return router", "return wrap(router)")}\nlibros = crud()\n`,
      "main.py": main("libros", 'app.include_router(libros, prefix="/libros")'),
    };
    const lines = await found(files);
    expect(lines.filter((line) => !line.endsWith("?"))).toEqual([]);
  });
});

describe("fallo 82, ronda 1: el prefijo puesto tras un `.then()`", () => {
  const CATS = `import { Controller, Get } from "@nestjs/common";
@Controller("cats") export class Cats { @Get() all() {} }`;
  const main = (body: string) => `import { NestFactory } from "@nestjs/core";
import { M } from "./m";
${body}`;
  const sets = 'app.setGlobalPrefix("api");';
  const run = async (body: string, extra: Record<string, string> = {}) =>
    await routes({ "main.ts": main(body), "c.ts": CATS, ...extra });

  it.each([
    [
      "una función del archivo",
      `function setup(app) { ${sets} }\nNestFactory.create(M).then(setup);`,
    ],
    [
      "una flecha del archivo",
      `const setup = (app) => { ${sets} };\nNestFactory.create(M).then(setup);`,
    ],
    ["la promesa guardada", `const p = NestFactory.create(M);\np.then((app) => { ${sets} });`],
    [
      "la promesa guardada y una función",
      `const p = NestFactory.create(M);\nfunction s(app) { ${sets} }\np.then(s);`,
    ],
  ])("%s", async (_, body) => {
    expect(await run(body)).toEqual(["GET /api/cats c.ts#Cats.all"]);
  });

  it("de otro archivo y sin tipo, probable", async () => {
    const extra = { "s.ts": `export function setup(app) { ${sets} }` };
    const found = await run(
      'import { setup } from "./s";\nNestFactory.create(M).then(setup);',
      extra,
    );
    expect(found).toEqual(["GET /cats c.ts#Cats.all ?"]);
  });

  it("de otro archivo y con tipo, el prefijo que pone", async () => {
    const extra = {
      "s.ts": `import type { INestApplication } from "@nestjs/common";
export function setup(app: INestApplication) { ${sets} }`,
    };
    const found = await run(
      'import { setup } from "./s";\nNestFactory.create(M).then(setup);',
      extra,
    );
    expect(found).toEqual(["GET /api/cats c.ts#Cats.all"]);
  });

  it.each([
    "NestFactory.create(M).then((app) => app.listen(3000));",
    "NestFactory.create(M).then(() => console.log(1));",
    "const p = NestFactory.create(M);\np.then((app) => app.listen(3000));",
    "function setup(app) { app.listen(3000); }\nNestFactory.create(M).then(setup);",
    "other().then(setup);",
  ])("`%s` sigue siendo seguro", async (body) => {
    expect(await run(body)).toEqual(["GET /cats c.ts#Cats.all"]);
  });
});

/** Las rutas que se dan por seguras: las probables acaban en `?`. */
const RESULT = "fallo 108, ronda 2";

describe(`${RESULT}: la función devuelve el enrutador que recibe`, () => {
  const project = (body: string, call = "make(Router())") => ({
    "l.ts": `import { Router } from "express";
import type { Host } from "./host";
${body}`,
    "app.ts": `${EXPRESS}import { make } from "./l";\nconst m = ${call};\napp.use("/p", m);`,
  });
  const inner = 'const r = Router();\n  r.get("/x", () => {});\n  base.use("/in", r);';

  it.each([
    ["con un tipo propio", `export function make(base: Host) {\n  ${inner}\n  return base;\n}`],
    [
      "con un `return null` además",
      `export function make(base: any) {\n  ${inner}\n  if (!base) return null;\n  return base;\n}`,
    ],
  ])("%s, bajo los dos prefijos", async (_, body) => {
    expect(await routes(project(body))).toEqual(["GET /p/in/x -"]);
  });

  it("de segundo parámetro, bajo los dos prefijos", async () => {
    const body = `export function make(n: number, base) {\n  ${inner}\n  return base;\n}`;
    expect(await routes(project(body, "make(1, Router())"))).toEqual(["GET /p/in/x -"]);
  });

  it("con otro `return` además, probable y con el prefijo", async () => {
    const body = `export function make(base: any) {\n  ${inner}\n  if (!base) return other();\n  return base;\n}`;
    expect(await routes(project(body))).toEqual(["GET /p/in/x - ?"]);
  });

  it("en JavaScript", async () => {
    const files = {
      "l.js": `const { Router } = require("express");
exports.make = function make(base) {
  ${inner}
  return base;
};`,
      "app.js": `const express = require("express");
const app = express();
const { make } = require("./l");
app.use("/p", make(express.Router()));`,
    };
    expect((await routes(files)).filter((line) => line.startsWith("GET /p/x"))).toEqual([]);
  });
});

describe(`${RESULT}: puede devolver una cosa u otra`, () => {
  const project = (body: string, mount = 'const made = make(true);\napp.use("/pre", made);') => ({
    "r.ts": 'import { Router } from "express";\nexport const ready = Router();',
    "l.ts": `import { Router } from "express";
import { ready } from "./r";
export function make(flag: boolean) {
  const r = Router();
  r.get("/x", () => {});
${body}
}`,
    "app.ts": `${EXPRESS}import { make } from "./l";\n${mount}`,
  });

  it.each([
    ["otra llamada", "if (flag) return other();\n  return r;"],
    ["un miembro", "if (flag) return r.ready;\n  return r;"],
    ["un ternario", "return flag ? ready : r;"],
    ["un objeto", "if (flag) return { r };\n  return r;"],
  ])("%s: probable y con el prefijo", async (_, body) => {
    expect(await routes(project(body))).toEqual(["GET /pre/x - ?"]);
  });

  it("montando la llamada misma", async () => {
    const files = project("if (flag) return ready;\n  return r;", 'app.use("/pre", make(true));');
    expect(await routes(files)).toEqual(["GET /pre/x - ?"]);
  });

  it("con su tipo escrito en la constante", async () => {
    const mount = `const made: Router = make(true);\nmade.get("/own", () => {});\napp.use("/pre", made);`;
    const found = await routes(project("if (flag) return ready;\n  return r;", mount));
    expect(found.sort()).toEqual(["GET /pre/own -", "GET /pre/x - ?"]);
  });

  it("dos enrutadores suyos: los dos probables", async () => {
    const body = `const s = Router();
  s.get("/s", () => {});
  if (flag) return s;
  return r;`;
    expect((await routes(project(body))).sort()).toEqual(["GET /pre/s - ?", "GET /pre/x - ?"]);
  });

  it.each([
    ["una llamada encadenada", "return r.use(mw);"],
    ["un `await`", "return await r;"],
    ["paréntesis", "return (r);"],
    ["`as`", "return r as Router;"],
    ["`!`", "return r!;"],
    ["`satisfies`", "return r satisfies Router;"],
    ["un `return null` además", "if (flag) return null;\n  return r;"],
    ["un `return;` además", "if (flag) return;\n  return r;"],
    ["un `return undefined` además", "if (flag) return undefined;\n  return r;"],
    ["el mismo dos veces", "if (flag) return r;\n  return r;"],
    ["un `throw`", "if (flag) throw new Error();\n  return r;"],
    ["los `return` de un manejador", 'r.get("/y", (q, s) => { return s.json(1); });\n  return r;'],
    ["una función de dentro", "function f() { return ready; }\n  return r;"],
  ])("sigue segura con %s", async (_, body) => {
    expect(await routes(project(body))).toContain("GET /pre/x -");
  });

  it.each([
    ["declarada sin valor", "let s;\n  s = Router();"],
    ["que se encadena consigo misma", "let s = Router();\n  s = s.use(mw);"],
    ["declarada con `null`", "let s = null;\n  s = Router();"],
  ])("sigue segura %s", async (_, declaration) => {
    const files = {
      "l.ts": `import { Router } from "express";
export function make() {
  ${declaration}
  s.get("/x", () => {});
  return s;
}`,
      "app.ts": `${EXPRESS}import { make } from "./l";\nconst made = make();\napp.use("/pre", made);`,
    };
    expect(await routes(files)).toEqual(["GET /pre/x -"]);
  });
});

describe("fallo 111, ronda 2: lo que guarda lo creado recibe un solo valor", () => {
  const CRUD = `import { Router } from "express";
export function make() {
  const r = Router();
  r.get("/x", () => {});
  return r;
}
`;
  const use = `${EXPRESS}import { made } from "./l";\napp.use("/pre", made);`;

  it.each([
    ["`=` con otra fábrica", "let made = make();\nmade = make2();"],
    ["`=` con `null`", "let made = make();\nmade = null;"],
    ["`||=`", "let made = make();\nmade ||= other;"],
    ["`??=`", "let made = make();\nmade ??= other;"],
    ["desestructurando", "let made = make();\n[made] = list;"],
    ["en un `for of`", "let made = make();\nfor (made of list) {}"],
    ["dentro de una función", "let made = make();\nfunction stop() { made = null; }"],
    ["según una condición", "let made = make();\nif (x) made = make();"],
  ])("reasignada %s: probable y con el prefijo", async (_, body) => {
    const files = { "l.ts": `${CRUD}${body}\nexport { made };`, "app.ts": use };
    expect(await routes(files)).toEqual(["GET /pre/x - ?"]);
  });

  it("exportada con `let` en su declaración", async () => {
    const files = { "l.ts": `${CRUD}export let made = make();\nmade = make2();`, "app.ts": use };
    expect(await routes(files)).toEqual(["GET /pre/x - ?"]);
  });

  const JS = `const { Router } = require("express");
function make() { const r = Router(); r.get("/x", () => {}); return r; }
`;
  const main = (name: string) => `const express = require("express");
const app = express();
app.use("/pre", ${name});`;

  it.each([
    [
      "`exports.x` dos veces",
      "exports.made = make();\nexports.made = null;",
      'require("./l").made',
    ],
    [
      "`module.exports` en las dos ramas",
      "if (x) module.exports = make();\nelse module.exports = make();",
      'require("./l")',
    ],
  ])("%s: probable y con el prefijo", async (_, body, name) => {
    const files = { "l.js": `${JS}${body}`, "app.js": main(name) };
    expect(await routes(files)).toEqual(["GET /pre/x - ?"]);
  });

  it("el `exports.x = void 0` que se escribe antes no cuenta", async () => {
    const files = {
      "l.js": `${JS}exports.made = void 0;\nexports.made = make();`,
      "app.js": main('require("./l").made'),
    };
    expect(await routes(files)).toEqual(["GET /pre/x -"]);
  });

  it("un export y una constante con el mismo nombre son dos", async () => {
    const files = {
      "l.js": `const { Router } = require("express");
function a() { const r = Router(); r.get("/a", () => {}); return r; }
function b() { const r = Router(); r.get("/b", () => {}); return r; }
const api = a();
exports.api = b();`,
      "app.js": main('require("./l").api'),
    };
    expect(sure(await routes(files))).toEqual(["GET /pre/b -"]);
  });
});

describe("fallo 177: el nombre de la función es de lo que devuelve", () => {
  const project = (body: string) => ({
    "l.ts": `import { type Express, Router } from "express";\n${body}`,
    "app.ts": `${EXPRESS}import { make } from "./l";\napp.use("/p", make(app));`,
  });
  const own = 'const r = Router();\n  r.get("/x", () => {});';

  it.each([
    ["`app: Express`", "app: Express", "GET /health -"],
    ["`parent: Router`", "app: Router", "GET /health - ?"],
  ])("con %s, lo del parámetro no lleva el prefijo", async (_, param, health) => {
    const body = `export function make(${param}) {
  app.get("/health", () => {});
  ${own}
  return r;
}`;
    expect((await routes(project(body))).sort()).toEqual([health, "GET /p/x -"]);
  });

  it("montándolo en el recibido, el enrutador no se monta en sí mismo", async () => {
    const body = `export function make(app: Express) {
  ${own}
  app.use("/in", r);
  return r;
}`;
    expect(await routes(project(body))).toContain("GET /in/x -");
  });

  it("un plugin que no devuelve nada se sigue llamando como la función", async () => {
    const source = `${FASTIFY}async function users(f) { f.get("/x", () => {}); }
app.register(users, { prefix: "/users" });`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /users/x -"]);
  });

  it("y el que devuelve el que recibe, también", async () => {
    const source = `${FASTIFY}async function users(f) { f.get("/x", () => {}); return f; }
app.register(users, { prefix: "/users" });`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /users/x -"]);
  });
});

describe(`${RESULT}: los topes de lo que se apunta para el enlazador`, () => {
  const CRUD = `import { Router } from "express";
export function make() {
  const r = Router();
  r.get("/x", () => {});
  return r;
}
`;
  const lines = (count: number, line: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => line(i)).join("\n");
  const use = `${EXPRESS}import { libros } from "./m";\napp.use("/libros", libros);`;

  it("1.000 funciones que devuelven lo que reciben no estorban a la fábrica", async () => {
    const files = {
      "m.ts": `import { Router } from "express";
${lines(1_000, (i) => `function id${i}(v) { return v }`)}
export function make() { const r = Router(); r.get("/x", () => {}); return r; }
export const libros = make();`,
      "app.ts": use,
    };
    expect(await routes(files)).toEqual(["GET /libros/x -"]);
  }, 60_000);

  it("1.200 constantes delante de la que importa", async () => {
    const files = {
      "l.ts": CRUD,
      "m.ts": `import { make } from "./l";
${lines(1_200, (i) => `const n${i} = z.string();`)}
export const libros = make();`,
      "app.ts": use,
    };
    expect(await routes(files)).toEqual(["GET /libros/x -"]);
  }, 60_000);

  it("`exports.x = crear()` detrás de 1.000 constantes", async () => {
    const files = {
      "l.js": `const { Router } = require("express");
exports.make = function make() { const r = Router(); r.get("/x", () => {}); return r; };`,
      "m.js": `const { make } = require("./l");
${lines(1_000, (i) => `const n${i} = z.string();`)}
exports.libros = make();`,
      "app.js": `const express = require("express");
const app = express();
app.use("/libros", require("./m").libros);`,
    };
    expect(await routes(files)).toEqual(["GET /libros/x -"]);
  }, 60_000);
});

describe("fallo 111, ronda 2: demasiadas reasignaciones", () => {
  const codes = async (source: string) =>
    (await extract(source)).diagnostics.map(({ code }) => code);
  const many = Array.from({ length: 20_001 }, (_, i) => `v${i} = 1;`).join("\n");

  it("sin rutas, no avisan de rutas", async () => {
    expect(await codes(many)).toEqual([]);
  }, 60_000);

  it("con rutas, avisan y lo que se guarda deja de ser seguro", async () => {
    const source = `${EXPRESS}${many}
function make() { const r = express.Router(); r.get("/x", () => {}); return r; }
let t = app;
t = new Map();
t.get("/no", () => {});
const made = make();
app.use("/pre", made);`;
    expect(await codes(source)).toEqual(["limit-reached"]);
    expect(await routes({ "a.ts": source })).toEqual(["GET /pre/x - ?"]);
  }, 60_000);
});

describe(`${RESULT}: en Python, también`, () => {
  const LIB = `from fastapi import APIRouter
ready = APIRouter()

def make(flag=True):
    r = APIRouter()

    @r.get("/x")
    def x():
        pass

`;
  const app = (body: string) => `from fastapi import FastAPI\n${body}\napp = FastAPI()\n`;
  const across = (body: string, mount = 'app.include_router(made, prefix="/pre")') => ({
    "l.py": `${LIB}${body}\n\nmade = make()\n`,
    "app.py": `${app("from l import made, make")}${mount}\n`,
  });

  it.each([
    ["según una condición", "    if flag:\n        return ready\n    return r"],
    ["con un ternario", "    return ready if flag else r"],
    ["tras reasignar su variable", "    r = ready\n    return r"],
    ["otra llamada", "    if flag:\n        return other()\n    return r"],
  ])("devuelve una cosa u otra, %s: probable y con el prefijo", async (_, body) => {
    expect(await routes(across(body))).toEqual(["GET /pre/x - ?"]);
  });

  it("montando la llamada misma, desde otro archivo", async () => {
    const body = "    if flag:\n        return ready\n    return r";
    const files = across(body, 'app.include_router(make(True), prefix="/pre")');
    expect(await routes(files)).toEqual(["GET /pre/x - ?"]);
  });

  it("montando la llamada misma, en el mismo archivo", async () => {
    const source = `${LIB}    if flag:\n        return ready\n    return r\n\napp = FastAPI()\napp.include_router(make(True), prefix="/pre")\n`;
    expect(await routes({ "a.py": `from fastapi import FastAPI\n${source}` })).toEqual([
      "GET /pre/x - ?",
    ]);
  });

  it.each([
    ["`return None` además", "    if flag:\n        return None\n    return r"],
    ["`return` sin valor además", "    if flag:\n        return\n    return r"],
    ["entre paréntesis", "    return (r)"],
    [
      "una función de dentro que devuelve otra cosa",
      "    def f():\n        return ready\n\n    return r",
    ],
  ])("sigue segura con %s", async (_, body) => {
    expect(await routes(across(body))).toEqual(["GET /pre/x -"]);
  });

  it("dos enrutadores suyos con el mismo prefijo: los dos probables", async () => {
    const body = `    s = APIRouter()

    @s.get("/s")
    def y():
        pass

    if flag:
        return s
    return r`;
    expect((await routes(across(body))).sort()).toEqual(["GET /pre/s - ?", "GET /pre/x - ?"]);
  });

  it("un parámetro que se crea si no llega: probable", async () => {
    const files = across("    return r");
    files["l.py"] = `from fastapi import APIRouter

def make(r=None):
    if r is None:
        r = APIRouter()

    @r.get("/x")
    def x():
        pass

    return r

made = make()
`;
    expect(await routes(files)).toEqual(["GET /pre/x - ?"]);
  });

  it.each([
    ["vaciada", "made = None"],
    ["con otra fábrica", "made = make(False)"],
  ])("la constante %s: probable y con el prefijo", async (_, line) => {
    const files = across("    return r");
    files["l.py"] += `${line}\n`;
    expect(await routes(files)).toEqual(["GET /pre/x - ?"]);
  });

  it("la constante creada en las dos ramas de un `if`", async () => {
    const files = across("    return r");
    files["l.py"] = `${LIB}    return r\n\nif FLAG:\n    made = make()\nelse:\n    made = make()\n`;
    expect(await routes(files)).toEqual(["GET /pre/x - ?"]);
  });

  it("la de una función importada, vaciada", async () => {
    const files = {
      "c.py": `${LIB}    return r\n`,
      "l.py": "from c import make\n\nmade = make()\nmade = None\n",
      "app.py": `${app("from l import made")}app.include_router(made, prefix="/pre")\n`,
    };
    expect(await routes(files)).toEqual(["GET /pre/x - ?"]);
  });

  it.each([
    ["según una condición", "if FLAG:\n    api = first\nelse:\n    api = second"],
    ["una tras otra", "api = first\napi = second"],
  ])("un otro nombre con dos valores, %s: nada seguro", async (_, body) => {
    const files = {
      "l.py": `from fastapi import APIRouter
first = APIRouter()
second = APIRouter()

@first.get("/a")
def a():
    pass

@second.get("/b")
def b():
    pass

${body}
`,
      "app.py": `${app("from l import api")}app.include_router(api, prefix="/pre")\n`,
    };
    const found = await routes(files);
    // Se monta uno de los dos, como probable.
    const mounted = found.filter((line) => line.includes("/pre/"));
    expect(mounted).toHaveLength(1);
    expect(mounted[0]).toMatch(/^GET \/pre\/[ab] l\.py#[ab] \?$/);
  });

  it("con 1.000 constantes de una llamada delante, el prefijo está", async () => {
    const files = across("    return r");
    const many = Array.from({ length: 1_200 }, (_, i) => `n${i} = len("a")`).join("\n");
    files["l.py"] = `${LIB}    return r\n\n${many}\nmade = make()\n`;
    expect(await routes(files)).toEqual(["GET /pre/x -"]);
  }, 60_000);

  it("y repitiendo el mismo nombre", async () => {
    const many = Array.from({ length: 1_200 }, () => '_ = print("a")').join("\n");
    const files = {
      "c.py": `${LIB}    return r\n`,
      "l.py": `from c import make\n${many}\nmade = make()\n`,
      "app.py": `${app("from l import made")}app.include_router(made, prefix="/pre")\n`,
    };
    expect(await routes(files)).toEqual(["GET /pre/x -"]);
  }, 60_000);

  it("6.000 copias no tapan la que importa", async () => {
    const many = Array.from({ length: 6_000 }, (_, i) => `a${i} = base`).join("\n");
    const files = {
      "lib.py": `from fastapi import APIRouter\nfrom b import base\n${many}\nrouter = APIRouter()\n\n@router.get("/x")\ndef x():\n    pass\n\napi = router\n`,
      "main.py": `${app("from lib import api")}app.include_router(api, prefix="/pre")\n`,
    };
    expect(await routes(files)).toEqual(["GET /pre/x lib.py#x"]);
  }, 60_000);

  // Dentro de una función no son símbolos: no llenan su tope.
  const copies = (rest: string) => {
    const many = Array.from({ length: 20_001 }, (_, i) => `    a${i} = base`).join("\n");
    return `from fastapi import FastAPI\nfrom b import base\n\ndef f():\n${many}\n${rest}`;
  };
  const limits = async (source: string) =>
    (await extract(source, "a.py")).diagnostics.map(({ params }) => params.limit);

  it("más de 20.000 copias en un archivo con rutas se avisan", async () => {
    const route = `\napp = FastAPI()\n\n@app.get("/x")\ndef x():\n    pass\n`;
    expect(await limits(copies(route))).toEqual(["endpoints"]);
  }, 60_000);

  it("y sin rutas, no", async () => {
    expect(await limits(copies(""))).toEqual([]);
  }, 60_000);
});
