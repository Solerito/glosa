// Fallos del repaso (3.9) en el adaptador de Python. El número es el de la fila.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { extract, find, names } from "./adapter-helpers";
import { routes } from "./endpoints-helpers";
import { relations } from "./linking-helpers";

const py = (source: string) => extract(source, "a.py");
const codes = async (source: string) => (await py(source)).diagnostics.map(({ code }) => code);

/** Sin el archivo ni el nombre de quien atiende. */
const paths = async (files: Record<string, string>) =>
  (await routes(files)).map((line) => line.replace(/ [\w/]+\.py#\S+| -/, "")).sort();

describe("fallo 23: un archivo con finales de línea solo `\\r`", () => {
  it.each([
    ["con un comentario delante", "# uno\rdef f():\r    pass\r"],
    ["con un comentario en medio", "def f():\r    pass\r# dos\rdef g():\r    pass\r"],
    ["sin comentarios", "def f():\r    pass\rdef g():\r    pass\r"],
    ["uno suelto dentro de un comentario", "x = 1  # a\ry = 2\n"],
  ])("%s: `syntax-error`", async (_, source) => {
    expect(await codes(source)).toContain("syntax-error");
  });

  it.each([
    ["con `\\r\\n`", "# uno\r\ndef f():  # dos\r\n    pass\r\n"],
    ["un `\\r` al final de un comentario", "# uno\r"],
    ["un `\\r` dentro de un texto", 'def f():\n    """a\rb"""\n'],
  ])("%s, sin aviso", async (_, source) => {
    expect(await codes(source)).toEqual([]);
  });
});

describe("fallo 66: `self.f()` en una clase local", () => {
  const OTHER = "class Other:\n    def f(self):\n        pass\n\n";
  const inside = (body: string) => `${OTHER}def make():\n${body}`;
  const toOther = async (source: string) =>
    (await relations({ "a.py": source })).filter((line) => line.includes("Other"));

  it.each([
    ["self.f()", "    class Local:\n        def g(self):\n            self.f()\n"],
    [
      "en una función de dentro",
      "    class Local:\n        def g(self):\n            return lambda: self.f()\n",
    ],
    [
      "cls.f()",
      "    class Local:\n        @classmethod\n        def g(cls):\n            cls.f()\n",
    ],
    ["super().f()", "    class Local(Base):\n        def g(self):\n            super().f()\n"],
    [
      "super(Local, self).f()",
      "    class Local(Base):\n        def g(self):\n            super(Local, self).f()\n",
    ],
    [
      "con una base que no se sabe cuál es",
      "    class Local(make()):\n        def g(self):\n            self.f()\n",
    ],
  ])("%s: ninguna relación hacia la otra clase", async (_, body) => {
    expect(await toOther(inside(body))).toEqual([]);
  });

  const BASE = "class Base:\n    def f(self):\n        pass\n\n";

  it.each(["self.f()", "super().f()"])("`%s`, con su base", async (call) => {
    const local = `    class Local(Base):\n        def run(self):\n            ${call}\n`;
    const found = await relations({ "a.py": BASE + inside(local) });
    expect(found).toContain("a.py#make calls a.py#Base.f");
    expect(found.filter((line) => line.includes("Other"))).toEqual([]);
  });

  it.each([
    ["un método", "        def f(self):\n            pass\n"],
    ["un atributo", "        f = None\n"],
    ["asignado en `self`", "        def init(self):\n            self.f = other\n"],
  ])("lo que ella define con %s no es lo de la base", async (_, member) => {
    const local = `    class Local(Base):\n${member}        def run(self):\n            self.f()\n`;
    const found = await relations({ "a.py": BASE + inside(local) });
    expect(found.filter((line) => line.endsWith(".f") || line.includes(".f "))).toEqual([]);
  });

  it("lo que cuelga de `self` sigue buscándose por el nombre", async () => {
    const local = "    class Local:\n        def g(self):\n            self.dep.f()\n";
    expect(await toOther(inside(local))).toEqual(["a.py#make calls a.py#Other.f inferred"]);
  });
});

const FAST = "from fastapi import APIRouter, FastAPI\napp = FastAPI()\n";
const FLASK = "from flask import Blueprint, Flask\napp = Flask(__name__)\n";
const ROUTE = '@app.get("/x")\ndef f():\n    pass\n';

describe("fallo 87: `methods` en una clase `View` de Flask", () => {
  const view = (body: string, base = "View") =>
    `${FLASK}from flask.views import View\n\nclass V(${base}):\n${body}\napp.add_url_rule("/x", view_func=V.as_view("v"))\n`;
  const request = "    def dispatch_request(self):\n        pass\n";

  it("da los métodos que dice", async () => {
    const source = view(`    methods = ["GET", "POST"]\n\n${request}`);
    expect(await paths({ "a.py": source })).toEqual(["GET /x", "POST /x"]);
  });

  it("con una base del proyecto, también", async () => {
    const files = {
      "b.py": "from flask.views import View\n\nclass Base(View):\n    pass\n",
      "a.py": `${FLASK}from b import Base\n\nclass V(Base):\n    methods = ("POST",)\n\napp.add_url_rule("/x", view_func=V.as_view("v"))\n`,
    };
    expect(await paths(files)).toEqual(["POST /x"]);
  });

  it("mandan sobre los de sus métodos", async () => {
    const body = `    methods = ["POST"]\n\n    def get(self):\n        pass\n\n    def post(self):\n        pass\n`;
    const source = view(body, "MethodView").replace("import View", "import MethodView");
    expect(await paths({ "a.py": source })).toEqual(["POST /x"]);
  });

  it("si la lista no se lee, probable", async () => {
    const source = view(`    methods = ALLOWED\n\n${request}`);
    expect(await paths({ "a.py": source })).toEqual(["ANY /x ?"]);
  });

  it("otra cosa llamada `methods` no cambia una vista de Django", async () => {
    const source = `from django.urls import path
from django.views import View

class V(View):
    methods = ["GET"]

    def post(self, request):
        pass

urlpatterns = [path("x", V.as_view())]
`;
    expect(await paths({ "a.py": source })).toEqual(["POST /x ?"]);
  });
});

describe("fallo 150: una aplicación envuelta y montada", () => {
  const WEB = `from flask import Flask\nflask_app = Flask(__name__)\n\n@flask_app.get("/x")\ndef f():\n    pass\n\n`;
  const WSGI = "from fastapi.middleware.wsgi import WSGIMiddleware\n";

  it.each([
    ["en el mismo archivo", "WSGIMiddleware(flask_app)"],
    ["con su `wsgi_app`", "WSGIMiddleware(flask_app.wsgi_app)"],
  ])("`WSGIMiddleware`, %s", async (_, mounted) => {
    const files = { "a.py": `${FAST}${WSGI}${WEB}app.mount("/v1", ${mounted})\n` };
    expect(await paths(files)).toEqual(["GET /v1/x ?"]);
  });

  it("`WSGIMiddleware` de una aplicación de otro archivo", async () => {
    const files = {
      "web.py": WEB,
      "a.py": `${FAST}${WSGI}from web import flask_app\napp.mount("/v1", WSGIMiddleware(flask_app))\n`,
    };
    expect(await paths(files)).toEqual(["GET /v1/x ?"]);
  });

  it("lo que da una función, envuelto", async () => {
    const make = `from flask import Flask\n\ndef create():\n    web = Flask(__name__)\n\n    @web.get("/x")\n    def f():\n        pass\n\n    return web\n`;
    const files = {
      "web.py": make,
      "a.py": `${FAST}${WSGI}from web import create\napp.mount("/v1", WSGIMiddleware(create()))\n`,
    };
    expect(await paths(files)).toEqual(["GET /v1/x ?"]);
  });

  it.each([
    ["en una variable", "application = DispatcherMiddleware(front, {'/backend': backend})"],
    [
      "en `wsgi_app`",
      "front.wsgi_app = DispatcherMiddleware(front.wsgi_app, {'/backend': backend})",
    ],
    [
      "al llamar a `run_simple`",
      "run_simple('h', 1, DispatcherMiddleware(front, {'/backend': backend}))",
    ],
  ])("`DispatcherMiddleware` %s", async (_, line) => {
    const app = (name: string, path: string) =>
      `from flask import Flask\n${name} = Flask(__name__)\n\n@${name}.get("${path}")\ndef f():\n    pass\n`;
    const files = {
      "f.py": app("front", "/x"),
      "b.py": app("backend", "/y"),
      "w.py": `from werkzeug.middleware.dispatcher import DispatcherMiddleware
from werkzeug.serving import run_simple
from f import front
from b import backend
${line}
`,
    };
    expect(await paths(files)).toEqual(["GET /backend/y", "GET /x"]);
  });

  it("`app.mount` de una subaplicación sigue segura", async () => {
    const source = `${FAST}sub = FastAPI()\n${ROUTE.replace("app", "sub")}app.mount("/v1", sub)\n`;
    expect(await paths({ "a.py": source })).toEqual(["GET /v1/x"]);
  });

  it("y `StaticFiles` no monta nada", async () => {
    const source = `${FAST}from fastapi.staticfiles import StaticFiles\n${ROUTE}app.mount("/s", StaticFiles(directory="s"))\n`;
    expect(await paths({ "a.py": source })).toEqual(["GET /x"]);
  });
});

const CRUD = `from fastapi import APIRouter

def crud():
    router = APIRouter()

    @router.get("/todo")
    def listar():
        pass

    return router
`;
const main = (names: string, body: string) =>
  `from fastapi import FastAPI\nfrom lib import ${names}\n\napp = FastAPI()\n${body}\n`;
const LIBROS = 'app.include_router(libros, prefix="/libros")';

describe("fallo 108: un enrutador creado por una función, en Python", () => {
  it("`return wrap(router)`: con su prefijo, y probable", async () => {
    const files = {
      "c.py": CRUD.replace("return router", "return wrap(router)"),
      "lib.py": "from c import crud\n\nlibros = crud()\n",
      "main.py": main("libros", LIBROS),
    };
    expect(await paths(files)).toEqual(["GET /libros/todo ?"]);
  });

  it.each(["staticmethod", "classmethod"])("`C.crud()` con `@%s`", async (kind) => {
    const first = kind === "classmethod" ? "cls" : "";
    const files = {
      "c.py": `from fastapi import APIRouter

class C:
    @${kind}
    def crud(${first}):
        router = APIRouter()

        @router.get("/todo")
        def listar():
            pass

        return router
`,
      "lib.py": "from c import C\n\nlibros = C.crud()\n",
      "main.py": main("libros", LIBROS),
    };
    expect(await paths(files)).toEqual(["GET /libros/todo"]);
  });

  it("lo que una constante creada por una función importada declara con `@libros.get`", async () => {
    const files = {
      "c.py": CRUD,
      "lib.py": `from c import crud\n\nlibros = crud()\n\n@libros.get("/mas")\ndef mas():\n    pass\n`,
      "main.py": main("libros", LIBROS),
    };
    expect(await paths(files)).toEqual(["GET /libros/mas", "GET /libros/todo"]);
  });
});

describe("fallo 110: un enrutador creado por una asignación que no es la corriente", () => {
  it.each([
    ["encadenada", "app = application = Flask(__name__)", "app"],
    ["encadenada, por el otro nombre", "app = application = Flask(__name__)", "application"],
    ["entre paréntesis", "app = (Flask(__name__))", "app"],
    ["después de declararlo", "app = None\napp = Flask(__name__)", "app"],
  ])("%s", async (_, line, name) => {
    const source = `from flask import Flask\n${line}\n${ROUTE.replace("@app", `@${name}`)}`;
    expect(await paths({ "a.py": source })).toEqual(["GET /x"]);
  });

  it("`router = (APIRouter())`, montado", async () => {
    const source = `${FAST}router = (APIRouter())\n${ROUTE.replace("app", "router")}app.include_router(router, prefix="/p")\n`;
    expect(await paths({ "a.py": source })).toEqual(["GET /p/x"]);
  });

  it("los dos nombres de una encadenada son el mismo enrutador, también desde otro archivo", async () => {
    const files = {
      "lib.py": `from fastapi import APIRouter\nrouter = otro = APIRouter()\n${ROUTE.replace("app", "router")}`,
      "main.py": main("otro", 'app.include_router(otro, prefix="/p")'),
    };
    expect(await paths(files)).toEqual(["GET /p/x"]);
  });
});

describe("fallo 111: otro nombre del mismo enrutador, en Python", () => {
  const ROUTER = `${FAST}r0 = APIRouter()\n`;

  it.each([
    ["una copia", "r = r0"],
    ["una copia de la copia", "s = r0\nr = s"],
    ["con su tipo", "r: APIRouter = r0"],
  ])("%s", async (_, alias) => {
    const source = `${ROUTER}${alias}\n${ROUTE.replace("app", "r")}app.include_router(r0, prefix="/p")\n`;
    expect(await paths({ "a.py": source })).toEqual(["GET /p/x"]);
  });

  it("montando la copia", async () => {
    const source = `${ROUTER}api = r0\n${ROUTE.replace("app", "r0")}app.include_router(api, prefix="/p")\n`;
    expect(await paths({ "a.py": source })).toEqual(["GET /p/x"]);
  });

  it("de la aplicación", async () => {
    const source = `${FAST}s = app\n${ROUTE.replace("app", "s")}`;
    expect(await paths({ "a.py": source })).toEqual(["GET /x"]);
  });

  it("de un parámetro, dentro de una función", async () => {
    const source = `from fastapi import APIRouter\n\ndef register(router: APIRouter):\n    r = router\n\n    @r.get("/x")\n    def f():\n        pass\n`;
    expect(await paths({ "a.py": source })).toEqual(["GET /x ?"]);
  });

  it("exportada con otro nombre y montada desde otro archivo", async () => {
    const files = {
      "lib.py": `from fastapi import APIRouter\nrouter = APIRouter()\n${ROUTE.replace("app", "router")}api = router\n`,
      "main.py": main("api", 'app.include_router(api, prefix="/p")'),
    };
    expect(await paths(files)).toEqual(["GET /p/x"]);
  });

  it("de algo importado", async () => {
    const files = {
      "lib.py": `from fastapi import APIRouter\nrouter = APIRouter()\n`,
      "v.py": `from lib import router\n\nr = router\n${ROUTE.replace("app", "r")}`,
      "main.py": main("router", 'app.include_router(router, prefix="/p")'),
    };
    expect(await paths(files)).toEqual(["GET /p/x"]);
  });

  it("1.001 copias de algo importado no avisan", async () => {
    const many = Array.from({ length: 1001 }, (_, at) => `a${at} = base`).join("\n");
    expect(await codes(`from b import base\n${many}\n`)).toEqual([]);
  });

  it("y no dejan sin sitio a la de un enrutador", async () => {
    const many = Array.from({ length: 1001 }, (_, at) => `a${at} = base`).join("\n");
    const files = {
      "b.py": "base = 1\n",
      "lib.py": `from b import base\n${many}\n${FAST}router = APIRouter()\n${ROUTE.replace("app", "router")}api = router\n`,
      "main.py": main("api", 'app.include_router(api, prefix="/p")'),
    };
    expect(await paths(files)).toEqual(["GET /p/x"]);
  });

  it("5.000 copias en cadena no cuelgan", async () => {
    const chain = Array.from({ length: 5000 }, (_, at) => `a${at + 1} = a${at}`).join("\n");
    const started = performance.now();
    await py(`${FAST}a0 = APIRouter()\n${chain}\n`);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe("fallo 134: comentarios dentro de un tipo", () => {
  const source = `def f(
    options: dict[
        str,  # el nombre
        int,  # la edad
    ],
    size=(
        10  # grande
    ),
) -> tuple[
    bool,  # si ha ido bien
]:
    pass

class A:
    box: dict[
        str,  # c
        int,
    ] = {}
    url = "#no"

    @property
    def p(self) -> list[  # c
        int
    ]:
        return []
`;

  it("parámetros, valores por defecto, retorno y tipos salen sin ellos", async () => {
    const result = await py(source);
    expect(names(result)).toContain("f");
    const { callable } = find(result, "f");
    expect(
      callable?.parameters.map(({ type, defaultValue }) => [type?.text, defaultValue]),
    ).toEqual([
      ["dict[ str, int, ]", null],
      [undefined, "( 10 )"],
    ]);
    expect(callable?.returnType?.text).toBe("tuple[ bool, ]");
    expect(find(result, "A.box").valueType?.text).toBe("dict[ str, int, ]");
    expect(find(result, "A.p").valueType?.text).toBe("list[ int ]");
  });

  it("sin comentarios se quedan como están escritos, y un `#` de un texto no es uno", async () => {
    const result = await py('def f(a: dict[\n    str, int\n] = None, b="#    x"):\n    pass\n');
    const { parameters } = find(result, "f").callable ?? { parameters: [] };
    expect(parameters[0]?.type?.text).toBe("dict[\n    str, int\n]");
    expect(parameters[1]?.defaultValue).toBe('"#    x"');
  });

  it("con un comentario y un texto, sus espacios se quedan", async () => {
    const result = await py('def f(a=(  # c\n    "x    y"\n)):\n    pass\n');
    expect(find(result, "f").callable?.parameters[0]?.defaultValue).toBe('( "x    y" )');
  });
});

describe("enrutadores hostiles", () => {
  it("100 KB de copias, montajes y envoltorios, sin crecer con el cuadrado", async () => {
    const line = 'r = r0 = APIRouter()\ns = r\napp.mount("/a", w(r, s, {"/b": r0}))\n';
    const source = `${FAST}${line.repeat(Math.ceil(100_000 / line.length))}`;
    const started = performance.now();
    await routes({ "a.py": source });
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  it("código al azar con estas formas no lanza", async () => {
    const pieces = [
      "a = b",
      "b = a",
      "a = b = APIRouter()",
      "app.mount('/x', a)",
      "app.mount('/x', W(a))",
      "class V(View):\n    methods = ['GET']",
      "def make():\n    class L(V):\n        def f(self):\n            self.g()\n    return wrap(a)",
      "a = make()",
      "DispatcherMiddleware(a, {'/b': b, **c})",
    ];
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom(...pieces), { maxLength: 8 }), async (lines) => {
        await routes({ "a.py": `${FAST}${lines.join("\n")}\n` });
      }),
      { numRuns: 100 },
    );
  });
});

describe("fallos 108 y 150: lo que no hay que seguir", () => {
  it("fallo 108: lo que devuelve una función de dentro no es lo que da la de fuera", async () => {
    const files = {
      "c.py": `from fastapi import APIRouter

def outer():
    def inner():
        router = APIRouter()

        @router.get("/todo")
        def listar():
            pass

        return router

    return 1
`,
      "lib.py": "from c import outer\n\nlibros = outer()\n",
      "main.py": main("libros", LIBROS),
    };
    expect(await paths(files)).toEqual(["GET /todo ?"]);
  });

  it("fallo 150: la propia aplicación entre lo envuelto no la deja sin sitio", async () => {
    const source = `${FAST}import socketio\nsio = socketio.AsyncServer()\n${ROUTE}app.mount("/ws", socketio.ASGIApp(sio, app))\n`;
    expect(await paths({ "a.py": source })).toEqual(["GET /x"]);
  });
});

describe("fallo 87: `methods` solo manda en una vista de Flask", () => {
  const method = "    methods = ['POST']\n\n    def get(self, r):\n        pass\n";

  it.each([
    ["una base de otro archivo", "from .base import Base\n\nclass V(Base):\n"],
    ["sin base", "class V:\n"],
  ])("sin nada que diga que es de Flask (%s), valen sus métodos", async (_, head) => {
    const files = {
      "base.py": "from django.views import View\n\nclass Base(View):\n    pass\n",
      "a.py": `${head}${method}`,
      "u.py":
        "from django.urls import path\nfrom a import V\nurlpatterns = [path('x', V.as_view())]\n",
    };
    expect(await paths(files)).toEqual(["GET /x ?"]);
  });

  it("es de Flask por una clase del archivo", async () => {
    const source = `${FLASK}from flask.views import View\n\nclass Base(View):\n    pass\n\nclass V(Base):\n    methods = ['POST']\n\napp.add_url_rule('/x', view_func=V.as_view('v'))\n`;
    expect(await paths({ "a.py": source })).toEqual(["POST /x"]);
  });

  const view = (body: string) =>
    `${FLASK}from flask.views import MethodView\n\nclass V(MethodView):\n${body}\n    def get(self):\n        pass\n\napp.add_url_rule("/x", view_func=V.as_view("v"))\n`;

  it("`methods = None` es como no escribirlo", async () => {
    expect(await paths({ "a.py": view("    methods = None\n") })).toEqual(["GET /x"]);
  });

  it.each([
    ["dentro de una condición", "    if X:\n        methods = ['POST']\n"],
    ["sumado después", "    methods = ['GET']\n    methods += ['POST']\n"],
  ])("%s, probable", async (_, body) => {
    const found = await paths({ "a.py": view(body) });
    expect(found.filter((line) => !line.includes("?"))).toEqual([]);
    expect(found).not.toHaveLength(0);
  });
});

describe("fallo 111: un alias escrito según una condición no da rutas seguras", () => {
  const two = `from fastapi import APIRouter, FastAPI
app = FastAPI()
a = APIRouter()
b = APIRouter()

@a.get("/x")
def x():
    pass

@b.get("/y")
def y():
    pass
`;
  const sure = async (source: string) =>
    (await paths({ "a.py": source })).filter((line) => !line.includes("?"));

  it.each([
    ["`if` y `else`", "if X:\n    r = a\nelse:\n    r = b\n"],
    ["`try` y `except`", "try:\n    r = a\nexcept E:\n    r = b\n"],
    ["solo `if`", "if X:\n    r = a\n"],
    ["en un bucle", "for _ in X:\n    r = a\n"],
    ["sobre uno ya creado", "r = APIRouter()\nif X:\n    r = a\n"],
  ])("%s", async (_, body) => {
    const found = await sure(`${two}${body}app.include_router(r, prefix="/r")\n`);
    expect(found.filter((line) => line.includes("/r/"))).toEqual([]);
  });

  it("sin condiciones sigue siendo segura", async () => {
    const found = await sure(`${two}r = a\napp.include_router(r, prefix="/r")\n`);
    expect(found).toEqual(["GET /r/x"]);
  });
});

describe("fallo 150: lo envuelto, con nombre o guardado antes", () => {
  const app =
    "from fastapi import FastAPI\nfrom flask import Flask\nfrom werkzeug.middleware.dispatcher import DispatcherMiddleware\n" +
    "main = FastAPI()\nsub = Flask('s')\n\n@sub.get('/y')\ndef y():\n    pass\n\n";

  it.each([
    ["`app=sub`", "main.mount('/v1', WSGIMiddleware(app=sub))\n"],
    ["en una variable", "w = WSGIMiddleware(sub)\nmain.mount('/v1', w)\n"],
    ["el diccionario en una variable", "m = {'/v1': sub}\nfront = DispatcherMiddleware(main, m)\n"],
  ])("%s", async (_, mount) => {
    expect((await paths({ "a.py": app + mount })).join()).toContain("/v1/y");
  });
});

describe("fallo 87: `methods` se decide con todo el proyecto a la vista", () => {
  const METHODVIEW = "from flask.views import MethodView\n\nclass Base(MethodView):\n    pass\n";
  const VIEW = "from flask.views import View\n\nclass Base(View):\n    pass\n";
  const app = `${FLASK}from v import V\napp.add_url_rule("/x", view_func=V.as_view("v"))\n`;
  const both = "    def get(self):\n        pass\n\n    def post(self):\n        pass\n";
  const flask = (base: string, body: string, head = "class V(Base):\n") =>
    paths({ "base.py": base, "v.py": `from base import Base\n\n${head}${body}`, "app.py": app });

  it("la lista manda con la base y el registro en otros archivos", async () => {
    const body = `    methods = ["GET", "POST"]\n\n    def dispatch_request(self):\n        pass\n`;
    expect(await flask(VIEW, body)).toEqual(["GET /x", "POST /x"]);
  });

  it("y manda sobre los nombres de sus métodos", async () => {
    expect(await flask(METHODVIEW, `    methods = ["POST"]\n\n${both}`)).toEqual(["POST /x"]);
  });

  it.each([
    ["que no se lee", "    methods = ALLOWED\n"],
    ["según una condición", "    if X:\n        methods = ['POST']\n"],
    ["sumada después", "    methods = ['GET']\n    methods += ['POST']\n"],
  ])("una lista %s da `ANY` probable", async (_, body) => {
    expect(await flask(METHODVIEW, `${body}\n${both}`)).toEqual(["ANY /x ?"]);
  });

  it("la heredada de una base de otro archivo cuenta igual", async () => {
    const base = `${VIEW}    methods = ["POST"]\n`;
    expect(await flask(base, "    def dispatch_request(self):\n        pass\n")).toEqual([
      "POST /x",
    ]);
  });

  it.each([
    ["con su lista", `${VIEW}    methods = ["GET"]\n`],
    [
      "con sus métodos",
      `${METHODVIEW.replace("    pass\n", "")}    def get(self):\n        pass\n`,
    ],
  ])("la lista de la clase tapa lo de una base %s", async (_, base) => {
    expect(await flask(base, `    methods = ["POST"]\n`)).toEqual(["POST /x"]);
  });

  it("Django con la base en otro archivo no la mira", async () => {
    const files = {
      "base.py": "from django.views import View\n\nclass Base(View):\n    pass\n",
      "v.py": `from base import Base\n\nclass V(Base):\n    methods = ["POST"]\n\n    def get(self, r):\n        pass\n`,
      "u.py":
        "from django.urls import path\nfrom v import V\nurlpatterns = [path('x', V.as_view())]\n",
    };
    expect(await paths(files)).toEqual(["GET /x ?"]);
  });

  it("una clase que no es vista no produce rutas", async () => {
    const source = `${FLASK}class Job:\n    methods = ["POST"]\n\n    def get(self):\n        pass\n`;
    expect(await paths({ "a.py": source })).toEqual([]);
  });
});

describe("fallo 87: `as_view` guardado en una variable", () => {
  const VIEWS = `${FLASK}from flask.views import MethodView

class A(MethodView):
    def get(self):
        pass

    def post(self):
        pass

class B(MethodView):
    methods = ["DELETE"]

def f():
    pass
`;
  const flask = (tail: string) => paths({ "a.py": `${VIEWS}\n${tail}\n` });
  const RULE = 'app.add_url_rule("/x", view_func=v)';

  it.each([
    ["sin más", 'v = A.as_view("a")'],
    ["envuelta", 'v = login_required(A.as_view("a"))'],
    ["con su tipo escrito", 'v: object = A.as_view("a")'],
  ])("%s, cuenta como la llamada en el sitio", async (_, saved) => {
    expect(await flask(`${saved}\n${RULE}`)).toEqual(["GET /x", "POST /x"]);
  });

  it("también dentro de la función que registra, y sin `view_func=`", async () => {
    const tail = `def register(app: Flask):\n    v = B.as_view("b")\n    app.add_url_rule("/x", "b", v)`;
    expect(await flask(tail)).toEqual(["DELETE /x"]);
  });

  it("cada registro es del valor que hay antes", async () => {
    const tail = `v = A.as_view("a")\n${RULE}\nv = B.as_view("b")\napp.add_url_rule("/y", view_func=v)`;
    expect(await flask(tail)).toEqual(["DELETE /y ?", "GET /x ?", "POST /x ?"]);
  });

  it.each([
    ["dentro de una condición", 'if X:\n    v = B.as_view("b")'],
    ["con dos valores", 'v = B.as_view("b")\nv = f'],
    ["envuelta otra vez", 'v = B.as_view("b")\nv = login_required(v)'],
    ["en un bucle", "for n in NAMES:\n    v = B.as_view(n)"],
  ])("%s, probable", async (_, saved) => {
    expect(await flask(`${saved}\n${RULE}`)).toEqual(["DELETE /x ?"]);
  });

  it("el `methods=` del registro sigue mandando", async () => {
    const tail = `v = A.as_view("a")\napp.add_url_rule("/x", view_func=v, methods=["PUT"])`;
    expect(await flask(tail)).toEqual(["PUT /x"]);
  });

  it("una función como `view_func` no cambia", async () => {
    const source = `${FLASK}def f():\n    pass\n\napp.add_url_rule("/x", view_func=f)\n`;
    expect(await routes({ "a.py": source })).toEqual(["GET /x a.py#f"]);
  });

  it.each([
    ["sin más", "v = A.as_view()"],
    ["envuelta", "v = login_required(A.as_view())"],
  ])("en Django, %s", async (_, saved) => {
    const django = (view: string, before = "") =>
      paths({
        "a.py": `from django.urls import path
from django.views import View

class A(View):
    def get(self, r):
        pass

    def post(self, r):
        pass

${before}
urlpatterns = [path("x", ${view})]
`,
      });
    const written = await django("A.as_view()");
    expect(written).toHaveLength(2);
    expect(await django("v", saved)).toEqual(written);
    const conditional = await django("v", `if X:\n    ${saved}`);
    expect(conditional.map((line) => line.replace(" ?", ""))).toEqual(["GET /x", "POST /x"]);
    expect(conditional.every((line) => line.endsWith(" ?"))).toBe(true);
  });
});

it("fallo 87: miles de vistas guardadas y registradas, en tiempo", async () => {
  const views = Array.from(
    { length: 4_000 },
    (_, i) => `v = A.as_view("a${i}")\napp.add_url_rule("/x${i}", view_func=v)\n`,
  );
  const source = `${FLASK}from flask.views import MethodView\n\nclass A(MethodView):\n    def get(self):\n        pass\n\n${views.join("")}`;
  const started = performance.now();
  await paths({ "a.py": source });
  expect(performance.now() - started).toBeLessThan(10_000);
}, 30_000);
