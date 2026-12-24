// R4, R5 y R9 de la 1.5: NestJS y las rutas de Next.
import { describe, expect, it } from "vitest";
import { routes } from "./endpoints-helpers";
import { link } from "./linking-helpers";

const NEST =
  'import { All, Controller, Delete, Get, Head, Options, Patch, Post, Put } from "@nestjs/common";\n';
const MAIN =
  'import { NestFactory } from "@nestjs/core";\nasync function main() { const app = await NestFactory.create(M); ';

describe("R4: NestJS", () => {
  it.each([
    ["sin nada", "@Controller()", "/a"],
    ["con texto", '@Controller("users")', "/users/a"],
    ["con lista", '@Controller(["users"])', "/users/a"],
    ["con `{ path }`", '@Controller({ path: "users", host: "x" })', "/users/a"],
  ])("`@Controller` %s", async (_, decorator, path) => {
    const source = `${NEST}${decorator}\nexport class C {\n  @Get("a")\n  list() {}\n}`;
    expect(await routes({ "a.ts": source })).toEqual([`GET ${path} a.ts#C.list`]);
  });

  it("todos los métodos", async () => {
    const names = ["Get", "Post", "Put", "Patch", "Delete", "Head", "Options", "All"];
    const body = names.map((name, i) => `  @${name}() m${i}() {}`).join("\n");
    const found = await routes({ "a.ts": `${NEST}@Controller("x")\nclass C {\n${body}\n}` });
    expect(found.map((line) => line.split(" ")[0])).toEqual([
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "HEAD",
      "OPTIONS",
      "ANY",
    ]);
  });

  it("`at` es el decorador y `rawPath`, lo escrito en él", async () => {
    const source = `${NEST}@Controller("users")\nexport class C {\n  @Get(":id")\n  one() {}\n}`;
    const [endpoint] = (await link({ "a.ts": source })).endpoints;
    expect(endpoint?.path).toBe("/users/:id");
    expect(endpoint?.rawPath).toBe(":id");
    expect(endpoint?.framework).toBe("nestjs");
    const { startOffset, endOffset } = endpoint?.at.span ?? { startOffset: 0, endOffset: 0 };
    expect(source.slice(startOffset, endOffset)).toBe('@Get(":id")');
  });

  it("los decoradores que no son de `@nestjs/common` no cuentan", async () => {
    const source =
      'import { Controller, Get } from "./own";\n@Controller()\nclass C { @Get() a() {} }';
    expect(await routes({ "a.ts": source })).toEqual([]);
  });
});

describe("R9: el prefijo global", () => {
  const controller = `${NEST}@Controller("users")\nexport class C { @Get() list() {} }`;

  it("con texto fijo se aplica a todos los controladores", async () => {
    expect(
      await routes({ "c.ts": controller, "main.ts": `${MAIN}app.setGlobalPrefix("api"); }` }),
    ).toEqual(["GET /api/users c.ts#C.list"]);
  });

  it.each([
    ["con `exclude`", 'app.setGlobalPrefix("api", { exclude: ["health"] });'],
    ["sin texto fijo", "app.setGlobalPrefix(config.prefix);"],
    ["con dos distintos", 'app.setGlobalPrefix("api"); app.setGlobalPrefix("v2");'],
  ])("%s no se aplica y son `inferred`", async (_, call) => {
    expect(await routes({ "c.ts": controller, "main.ts": `${MAIN}${call} }` })).toEqual([
      "GET /users c.ts#C.list ?",
    ]);
  });
});

describe("R5: Next", () => {
  const GET = "export function GET() {}";

  it.each([
    ["app/route.ts", "/"],
    ["app/api/users/route.ts", "/api/users"],
    ["src/app/api/app/route.ts", "/api/app"],
    ["apps/web/src/app/api/x/route.js", "/api/x"],
    ["packages/site/app/(shop)/@modal/cart/route.ts", "/cart"],
    ["app/api/users/[id]/route.ts", "/api/users/:id"],
    ["app/a/[...rest]/route.ts", "/a/:rest*"],
    ["app/a/[[...rest]]/route.ts", "/a/:rest*"],
  ])("%s", async (path, expected) => {
    expect(await routes({ [path]: GET })).toEqual([`GET ${expected} ${path}#GET`]);
  });

  it.each(["app/_lib/route.ts", "src/routes/route.ts", "app/api/users/handler.ts"])(
    "%s no da rutas",
    async (path) => {
      expect(await routes({ [path]: GET })).toEqual([]);
    },
  );

  it("todas las formas de exportar un método", async () => {
    const source = `import { handlers, x } from "./h";
export async function PUT() {}
export const { GET, POST } = handlers;
function local() {}
export { local as DELETE, x as PATCH };
export { HEAD } from "./h";
export const dynamic = "force-dynamic";
export default function page() {}`;
    expect(
      await routes({
        "app/r/route.ts": source,
        "app/r/h.ts":
          "export const handlers = {}; export function x() {} export function HEAD() {}",
      }),
    ).toEqual([
      "PUT /r app/r/route.ts#PUT",
      "GET /r app/r/route.ts#GET",
      "POST /r app/r/route.ts#POST",
      "DELETE /r app/r/route.ts#local",
      "PATCH /r app/r/h.ts#x",
      "HEAD /r app/r/h.ts#HEAD",
    ]);
  });

  it("`at` es el nombre exportado y `rawPath`, la carpeta", async () => {
    const source = "function a() {}\nexport { a as GET };";
    const [endpoint] = (await link({ "src/app/(x)/u/[id]/route.ts": source })).endpoints;
    expect(endpoint?.rawPath).toBe("/(x)/u/[id]");
    const { startOffset, endOffset } = endpoint?.at.span ?? { startOffset: 0, endOffset: 0 };
    expect(source.slice(startOffset, endOffset)).toBe("GET");
  });

  it("`pages/api` da un ANY si exporta por defecto", async () => {
    expect(
      await routes({
        "pages/api/users/index.ts": "export default function handler() {}",
        "src/pages/api/u/[id].ts": "export default function one() {}",
        "pages/api/util.ts": "export function x() {}",
        "pages/about.tsx": "export default function About() {}",
      }),
    ).toEqual([
      "ANY /api/users pages/api/users/index.ts#handler",
      "ANY /api/u/:id src/pages/api/u/[id].ts#one",
    ]);
  });
});
