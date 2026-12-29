// Las rutas nuevas (R12 de la 3.10).
import { describe, expect, it } from "vitest";
import { EXPRESS, FASTIFY, routes } from "./endpoints-helpers";
import { link } from "./linking-helpers";

const F = "function f() {}\n";
const FP = 'import fp from "fastify-plugin";\n';
const PLUGIN = 'async (app) => { app.get("/x", f); }';

describe("plugins de `fastify-plugin`", () => {
  const same = (body: string) => routes({ "a.ts": `${FASTIFY}${FP}${F}${body}` });

  it.each([
    ["en el sitio", `app.register(fp(${PLUGIN}));`],
    ["guardado en una constante", `const p = fp(${PLUGIN});\napp.register(p);`],
    ["con una función de antes", `async function q(s) { s.get("/x", f); }\napp.register(fp(q));`],
    [
      "guardando una función de antes",
      `async function q(s) { s.get("/x", f); }\nconst p = fp(q, { name: "q" });\napp.register(p);`,
    ],
    ["con `function`", 'app.register(fp(function (s, o, done) { s.get("/x", f); done(); }));'],
  ])("%s", async (_, body) => {
    expect(await same(body)).toEqual(["GET /x a.ts#f"]);
  });

  it("no le afecta el `prefix` de su `register`", async () => {
    const body = `const p = fp(${PLUGIN});\napp.register(p, { prefix: "/no" });`;
    expect(await same(body)).toEqual(["GET /x a.ts#f"]);
  });

  it("sí el de quien lo registra", async () => {
    const body = `const p = fp(${PLUGIN});
async function outer(s) { s.register(p, { prefix: "/no" }); }
app.register(outer, { prefix: "/v1" });`;
    expect(await same(body)).toEqual(["GET /v1/x a.ts#f"]);
  });

  it("con `encapsulate: true`, el `prefix` vale", async () => {
    const body = `const p = fp(${PLUGIN}, { encapsulate: true });
app.register(p, { prefix: "/v1" });`;
    expect(await same(body)).toEqual(["GET /v1/x a.ts#f"]);
  });

  it("con opciones que no se ven, probable", async () => {
    const body = `const p = fp(${PLUGIN}, options);\napp.register(p, { prefix: "/v1" });`;
    expect((await same(body)).every((line) => line.endsWith("?"))).toBe(true);
  });

  it("la función sin envolver sigue llevando su prefijo", async () => {
    const body = `async function q(s) { s.get("/x", f); }
const p = fp(q);
app.register(p);
app.register(q, { prefix: "/v1" });`;
    expect(await same(body)).toEqual(["GET /x a.ts#f", "GET /v1/x a.ts#f"]);
  });

  it.each([
    ["con el import renombrado", 'import plugin from "fastify-plugin";', "plugin"],
    ["con `require`", 'const wrap = require("fastify-plugin");', "wrap"],
    ["por su nombre", 'import { fastifyPlugin } from "fastify-plugin";', "fastifyPlugin"],
  ])("%s", async (_, head, name) => {
    const source = `${FASTIFY}${head}\n${F}app.register(${name}(${PLUGIN}), { prefix: "/no" });`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f"]);
  });

  it("una función que se llama `fp` y no viene de ahí no cambia nada", async () => {
    const source = `${FASTIFY}import fp from "./mine";\n${F}const p = fp(${PLUGIN});
app.register(p, { prefix: "/v1" });`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });

  const other = (file: string, head: string) => ({
    "p.ts": `${FP}${F}${file}`,
    "main.ts": `${FASTIFY}${head}\napp.register(p, { prefix: "/no" });`,
  });

  it.each([
    ["`export default`", `export default fp(${PLUGIN});`, 'import p from "./p";'],
    [
      "`export default` de una función",
      `async function q(s) { s.get("/x", f); }\nexport default fp(q);`,
      'import p from "./p";',
    ],
    ["`export const`", `export const p = fp(${PLUGIN});`, 'import { p } from "./p";'],
    [
      "con su tipo escrito",
      `import { FastifyInstance } from "fastify";
export default fp(async (app: FastifyInstance) => { app.get("/x", f); });`,
      'import p from "./p";',
    ],
  ])("en otro archivo, %s", async (_, file, head) => {
    const found = await routes(other(file, head));
    expect(found).toEqual(["GET /x p.ts#f"]);
  });

  it("en otro archivo, importado en el sitio", async () => {
    const files = {
      "p.ts": `${FP}${F}export default fp(${PLUGIN});`,
      "main.ts": `${FASTIFY}app.register(import("./p"), { prefix: "/no" });`,
    };
    expect(await routes(files)).toEqual(["GET /x p.ts#f"]);
  });

  it("en otro archivo, con CommonJS", async () => {
    const files = {
      "p.js": `const fp = require("fastify-plugin");\n${F}module.exports = fp(${PLUGIN});`,
      "main.js": `const app = require("fastify")();\napp.register(require("./p"), { prefix: "/no" });`,
    };
    expect(await routes(files)).toEqual(["GET /x p.js#f"]);
  });

  it("dos que se envuelven uno a otro no cuelgan", async () => {
    const body = "const a = fp(b);\nconst b = fp(a);\napp.register(a);";
    expect(await same(body)).toEqual([]);
  });
});

