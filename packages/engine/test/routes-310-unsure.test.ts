// Lo que no se puede confirmar sale probable o se avisa, nunca seguro (R11 de la 3.10).
import { describe, expect, it } from "vitest";
import { extract } from "./adapter-helpers";
import { EXPRESS, routes } from "./endpoints-helpers";
import { link } from "./linking-helpers";

const run = async (files: Record<string, string>) => {
  const { endpoints, diagnostics } = await link(files);
  return {
    lines: endpoints.map(({ method, path, confidence }) => `${method} ${path} ${confidence}`),
    unread: diagnostics.some(({ params }) => params.limit === "unread-routes"),
    tooMany: diagnostics.some(({ params }) => params.limit === "endpoints"),
  };
};

const NEST = 'import { Controller, Get } from "@nestjs/common";\n';
const CATS = `${NEST}@Controller("cats") export class Cats { @Get() all() {} }`;
const MAIN = 'import { NestFactory } from "@nestjs/core";\nimport { M } from "./m";\n';

describe("el prefijo global tras varios `then`", () => {
  const SETUP = 'function setup(app) { app.setGlobalPrefix("api"); return app; }\n';
  const found = async (start: string) =>
    routes({ "main.ts": `${MAIN}${SETUP}${start}`, "cats.ts": CATS });

  it.each([
    ["que devuelve lo mismo", "NestFactory.create(M).then((a) => a).then(setup);"],
    [
      "con la última escrita ahí",
      'NestFactory.create(M).then((a) => a).then((b) => b.setGlobalPrefix("api"));',
    ],
    [
      "con un bloque que la devuelve",
      "NestFactory.create(M).then((a) => { a.enableCors(); return a; }).then(setup);",
    ],
    ["con `catch` en medio", "NestFactory.create(M).catch(console.error).then(setup);"],
  ])("%s: con el prefijo", async (_, start) => {
    expect(await found(start)).toEqual(["GET /api/cats cats.ts#Cats.all"]);
  });

  it.each([
    ["no se sabe qué devuelve el de en medio", "NestFactory.create(M).then(wrap).then(setup);"],
    [
      "y el último es de fuera",
      'import { last } from "./x";\nNestFactory.create(M).then((a) => pick(a)).then(last);',
    ],
  ])("%s: no sale segura sin él", async (_, start) => {
    const [line] = await found(start);
    expect(line === "GET /cats cats.ts#Cats.all").toBe(false);
  });

  it("si el de en medio no devuelve nada, lo siguiente no la recibe", async () => {
    const start = "NestFactory.create(M).then((a) => { a.listen(3000); }).then(done);";
    expect(await found(start)).toEqual(["GET /cats cats.ts#Cats.all"]);
  });
});

describe("lo envuelto en un `mount` ya montado en otro sitio", () => {
  const HEAD = `from fastapi import APIRouter, FastAPI
def f():
    pass
api = APIRouter()
api.add_api_route("/y", f)
app = FastAPI()
main = FastAPI()
`;
  const found = async (body: string) => (await run({ "a.py": `${HEAD}${body}` })).lines;

  it("solo sus rutas", async () => {
    const body = 'app.include_router(api, prefix="/a")\nmain.mount("/admin", make_admin(api))\n';
    expect(await found(body)).toEqual(["GET /a/y exact"]);
  });

  it("montado después, también", async () => {
    const body = 'main.mount("/admin", make_admin(api))\napp.include_router(api, prefix="/a")\n';
    expect(await found(body)).toEqual(["GET /a/y exact"]);
  });

  it("sin montar en otro sitio, ahí y probable", async () => {
    const body = 'main.mount("/admin", make_admin(api))\n';
    expect(await found(body)).toEqual(["GET /admin/y inferred"]);
  });
});

