// R1 a R13 de la 1.5: Express y Fastify.
import { describe, expect, it } from "vitest";
import { extract } from "./adapter-helpers";
import { EXPRESS, FASTIFY, routes } from "./endpoints-helpers";
import { link } from "./linking-helpers";

const F = "function f() {}\n";

describe("R1: qué es un enrutador", () => {
  it.each([
    ["express()", 'import express from "express"; const a = express();'],
    ["express.Router()", 'import express from "express"; const a = express.Router();'],
    ["Router()", 'import { Router } from "express"; const a = Router();'],
    ["* as express", 'import * as express from "express"; const a = express();'],
    ["require", 'const express = require("express"); const a = express();'],
    ["require desestructurado", 'const { Router } = require("express"); const a = Router();'],
    ["require en el sitio", 'const a = require("express")();'],
    ["fastify()", 'import fastify from "fastify"; const a = fastify();'],
    ["Fastify()", 'import Fastify from "fastify"; const a = Fastify({ logger: true });'],
    ["require de fastify", 'const a = require("fastify")({ logger: true });'],
  ])("%s", async (_, head) => {
    const found = await routes({ "a.ts": `${head}\n${F}a.get("/x", f);` });
    expect(found.map((line) => line.replace(" ?", ""))).toEqual(["GET /x a.ts#f"]);
  });

  it.each([
    ["Express", "Express", "express", "GET /x a.ts#f"],
    ["Application", "Application", "express", "GET /x a.ts#f"],
    ["Router", "Router", "express", "GET /x a.ts#f ?"],
    ["FastifyInstance", "FastifyInstance", "fastify", "GET /x a.ts#f ?"],
  ])("un parámetro de tipo %s", async (_, type, from, expected) => {
    const source = `import type { ${type} } from "${from}";\n${F}export function setup(a: ${type}) { a.get("/x", f); }`;
    expect(await routes({ "a.ts": source })).toEqual([expected]);
  });

  it("lo importado de otro archivo del proyecto", async () => {
    expect(
      await routes({
        "app.ts": 'import express from "express"; export const app = express();',
        "a.ts": `import { app } from "./app";\n${F}app.get("/x", f);`,
      }),
    ).toEqual(["GET /x a.ts#f"]);
  });

  it("los falsos amigos no son rutas", async () => {
    const source = `import axios from "axios";
import request from "supertest";
import { api } from "./client";
import express from "express";
const app = express();
const cache = new Map();
function f() {}
axios.get("/x", {});
cache.get("/x", f);
request(app).get("/x");
api.get("/x", {});
emitter.get("/x", f);
`;
    expect(await routes({ "a.ts": source, "client.ts": "export const api = create();" })).toEqual(
      [],
    );
  });

  it("un `Router` propio, no importado de Express, no es nada", async () => {
    const source = `${F}function Router() { return null; }\nconst a = Router();\na.get("/x", f);`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});

describe("R2: Express", () => {
  it("todos los métodos, y `all` es ANY", async () => {
    const methods = ["get", "post", "put", "patch", "delete", "head", "options", "all"];
    const source = EXPRESS + F + methods.map((m) => `app.${m}("/x", f);`).join("\n");
    expect(await routes({ "a.ts": source })).toEqual(
      ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "ANY"].map(
        (method) => `${method} /x a.ts#f`,
      ),
    );
  });

  it("`.route()` encadenado", async () => {
    const source = `${EXPRESS}${F}function g() {}\napp.route("/x").get(f).post(g);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f", "POST /x a.ts#g"]);
  });

  it("una lista de rutas da un endpoint por cada una", async () => {
    const source = `${EXPRESS}${F}app.get(["/x", "/y"], f);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f", "GET /y a.ts#f"]);
  });

  it('`app.get("env")` no es una ruta', async () => {
    expect(await routes({ "a.ts": `${EXPRESS}app.get("env");` })).toEqual([]);
  });
});

describe("R3: Fastify", () => {
  it("los métodos y `.route()` con uno o varios", async () => {
    const source = `${FASTIFY}${F}app.get("/a", { schema: {} }, f);
app.post("/b", { handler: f });
app.route({ method: "PUT", url: "/c", handler: f });
app.route({ method: ["GET", "DELETE"], url: "/d", handler: f });`;
    expect(await routes({ "a.ts": source })).toEqual([
      "GET /a a.ts#f",
      "POST /b a.ts#f",
      "PUT /c a.ts#f",
      "GET /d a.ts#f",
      "DELETE /d a.ts#f",
    ]);
  });
});

describe("R6: la ruta", () => {
  it("empieza por `/`, sin barras repetidas ni final, con `:id`", async () => {
    const source = `${EXPRESS}${F}app.get("//a//b/", f);\napp.get("/u/:id(\\\\d+)/x", f);\napp.get("/", f);`;
    const result = await link({ "a.ts": source });
    expect(result.endpoints.map(({ path, rawPath }) => [path, rawPath])).toEqual([
      ["/a/b", "//a//b/"],
      ["/u/:id/x", "/u/:id(\\\\d+)/x"],
      ["/", "/"],
    ]);
  });
});

describe("R7: lo que no es un texto", () => {
  it("una constante del mismo archivo se sustituye", async () => {
    const source = `${EXPRESS}${F}const BASE = "/v1";\nconst USERS = \`\${BASE}/users\`;\napp.get(USERS, f);\napp.get(BASE + "/b", f);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /v1/users a.ts#f", "GET /v1/b a.ts#f"]);
  });

  it("lo que no se sabe sale entre llaves y es `inferred`", async () => {
    const source = `${EXPRESS}${F}import { BASE } from "./c";\napp.get(\`\${BASE}/users\`, f);\napp.get(paths.one, f);`;
    expect(await routes({ "a.ts": source })).toEqual([
      "GET /{BASE}/users a.ts#f ?",
      "GET /{paths.one} a.ts#f ?",
    ]);
  });

  it("el texto se corta a 60 caracteres", async () => {
    const name = "x".repeat(100);
    const result = await link({ "a.ts": `${EXPRESS}${F}app.get(${name}, f);` });
    expect(result.endpoints[0]?.path).toBe(`/{${"x".repeat(60)}}`);
  });

  it("una expresión regular sale tal cual", async () => {
    expect(await routes({ "a.ts": `${EXPRESS}${F}app.get(/.*fly$/, f);` })).toEqual([
      "GET /.*fly$/ a.ts#f ?",
    ]);
  });
});

describe("R8: montajes", () => {
  const users =
    'import { Router } from "express";\nconst router = Router();\nfunction f() {}\nrouter.get("/x", f);\nexport default router;';
  const app = (body: string) => `${EXPRESS}import users from "./users";\n${body}`;

  it.each([
    ["en otro archivo", 'app.use("/api", users);', ["GET /api/x users.ts#f"]],
    ["con un middleware delante", 'app.use("/api", auth, users);', ["GET /api/x users.ts#f"]],
    ["sin prefijo", "app.use(users);", ["GET /x users.ts#f"]],
    [
      "en dos sitios",
      'app.use("/a", users);\napp.use("/b", users);',
      ["GET /a/x users.ts#f", "GET /b/x users.ts#f"],
    ],
    [
      "con una lista de prefijos",
      'app.use(["/a", "/b"], users);',
      ["GET /a/x users.ts#f", "GET /b/x users.ts#f"],
    ],
    [
      "en varios niveles",
      'const v1 = Router();\nv1.use("/users", users);\napp.use("/v1", v1);',
      ["GET /v1/users/x users.ts#f"],
    ],
  ])("%s", async (_, body, expected) => {
    expect(await routes({ "app.ts": app(body), "users.ts": users })).toEqual(expected);
  });

  it("`require` en el sitio", async () => {
    expect(
      await routes({
        "app.js":
          'const express = require("express");\nconst app = express();\napp.use("/api", require("./users"));',
        "users.js":
          'const router = require("express").Router();\nfunction f() {}\nrouter.get("/x", f);\nmodule.exports = router;',
      }),
    ).toEqual(["GET /api/x users.js#f"]);
  });

  it("una función que crea y devuelve el enrutador", async () => {
    expect(
      await routes({
        "app.ts": `${EXPRESS}import { createRouter } from "./users";\napp.use("/api", createRouter());`,
        "users.ts":
          'import { Router } from "express";\nfunction f() {}\nexport function createRouter() { const router = Router(); router.get("/x", f); return router; }',
      }),
    ).toEqual(["GET /api/x users.ts#f"]);
  });

  it("guardado antes en una variable", async () => {
    expect(
      await routes({
        "app.ts": `${EXPRESS}import { createRouter } from "./users";\nconst users = createRouter();\napp.use("/api", users);`,
        "users.ts":
          'import { Router } from "express";\nfunction f() {}\nexport const createRouter = () => { const router = Router(); router.get("/x", f); return router; };',
      }),
    ).toEqual(["GET /api/x users.ts#f"]);
  });

  it.each([
    ["importado", 'import routes from "./users";\napp.register(routes, { prefix: "/api" });'],
    ["con `import()`", 'app.register(import("./users"), { prefix: "/api" });'],
    ["con `require` en el sitio", 'app.register(require("./users"), { prefix: "/api" });'],
  ])("`register` de un plugin %s", async (_, body) => {
    expect(
      await routes({
        "app.ts": `${FASTIFY}${body}`,
        "users.ts":
          'function f() {}\nexport default async function users(api) { api.get("/x", f); }',
      }),
    ).toEqual(["GET /api/x users.ts#f"]);
  });

  it("`register` de una función escrita en el sitio, y un plugin dentro de otro", async () => {
    const source = `${FASTIFY}${F}app.register(async (v1) => {
  v1.register(async function (users) { users.get("/x", f); }, { prefix: "/users" });
}, { prefix: "/v1" });`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /v1/users/x a.ts#f"]);
  });

  it("el primer parámetro de una función sin registrar no es un enrutador", async () => {
    const source = `${F}export function load(client) { client.get("/x", f); }`;
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});

describe("R10: seguridad", () => {
  it("un `Router` que nadie monta es `inferred`", async () => {
    const source = `${EXPRESS}${F}const r = Router();\nr.get("/x", f);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f ?"]);
  });

  it("una aplicación dentro de una función, sin montar, es `exact`", async () => {
    const source = `import express from "express";\n${F}export function main() { const app = express(); app.get("/x", f); }`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f"]);
  });

  it("`router.use(router)` termina", async () => {
    const source = `${EXPRESS}${F}const r = Router();\nr.use("/a", r);\nr.get("/x", f);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f ?"]);
  });

  it("con el montaje acabado en `/`", async () => {
    const source = `${EXPRESS}${F}const r = Router();\nr.get("/", f);\napp.use("/api/", r);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /api a.ts#f"]);
  });
});

describe("R11: quién lo atiende", () => {
  const head = `${EXPRESS}function list() {}\nconst options = { a: 1 };\nclass C { static m() {} }\n`;

  it.each([
    ["el último argumento", "app.get('/x', auth, list)", "a.ts#list"],
    ["con `bind`", "app.get('/x', list.bind(null))", "a.ts#list"],
    ["con un envoltorio de un argumento", "app.get('/x', asyncHandler(list))", "a.ts#list"],
    ["un método `static`", "app.get('/x', C.m)", "a.ts#C.m"],
    ["una función en el sitio", "app.get('/x', () => list())", "-"],
    ["algo que no se puede llamar", "app.get('/x', options)", "-"],
    ["un envoltorio de dos argumentos", "app.get('/x', wrap(list, 2))", "-"],
  ])("%s", async (_, call, handler) => {
    expect(await routes({ "a.ts": head + call })).toEqual([`GET /x ${handler}`]);
  });

  it("de otro archivo", async () => {
    expect(
      await routes({
        "a.ts": `${EXPRESS}import * as users from "./b";\napp.get("/x", users.list);`,
        "b.ts": "export function list() {}",
      }),
    ).toEqual(["GET /x b.ts#list"]);
  });
});

describe("R12: un nombre local nunca se busca fuera", () => {
  const b =
    'import { Router } from "express";\nexport const router = Router();\nexport function list() {}\nrouter.get("/b", list);';

  it("ni enrutador", async () => {
    const source = `import { router } from "./b";\nimport { list } from "./b";\nfunction g(x, y) { const router = new Map(); router.get("/x", list); }`;
    expect(await routes({ "a.ts": source, "b.ts": b })).toEqual(["GET /b b.ts#list ?"]);
  });

  it("ni hijo", async () => {
    const source = `${EXPRESS}import { router } from "./b";\nfunction g() { const router = other(); app.use("/api", router); }`;
    expect(await routes({ "a.ts": source, "b.ts": b })).toEqual(["GET /b b.ts#list ?"]);
  });

  it("ni quien atiende", async () => {
    const source = `${EXPRESS}import { list } from "./b";\nfunction g() { const list = other(); app.get("/x", list); }`;
    expect(await routes({ "a.ts": source, "b.ts": b })).toEqual(["GET /x -", "GET /b b.ts#list ?"]);
  });
});

describe("R13: posición y orden", () => {
  it("`at` va del nombre del método al final de sus argumentos", async () => {
    const source = `${EXPRESS}${F}app\n  .route("/x")\n  .get(f)\n  .post(f);`;
    const result = await link({ "a.ts": source });
    expect(
      result.endpoints.map(({ at }) => source.slice(at.span.startOffset, at.span.endOffset)),
    ).toEqual(["get(f)", "post(f)"]);
  });

  it("sin repetidos", async () => {
    const source = `${EXPRESS}${F}app.get(["/x", "/x/"], f);`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /x a.ts#f"]);
  });
});

describe("casos límite", () => {
  it("una clase con su enrutador", async () => {
    const source = `import express, { Router } from "express";
export class Users {
  router = Router();
  private app = express();
  constructor() { this.router.get("/a", this.list); this.app.get("/b", this.list); }
  list() {}
}`;
    expect(await routes({ "a.ts": source })).toEqual([
      "GET /a a.ts#Users.list ?",
      "GET /b a.ts#Users.list",
    ]);
  });

  it("el adaptador declara sus enrutadores", async () => {
    const source = `${EXPRESS}export default function users(fastify) {}\nconst r = Router();`;
    expect((await extract(source)).routers).toEqual([
      { name: "app", framework: "express", isRoot: true },
      { name: "r", framework: "express", isRoot: false },
    ]);
  });
});

describe("R7: formas de montar entre archivos", () => {
  const users = `${EXPRESS}export const users = Router();
users.get("/:id", show);
function show() {}
`;

  it("un router sacado de un `import * as`", async () => {
    const app = `${EXPRESS}import * as all from "./users";
app.use("/users", all.users);
`;
    expect(await routes({ "app.ts": app, "users.ts": users })).toEqual([
      "GET /users/:id users.ts#show",
    ]);
  });

  it("un plugin de Fastify en CommonJS", async () => {
    const server = `const app = require("fastify")();
app.register(require("./orders"), { prefix: "/orders" });
`;
    const orders = `module.exports = async function (fastify) {
  fastify.get("/", list);
};
function list() {}
`;
    expect(await routes({ "server.js": server, "orders.js": orders })).toEqual([
      "GET /orders orders.js#list",
    ]);
  });

  it("un router en `module.exports = { router }`", async () => {
    const app = `const express = require("express");
const { router } = require("./users");
const app = express();
app.use("/users", router);
`;
    const file = `const express = require("express");
const router = express.Router();
router.get("/", list);
function list() {}
module.exports = { router };
`;
    expect(await routes({ "app.js": app, "users.js": file })).toEqual(["GET /users users.js#list"]);
  });
});

describe("R1: el primer parámetro de lo que se registra", () => {
  it.each([
    ["con nombre", "export default async function orders(api) {\n  api.get('/', list);\n}"],
    [
      "en una constante",
      "const orders = async (api) => {\n  api.get('/', list);\n};\nexport default orders;",
    ],
  ])("sin tipo y en otro archivo, %s", async (_, plugin) => {
    const server = `${FASTIFY}import orders from "./orders";
app.register(orders, { prefix: "/orders" });
`;
    const file = `${plugin}\nfunction list() {}\n`;
    expect(await routes({ "server.js": server, "orders.js": file })).toEqual([
      "GET /orders orders.js#list",
    ]);
  });
});