describe("`NewVersionedApi`", () => {
  const HOST = "var builder = WebApplication.CreateBuilder(args);\nvar app = builder.Build();\n";
  const run = async (files: Record<string, string>) =>
    (await link(files)).endpoints.map(
      ({ method, path, confidence }) => `${method} ${path} ${confidence}`,
    );
  const found = (body: string) => run({ "a.cs": `${HOST}${body}` });

  it("sus grupos", async () => {
    const body = `var api = app.NewVersionedApi("Catalog");
var v1 = api.MapGroup("api/catalog").HasApiVersion(1, 0);
v1.MapGet("/items", () => 1);
app.NewVersionedApi().MapGroup("api/orders").HasApiVersion(2.0).MapPost("/", () => 1);`;
    expect(await found(body)).toEqual(["GET /api/catalog/items exact", "POST /api/orders exact"]);
  });

  it("la versión escrita en la ruta se deja como está; la que no, no se inventa", async () => {
    const body = `app.NewVersionedApi("x").MapGroup("api/v{version:apiVersion}/x")
  .HasApiVersion(1, 0).MapGet("/", () => 1);`;
    expect(await found(body)).toEqual(["GET /api/v:version/x exact"]);
  });

  it("que se pasa a un método de extensión", async () => {
    const files = {
      "a.cs": `${HOST}app.NewVersionedApi("Catalog").MapCatalog();`,
      "b.cs": `public static class Api {
  public static void MapCatalog(this IVersionedEndpointRouteBuilder api) {
    api.MapGroup("api/catalog").HasApiVersion(1, 0).MapGet("/items", () => 1);
  }
}`,
    };
    expect(await run(files)).toEqual(["GET /api/catalog/items exact"]);
  });

  it("sobre algo que no es la aplicación no salen rutas", async () => {
    expect(await found('other.NewVersionedApi().MapGet("/x", () => 1);')).toEqual([]);
  });
});

