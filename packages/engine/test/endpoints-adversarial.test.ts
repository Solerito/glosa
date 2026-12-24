// R1 a R13 y R25 de la 1.5, con código como el que se escribe de verdad.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { linkProject } from "../src";
import { EXPRESS, endpointLine, FASTIFY, routes } from "./endpoints-helpers";
import { isStorable, link, prepare } from "./linking-helpers";

const F = "function f() {}\n";
const ROUTER = `import { Router } from "express";
const router = Router();
function f() {}
router.get("/x", f);
export default router;`;
const CJS_ROUTER = `const router = require("express").Router();
function f() {}
router.get("/x", f);
`;

describe("R1: rutas que no existen", () => {
  it("un parámetro de una función que crea un router no es ese router", async () => {
    const source = `${EXPRESS}${F}export function createProxy(client) {
  const router = Router();
  router.get("/x", f);
  client.get("/health", { timeout: 1 });
  return router;
}
app.use("/p", createProxy(http));`;
    expect(await routes({ "a.ts": source })).toEqual(["GET /p/x a.ts#f"]);
  });
});

describe("R5: Next dentro de un paquete del monorepo", () => {
  it.each([
    ["apps/app/app/api/users/route.ts", "GET /api/users"],
    ["packages/app/app/x/route.ts", "GET /x"],
  ])("un paquete que se llama `app`: %s", async (path, expected) => {
    const found = await routes({ [path]: "export function GET() {}" });
    expect(found).toEqual([`${expected} ${path}#GET`]);
  });
});

describe("R8 y R10: el prefijo no se pierde ni sale `exact` sin él", () => {
  it("R8: una constante importada de otro archivo es un prefijo", async () => {
    const found = await routes({
      "a.ts": `${EXPRESS}import { version } from "./c";\nimport u from "./u";\napp.use(version, u);`,
      "c.ts": 'export const version = "/v1";',
      "u.ts": ROUTER,
    });
    expect(found).toEqual(["GET /v1/x u.ts#f"]);
  });

  it.each([
    ["de un objeto del mismo archivo", 'const paths = { users: "/users" };'],
    ["de un objeto importado", 'import { paths } from "./c";'],
  ])("R10: con el prefijo %s, no se da por segura la ruta sin él", async (_, head) => {
    const found = await routes({
      "a.ts": `${EXPRESS}${head}\nimport u from "./u";\napp.use(paths.users, u);`,
      "c.ts": 'export const paths = { users: "/users" };',
      "u.ts": ROUTER,
    });
    expect(found).not.toContain("GET /x u.ts#f");
  });

  it.each([
    [
      '`require("./u").router`',
      'app.use("/api", require("./u").router);',
      "module.exports = { router };",
    ],
    [
      '`require("./u").default`',
      'app.use("/api", require("./u").default);',
      "exports.default = router;",
    ],
  ])("R8: %s en el sitio", async (_, body, exported) => {
    const found = await routes({
      "a.js": `const express = require("express");\nconst app = express();\n${body}`,
      "u.js": CJS_ROUTER + exported,
    });
    expect(found).toEqual(["GET /api/x u.js#f"]);
  });

  it("R8: una función que crea el enrutador, por `import * as`", async () => {
    const found = await routes({
      "a.ts": `${EXPRESS}import * as r from "./r";\napp.use("/api", r.make());`,
      "r.ts":
        'import { Router } from "express";\nfunction f() {}\nexport function make() { const r = Router(); r.get("/x", f); return r; }',
    });
    expect(found).toEqual(["GET /api/x r.ts#f"]);
  });
});

describe("R25: al pasarse de un tope, se avisa", () => {
  it("R25: 1.001 rutas en una sola lista", async () => {
    const paths = Array.from({ length: 1_001 }, (_, i) => `"/p${i}"`).join(",");
    const result = await link({ "a.ts": `${EXPRESS}${F}app.get([${paths}], f);` });
    expect(result.diagnostics.map(({ params }) => params.limit)).toContain("endpoints");
  });
});