describe("`Map` sobre algo que no se reconoce como la tubería", () => {
  const HOST = "var builder = WebApplication.CreateBuilder(args);\nvar app = builder.Build();\n";
  const STARTUP = `public class Startup {
  public void Configure(IApplicationBuilder b) { b.UseEndpoints(e => e.MapGet("/x", () => 1)); }
}`;
  const found = async (body: string) => (await run({ "a.cs": body })).lines;

  it.each([
    [
      "tras un `Use`",
      `public class Web { public void Run(IApplicationBuilder app, Startup other) {
  app.Use(Mw).Map("/a", other.Configure); } }\n${STARTUP}`,
    ],
    [
      "un campo",
      `public class Web { private IApplicationBuilder _app; public void Run(Startup other) {
  _app.Map("/a", other.Configure); } }\n${STARTUP}`,
    ],
    [
      "`app.New()`",
      `${HOST}var other = new Startup();\napp.New().Map("/a", other.Configure);\n${STARTUP}`,
    ],
  ])("%s: probable", async (_, source) => {
    expect(await found(source)).toEqual(["GET /x inferred"]);
  });

  it("el `Map` de un conversor no rebaja el arranque", async () => {
    const source = `public class Web { private IMapper _mapper; public void Run(Startup other) {
  var y = _mapper.Map(x => other.Configure(x)); var z = _mapper.Map<Dto>(x); } }
${STARTUP}`;
    expect(await found(source)).toEqual(["GET /x exact"]);
  });
});

describe("`UseEndpoints` dentro de una rama escrita como lambda", () => {
  const startup = (body: string) => `public class Startup {
  public void Configure(IApplicationBuilder app) { ${body} }
}`;
  const inside = 'b => b.UseEndpoints(e => e.MapGet("/x", () => 1))';

  it.each([
    ["`Map`", `app.Map("/a", ${inside});`],
    ["`MapWhen`", `app.MapWhen(c => true, ${inside});`],
    ["`UseWhen`", `app.UseWhen(c => true, ${inside});`],
  ])("%s: probable o con aviso", async (_, body) => {
    const { lines, unread } = await run({ "a.cs": startup(body) });
    expect(lines.every((line) => line.endsWith("inferred"))).toBe(true);
    expect(lines.length > 0 || unread).toBe(true);
  });

  it("fuera de una rama, segura y sin aviso", async () => {
    const source = startup('app.UseEndpoints(e => e.MapGet("/x", () => 1));');
    expect(await run({ "a.cs": source })).toMatchObject({
      lines: ["GET /x exact"],
      unread: false,
    });
  });

  it("una rama con solo controladores no avisa", async () => {
    const source = startup('app.Map("/a", b => b.UseEndpoints(e => e.MapControllers()));');
    expect((await run({ "a.cs": source })).unread).toBe(false);
  });
});

describe("muchas asignaciones sin rutas", () => {
  const many = Array.from({ length: 20_001 }, (_, i) => `let v${i}; v${i} = f();`).join("\n");

  it("sin el aviso de demasiadas rutas", async () => {
    const { diagnostics } = await extract(many, "a.ts");
    expect(diagnostics.filter(({ params }) => params.limit === "endpoints")).toEqual([]);
  });

  it("con un marco, se sigue avisando", async () => {
    const { diagnostics } = await extract(`${EXPRESS}${many}`, "a.ts");
    expect(diagnostics.some(({ params }) => params.limit === "endpoints")).toBe(true);
  });
});

describe("dos funciones con el mismo nombre en las ramas de un `if`", () => {
  const source = (use: string) => `from fastapi import APIRouter, FastAPI
def f():
    pass
if DEBUG:
    def make():
        r = APIRouter()
        r.add_api_route("/a", f)
        return r
else:
    def make():
        r = APIRouter()
        r.add_api_route("/b", f)
        return r
app = FastAPI()
${use}`;

  it.each([
    ["montada en el sitio", 'app.include_router(make(), prefix="/p")\n'],
    ["guardada antes", 'x = make()\napp.include_router(x, prefix="/p")\n'],
  ])("%s: ninguna es segura", async (_, use) => {
    const { lines } = await run({ "a.py": source(use) });
    expect(lines).toHaveLength(2);
    expect(lines.every((line) => line.endsWith("inferred"))).toBe(true);
  });
});

describe("el otro nombre de un nombre con dos valores", () => {
  const HEAD = `from fastapi import APIRouter, FastAPI
def f():
    pass
a = APIRouter(prefix="/a")
b = APIRouter(prefix="/b")
app = FastAPI()
`;
  const found = async (body: string) => (await run({ "m.py": `${HEAD}${body}` })).lines;

  it.each([
    ["según una condición", "q = b\nif X:\n    q = a\nr = q\n"],
    ["solo con la condición", "if X:\n    q = a\nr = q\n"],
    ["a dos pasos", "q = b\nif X:\n    q = a\ns = q\nr = s\n"],
  ])("%s: probable", async (_, names) => {
    const lines = await found(`${names}r.add_api_route("/x", f)\napp.include_router(r)\n`);
    expect(lines.every((line) => line.endsWith("inferred"))).toBe(true);
    expect(lines.length).toBeGreaterThan(0);
  });

  it("con un solo valor, segura", async () => {
    const body = 'q = a\nr = q\nr.add_api_route("/x", f)\napp.include_router(r)\n';
    expect(await found(body)).toEqual(["GET /a/x exact"]);
  });
});