describe("NestJS: rutas heredadas", () => {
  const NEST = 'import { Controller, Get, Post, Sse } from "@nestjs/common";\n';
  const BASE = `${NEST}export abstract class Base {
  @Get("all") all() {}
  @Post() add() {}
}`;
  const child = (body: string, head = 'import { Base } from "./base";\n') =>
    `${NEST}${head}@Controller("cats") export class Cats extends Base { ${body} }`;

  it("con el prefijo de la hija", async () => {
    expect(await routes({ "base.ts": BASE, "cats.ts": child("") })).toEqual([
      "GET /cats/all base.ts#Base.all",
      "POST /cats base.ts#Base.add",
    ]);
  });

  it("junto a las suyas, y dos hijas", async () => {
    const files = {
      "base.ts": BASE,
      "cats.ts": child('@Get("own") own() {}'),
      "dogs.ts": `${NEST}import { Base } from "./base";\n@Controller("dogs") export class Dogs extends Base {}`,
    };
    expect((await routes(files)).sort()).toEqual([
      "GET /cats/all base.ts#Base.all",
      "GET /cats/own cats.ts#Cats.own",
      "GET /dogs/all base.ts#Base.all",
      "POST /cats base.ts#Base.add",
      "POST /dogs base.ts#Base.add",
    ]);
  });

  it("una base sin hija que la use no da rutas", async () => {
    expect(await routes({ "base.ts": BASE })).toEqual([]);
  });

  it.each([
    ["con otro decorador", '@Get("mine") all() {}', ["GET /cats/mine cats.ts#Cats.all"]],
    ["sin decorador", "all() {}", []],
  ])("si la hija redefine el método, %s, vale lo de la hija", async (_, body, own) => {
    expect(await routes({ "base.ts": BASE, "cats.ts": child(body) })).toEqual([
      ...own,
      "POST /cats base.ts#Base.add",
    ]);
  });

  it("varios niveles, con el método más cercano", async () => {
    const files = {
      "base.ts": BASE,
      "mid.ts": `${NEST}import { Base } from "./base";\nexport class Mid extends Base { @Get("mid") all() {} }`,
      "cats.ts": child("", 'import { Mid as Base } from "./mid";\n'),
    };
    expect(await routes(files)).toEqual([
      "GET /cats/mid mid.ts#Mid.all",
      "POST /cats base.ts#Base.add",
    ]);
  });

  it("con el prefijo global", async () => {
    const files = {
      "base.ts": BASE,
      "cats.ts": child(""),
      "main.ts": `import { NestFactory } from "@nestjs/core";
async function start() { const app = await NestFactory.create(M); app.setGlobalPrefix("api"); }`,
    };
    expect(await routes(files)).toEqual([
      "GET /api/cats/all base.ts#Base.all",
      "POST /api/cats base.ts#Base.add",
    ]);
  });

  it("dos clases que se heredan una a otra no cuelgan", async () => {
    const source = `${NEST}@Controller("a") export class A extends B { @Get() a() {} }
export class B extends A { @Get("b") b() {} }`;
    expect((await routes({ "a.ts": source })).sort()).toEqual([
      "GET /a a.ts#A.a",
      "GET /a/b a.ts#B.b",
    ]);
  });

  it("`@Sse` es un `GET`", async () => {
    const source = `${NEST}@Controller("c") export class C {
  @Sse("events") events() {}
  @Sse() all() {}
}`;
    expect(await routes({ "a.ts": source })).toEqual([
      "GET /c/events a.ts#C.events",
      "GET /c a.ts#C.all",
    ]);
  });

  it("`@Sse` con otro método en sus opciones", async () => {
    const source = `${NEST}import { RequestMethod } from "@nestjs/common";
@Controller("c") export class C {
  @Sse("a", { method: RequestMethod.POST }) a() {}
  @Sse("b", { maxPendingDataLength: 1 }) b() {}
  @Sse("d", OPTIONS) d() {}
  @Sse("e", { method: pick() }) e() {}
}`;
    expect(await routes({ "a.ts": source })).toEqual([
      "POST /c/a a.ts#C.a",
      "GET /c/b a.ts#C.b",
      "ANY /c/d a.ts#C.d ?",
      "ANY /c/e a.ts#C.e ?",
    ]);
  });

  it("heredado, con su método", async () => {
    const files = {
      "base.ts": `${NEST}export class Base {
  @Sse("a", { method: RequestMethod.POST }) a() {}
  @Sse("d", OPTIONS) d() {}
}`,
      "c.ts": `${NEST}import { Base } from "./base";
@Controller("c") export class C extends Base {}`,
    };
    expect(await routes(files)).toEqual(["POST /c/a base.ts#Base.a", "ANY /c/d base.ts#Base.d ?"]);
  });

  it("un `@Sse` de otro sitio no es una ruta", async () => {
    const source = `${NEST}import { Sse } from "./x";
@Controller("c") export class C { @Sse("events") events() {} }`;
    expect(await routes({ "a.ts": source.replace(", Sse }", " }") })).toEqual([]);
  });
});