describe("R8: formas habituales entre archivos (pasan)", () => {
  it.each([
    ["ESM, `index` que reexporta", 'export { default as users } from "./u";'],
    ["ESM, `index` que importa y exporta", 'import users from "./u";\nexport { users };'],
  ])("R8: %s", async (_, index) => {
    const found = await routes({
      "a.ts": `${EXPRESS}import { users } from "./routes";\napp.use("/users", users);`,
      "routes/index.ts": index,
      "routes/u.ts": ROUTER,
    });
    expect(found).toEqual(["GET /users/x routes/u.ts#f"]);
  });

  it("R8: CommonJS, `index` con un objeto de routers", async () => {
    const found = await routes({
      "a.js": `const express = require("express");\nconst app = express();\nconst { users } = require("./routes");\napp.use("/users", cors(), express.json(), users);`,
      "routes/index.js": 'const users = require("./u");\nmodule.exports = { users };',
      "routes/u.js": `${CJS_ROUTER}module.exports = router;`,
    });
    expect(found).toEqual(["GET /users/x routes/u.js#f"]);
  });

  it("R8: plugins de Fastify anidados y encadenados, tipados con `FastifyPluginAsync`", async () => {
    const found = await routes({
      "a.ts": `${FASTIFY}import api from "./api";\nawait app.register(api, { prefix: "/a" }).register(api, { prefix: "/b" });`,
      "api.ts":
        'import users from "./u";\nexport default async function api(fastify) { await fastify.register(users, { prefix: "/users" }); }',
      "u.ts": `${F}import type { FastifyPluginAsync } from "fastify";
const users: FastifyPluginAsync = async (fastify) => { fastify.get("/:id", f); };
export default users;`,
    });
    expect(found).toEqual(["GET /a/users/:id u.ts#f", "GET /b/users/:id u.ts#f"]);
  });

  it("R12: ni `catch`, ni `for`, ni desestructurado se buscan fuera", async () => {
    const source = `${EXPRESS}import { list } from "./u";
function g() {
  const { list } = x;
  app.get("/z", list);
  try {} catch (list) { app.get("/y", list); }
  for (const list of all) app.get("/w", list);
}`;
    expect(await routes({ "a.ts": source, "u.ts": "export function list() {}" })).toEqual([
      "GET /z -",
      "GET /y -",
      "GET /w -",
    ]);
  });
});

describe("propiedades de lo enlazado", () => {
  it("R13 y R25: barajar los archivos no cambia los endpoints, con montajes en círculo", async () => {
    const file = (name: string, uses: string[]) =>
      `import { Router } from "express";\n${uses.map((u) => `import ${u} from "./${u}";`).join("\n")}
const r = Router();
function f() {}
${uses.map((u) => `r.use("/${u}", ${u});`).join("\n")}
r.get("/${name}", f);
export default r;`;
    const input = await prepare({
      "app.ts": `${EXPRESS}import a from "./a";\nimport b from "./b";\napp.use("/1", a);\napp.use("/2", b);`,
      "a.ts": file("a", ["b", "c"]),
      "b.ts": file("b", ["c"]),
      "c.ts": file("c", ["a"]),
    });
    const expected = linkProject(input).endpoints.map(endpointLine);
    await fc.assert(
      fc.property(
        fc.shuffledSubarray(input.extractions, { minLength: 4 }),
        fc.shuffledSubarray([...input.files], { minLength: 4 }),
        (extractions, files) => {
          const result = linkProject({ ...input, extractions, files });
          expect(result.endpoints.map(endpointLine)).toEqual(expected);
        },
      ),
    );
  });

  it("R6: cualquier ruta, con prefijo, queda normalizada y se puede guardar", async () => {
    const piece = fc.constantFrom("/", "a", ":id", "🙂", "é", "(", ")", "*", "?", ".", "-");
    const written = fc
      .array(piece, { maxLength: 40 })
      .map((pieces) => pieces.join("").repeat(pieces.length > 30 ? 40 : 1));
    await fc.assert(
      fc.asyncProperty(written, written, async (prefix, path) => {
        const input = await prepare({
          "a.ts": `${EXPRESS}${F}const r = Router();\nr.get("/${path}", f);\napp.use("/${prefix}", r);`,
        });
        const result = linkProject(input);
        for (const endpoint of result.endpoints) {
          expect(endpoint.path).toMatch(/^\/(?!\/)/);
          expect(endpoint.path).not.toContain("//");
          expect(endpoint.path.length).toBeLessThanOrEqual(1_000);
          expect(endpoint.path.isWellFormed()).toBe(true);
        }
        expect(isStorable(input, result)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