describe("Flask: una vista guardada que llega por otro módulo o por otro nombre", () => {
  const VIEWS = `from flask.views import MethodView
class Items(MethodView):
    def post(self):
        pass
v = Items.as_view("items")
def index():
    pass
`;
  const HEAD =
    "from flask import Flask\nfrom flask_login import login_required\napp = Flask(__name__)\n";
  const found = async (body: string) =>
    (await run({ "views.py": VIEWS, "app.py": `${HEAD}${body}` })).lines;

  it.each([
    ["importada", 'from views import v\napp.add_url_rule("/x", view_func=v)\n'],
    ["con otro nombre", 'from views import v\nw = v\napp.add_url_rule("/x", view_func=w)\n'],
    [
      "envuelta y guardada",
      'from views import v\nw = login_required(v)\napp.add_url_rule("/x", view_func=w)\n',
    ],
    [
      "en una asignación encadenada",
      'from views import Items\na = b = Items.as_view("i")\napp.add_url_rule("/x", view_func=b)\n',
    ],
  ])("%s: no da `GET` por seguro", async (_, body) => {
    const lines = await found(body);
    expect(lines).toHaveLength(1);
    expect(lines).not.toContain("GET /x exact");
  });

  it.each([
    [
      "una función de otro módulo",
      'from views import index\napp.add_url_rule("/x", view_func=index)\n',
    ],
    ["una del archivo", 'def home():\n    pass\napp.add_url_rule("/x", view_func=home)\n'],
    [
      "una de dentro de la fábrica",
      'def create():\n    def home():\n        pass\n    app.add_url_rule("/x", view_func=home)\n',
    ],
    ["una lambda", 'app.add_url_rule("/x", view_func=lambda: "")\n'],
    [
      "con sus `methods`",
      'from views import v\napp.add_url_rule("/x", view_func=v, methods=["GET"])\n',
    ],
  ])("%s: segura", async (_, body) => {
    expect(await found(body)).toEqual(["GET /x exact"]);
  });
});

describe("Python: rutas sobre la aplicación que recibe una función", () => {
  const VIEWS = `from flask import Flask
def index():
    pass
def register(app):
    app.add_url_rule("/a", view_func=index)

    @app.route("/b")
    def b():
        pass
`;
  const APP = "from flask import Flask\napp = Flask(__name__)\n";

  it("llamada con la aplicación: probables", async () => {
    const main = `${APP}from views import register\nregister(app)\n`;
    const { lines, unread } = await run({ "views.py": VIEWS, "app.py": main });
    expect(lines).toEqual(["GET /a inferred", "GET /b inferred"]);
    expect(unread).toBe(false);
  });

  it("por su módulo y en el mismo archivo", async () => {
    const main = `${APP}import views\nviews.register(app)\n`;
    expect((await run({ "views.py": VIEWS, "app.py": main })).lines).toHaveLength(2);
    const same = `${VIEWS}app = Flask(__name__)\nregister(app)\n`;
    expect((await run({ "a.py": same })).lines).toEqual(["GET /a inferred", "GET /b inferred"]);
  });

  it("sin ver quién la llama, se avisa", async () => {
    const { lines, unread } = await run({ "views.py": VIEWS });
    expect(lines).toEqual([]);
    expect(unread).toBe(true);
  });

  it("en un método que la recibe, se avisa", async () => {
    const source = `from flask import Flask
class Ext:
    def init_app(self, app):
        app.add_url_rule("/a", view_func=index)
`;
    expect(await run({ "a.py": source })).toMatchObject({ lines: [], unread: true });
  });

  it("sin Flask ni FastAPI, ni rutas ni aviso", async () => {
    const source = 'def register(app):\n    @app.route("/b")\n    def b():\n        pass\n';
    expect(await run({ "a.py": source })).toMatchObject({ lines: [], unread: false });
  });

  it("un parámetro que no declara rutas no avisa", async () => {
    const source = 'from flask import Flask\ndef check(client):\n    client.get("/a")\ncheck(c)\n';
    expect(await run({ "a.py": source })).toMatchObject({ lines: [], unread: false });
  });
});