describe("una `app` sin tipo que se pasa a una función", () => {
  const SETUP = 'function setup(app) { app.get("/x", f); }\n';

  it("probable", async () => {
    const source = `${EXPRESS}${F}${SETUP}setup(app);`;
    expect(await routes({ "a.js": source })).toEqual(["GET /x a.js#f ?"]);
  });

  it("en otro archivo, con `import` y con `require`", async () => {
    const setup = `${F}export ${SETUP}`;
    const main = `${EXPRESS}import { setup } from "./setup";\nsetup(app);`;
    expect(await routes({ "setup.ts": setup, "main.ts": main })).toEqual(["GET /x setup.ts#f ?"]);

    const files = {
      "routes.js": `${F}module.exports = (app) => { app.get("/x", f); };`,
      "main.js": 'const app = require("express")();\nrequire("./routes")(app);',
    };
    expect(await routes(files)).toEqual(["GET /x routes.js#f ?"]);
  });

  it("con el prefijo de lo que se le pasa", async () => {
    const source = `${EXPRESS}${F}${SETUP}const r = Router();\napp.use("/api", r);\nsetup(r);`;
    expect(await routes({ "a.js": source })).toEqual(["GET /api/x a.js#f ?"]);
  });

  it("de Fastify", async () => {
    const source = `${FASTIFY}${F}${SETUP}setup(app);`;
    expect(await routes({ "a.js": source })).toEqual(["GET /x a.js#f ?"]);
  });

  it("si no se le pasa un enrutador, no hay rutas", async () => {
    const source = `${EXPRESS}${F}${SETUP}setup(config);`;
    expect(await routes({ "a.js": source })).toEqual([]);
  });

  it("con su tipo escrito sigue como estaba", async () => {
    const source = `${EXPRESS}${F}import type { Express } from "express";
function setup(app: Express) { app.get("/x", f); }
setup(app);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f"]);
  });

  it("miles de llamadas no avisan de demasiadas rutas", async () => {
    const calls = Array.from({ length: 3_000 }, (_, i) => `g${i}(app);`).join("\n");
    const { diagnostics } = await link({ "a.js": `${EXPRESS}${calls}` });
    expect(diagnostics.filter(({ params }) => params.limit === "endpoints")).toEqual([]);
  });
});

describe("Flask: la función que registra sobre lo que recibe, sin importar Flask", () => {
  const MAIN = "from flask import Flask\nfrom views import register\napp = Flask(__name__)\n";
  const run = async (views: string, call = "register(app)") => {
    const result = await link({ "views.py": views, "main.py": `${MAIN}${call}\n` });
    return {
      found: result.endpoints.length,
      isSaid: result.diagnostics.some(({ params }) => params.limit === "unread-routes"),
    };
  };
  const BODY = "    @app.route('/y')\n    def y():\n        return 1\n";

  it.each([
    ["con nombre", `def register(app):\n${BODY}`, "register(app=app)"],
    ["de segundo argumento", `def register(cfg, app):\n${BODY}`, "register(1, app)"],
    [
      "con `add_url_rule`",
      "def register(app):\n    app.add_url_rule('/y', view_func=y)\n",
      "register(app)",
    ],
    ["sin que nadie la llame", `def register(app):\n${BODY}`, ""],
  ])("%s, sale o se avisa", async (_, views, call) => {
    const { found, isSaid } = await run(views, call);
    expect(found > 0 || isSaid).toBe(true);
  });

  it.each([
    [
      "llama a otra cosa del parámetro",
      "def register(app):\n    app.run()\n    app.get('clave')\n",
    ],
    ["pide a un diccionario", "def read(cfg):\n    return cfg.get('/a')\n"],
    [
      "decora con algo que no es una ruta",
      "def register(app):\n    @app.task('x')\n    def t():\n        pass\n",
    ],
    ["no recibe nada", "def helper():\n    return 1\n"],
  ])("un archivo que %s no avisa", async (_, views) => {
    expect(await run(views)).toEqual({ found: 0, isSaid: false });
  });
});

describe("Flask: la vista dada con otro nombre", () => {
  const APP = "from flask import Flask\napp = Flask(__name__)\n";
  const INDEX = "def index():\n    return 1\n";

  it.each([
    ["con `view_func`", `home = index\napp.add_url_rule("/", view_func=home)`],
    ["en su posición", `home = index\napp.add_url_rule("/", "home", home)`],
    ["con dos saltos", `a = index\nhome = a\napp.add_url_rule("/", view_func=home)`],
  ])("la función del archivo sigue segura %s", async (_, body) => {
    expect(await routes({ "a.py": `${APP}${INDEX}${body}\n` })).toEqual(["GET / -"]);
  });

  it.each([
    ["puede ser otra", `home = index\nif X:\n    home = other\n`],
    ["viene de otro archivo", `from x import vista\nhome = vista\n`],
    ["da vueltas", `home = other\nother = home\n`],
  ])("si el nombre %s, no", async (_, body) => {
    const source = `${APP}${INDEX}${body}app.add_url_rule("/", view_func=home)\n`;
    expect((await routes({ "a.py": source }))[0]).toMatch(/\?$/);
  });
});

describe("NestJS: un método `static` de la hija", () => {
  const NEST = 'import { Controller, Get } from "@nestjs/common";\n';
  const BASE = 'export class Base { @Get("b") b() {} }\n';

  it("tampoco tapa la heredada a través de otra clase", async () => {
    const source = `${NEST}${BASE}export class Mid extends Base { static b() {} }
@Controller("c") export class C extends Mid {}`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /c/b a.ts#Base.b"]);
  });

  it.each(["b() {}", "b = 1;"])("uno de instancia, `%s`, sí", async (member) => {
    const source = `${NEST}${BASE}@Controller("c") export class C extends Base { ${member} }`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});

describe("NestJS: un método `static` no atiende ninguna ruta", () => {
  const NEST = 'import { Controller, Get } from "@nestjs/common";\n';

  it("ni el de la propia clase", async () => {
    const source = `${NEST}@Controller("c") export class C { @Get("s") static s() {} @Get("i") i() {} }`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /c/i a.ts#C.i"]);
  });

  it("ni el heredado", async () => {
    const source = `${NEST}export class Base { @Get("s") static s() {} @Get("i") i() {} }
@Controller("c") export class C extends Base {}`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /c/i a.ts#Base.i"]);
  });

  it("ni con `public` delante", async () => {
    const source = `${NEST}@Controller("c") export class C { @Get("s") public static async s() {} }`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});
