// Las rutas de FastAPI sin decorador y las de `websocket` (3.7).
import { describe, expect, it } from "vitest";
import { extract } from "./adapter-helpers";
import { routes } from "./endpoints-helpers";
import { link } from "./linking-helpers";

const IMPORT = "from fastapi import APIRouter, FastAPI\n";
const FAST = `${IMPORT}app = FastAPI()\n\ndef f():\n    pass\n\n`;
const main = (body: string) => routes({ "main.py": FAST + body });

describe("R1: `add_api_route`", () => {
  it.each([
    ['("/x", f)', ["GET /x main.py#f"]],
    ['("/x", f, methods=["POST"])', ["POST /x main.py#f"]],
    ['("/x", f, methods=("PUT",))', ["PUT /x main.py#f"]],
    ['("/x", f, methods={"GET", "POST"})', ["GET /x main.py#f", "POST /x main.py#f"]],
    ['("/x", f, methods=None)', ["GET /x main.py#f"]],
    ['(path="/x", endpoint=f)', ["GET /x main.py#f"]],
    ['("/x", endpoint=f, methods=["DELETE"])', ["DELETE /x main.py#f"]],
    // `methods` solo va con nombre: el tercero por posición no lo es.
    ['("/x", f, ["POST"])', ["GET /x main.py#f"]],
    // Las opciones pueden traer otros métodos, salvo que ya esté escrito.
    ['("/x", f, **opciones)', ["GET /x main.py#f ?"]],
    ['("/x", f, methods=["POST"], **opciones)', ["POST /x main.py#f"]],
  ])("`app.add_api_route%s`", async (call, expected) => {
    expect(await main(`app.add_api_route${call}\n`)).toEqual(expected);
  });

  it("también en un `APIRouter`, el de aquí o el de otro archivo", async () => {
    const files = {
      "main.py": `${IMPORT}from items import router
app = FastAPI()
own = APIRouter(prefix="/own")

def f():
    pass

own.add_api_route("/a", f)
router.add_api_route("/b", f)
app.include_router(own)
app.include_router(router, prefix="/api")
`,
      "items.py": `${IMPORT}router = APIRouter(prefix="/items")\n`,
    };
    expect(await routes(files)).toEqual(["GET /own/a main.py#f", "GET /api/items/b main.py#f"]);
  });

  it("y en la aplicación que se recibe", async () => {
    const body = 'def register(other: FastAPI):\n    other.add_api_route("/x", f)\n';
    expect(await main(body)).toEqual(["GET /x main.py#f"]);
  });
});

describe("R2: `websocket`", () => {
  it.each(["app", "router"])("los tres modos en `%s`", async (object) => {
    const body = `router = APIRouter()
app.include_router(router)

@${object}.websocket("/a")
async def a(socket):
    pass

${object}.add_api_websocket_route("/b", f)
${object}.add_api_websocket_route(path="/c", endpoint=f)
${object}.websocket("/d")(f)
`;
    expect(await main(body)).toEqual([
      "WEBSOCKET /a main.py#a",
      "WEBSOCKET /b main.py#f",
      "WEBSOCKET /c main.py#f",
      "WEBSOCKET /d main.py#f",
    ]);
  });
});

describe("R3: quién atiende", () => {
  it.each(["add_api_route", "add_api_websocket_route"])(
    "`%s`: la función que se pasa, de aquí, importada o envuelta",
    async (call) => {
      const method = call === "add_api_route" ? "GET" : "WEBSOCKET";
      const files = {
        "main.py": `${FAST}from views import ver
app.${call}("/a", f)
app.${call}("/b", ver)
app.${call}("/c", cached(f))
`,
        "views.py": "def ver():\n    pass\n",
      };
      expect(await routes(files)).toEqual([
        `${method} /a main.py#f`,
        `${method} /b views.py#ver`,
        `${method} /c main.py#f`,
      ]);
    },
  );

  it.each([
    'app.add_api_route("/x", lambda: 1)',
    'def register(view):\n    app.add_api_route("/x", view)',
    'def register(self):\n    app.add_api_route("/x", self.leer)',
    'app.add_api_route("/x", desconocida)',
    'app.add_api_route("/x", partial(f, 1))',
  ])("si no es seguro, queda sin decir: %j", async (body) => {
    expect(await main(`${body}\n`)).toEqual(["GET /x -"]);
  });

  it.each([
    'app.add_api_route("/x")',
    'app.add_api_route(path="/x", methods=["POST"])',
    'app.add_api_route("/x", **opciones)',
    'app.add_api_websocket_route("/x")',
    "app.add_api_route(endpoint=f)",
  ])("sin función o sin ruta no hay ninguna: %j", async (body) => {
    expect(await main(`${body}\n`)).toEqual([]);
  });
});

describe("R4: prefijos, forma de la ruta y certeza, como las demás", () => {
  it("un `websocket` suma el prefijo del enrutador y el de donde se monta", async () => {
    const files = {
      "main.py": `${IMPORT}from users import router
app = FastAPI()
app.include_router(router, prefix="/api")
`,
      "users.py": `${IMPORT}router = APIRouter(prefix="/users")

@router.websocket("/feed")
async def feed(socket):
    pass
`,
    };
    expect(await routes(files)).toEqual(["WEBSOCKET /api/users/feed users.py#feed"]);
  });

  it("`mount`, constantes y parámetros", async () => {
    const body = `BASE = "/base"
admin = FastAPI()
app.mount("/admin", admin)
admin.add_api_route(BASE + "/{id}", f)
admin.add_api_websocket_route("/{ruta:path}", f)
`;
    expect(await main(body)).toEqual([
      "GET /admin/base/:id main.py#f",
      "WEBSOCKET /admin/*ruta main.py#f",
    ]);
  });

  it.each(["METODOS", "metodos()", '[metodo, "GET"]'])(
    "`methods=%s` no se puede leer: ANY y dudosa",
    async (methods) => {
      expect(await main(`app.add_api_route("/x", f, methods=${methods})\n`)).toEqual([
        "ANY /x main.py#f ?",
      ]);
    },
  );

  it("la misma ruta con `GET` y con `websocket` son dos", async () => {
    const body = 'app.add_api_route("/x", f)\napp.add_api_websocket_route("/x", f)\n';
    expect(await main(body)).toEqual(["GET /x main.py#f", "WEBSOCKET /x main.py#f"]);
  });

  it("un trozo que no se sabe, un enrutador sin montar o un nombre pisado dejan la duda", async () => {
    const body = `from settings import PREFIX
r = APIRouter()
other = FastAPI()
other = Middleware(other)
app.add_api_route(PREFIX + "/a", f)
r.add_api_websocket_route("/b", f)
other.add_api_route("/c", f)
`;
    expect(await main(body)).toEqual([
      "GET /{PREFIX}/a main.py#f ?",
      "WEBSOCKET /b main.py#f ?",
      "GET /c main.py#f ?",
    ]);
  });
});

const CALLS = (app: string) => `@${app}.websocket("/a")
def a():
    pass

${app}.websocket("/b")(f)
${app}.add_api_route("/c", f)
${app}.add_api_websocket_route("/d", f)
`;

describe("R5: solo si el objeto viene de FastAPI", () => {
  it.each([
    ["de Quart", "from quart import Quart\napp = Quart(__name__)\n"],
    ["de Flask", "from flask import Flask\napp = Flask(__name__)\n"],
    ["de otra cosa", "app = Client()\n"],
    ["importado de un paquete", "from libreria import app\n"],
  ])("un objeto %s no da ninguna", async (_, head) => {
    const source = `${head}\ndef f():\n    pass\n\n${CALLS("app")}`;
    expect(await routes({ "main.py": source })).toEqual([]);
  });

  it("un objeto recibido sin tipo no da ninguna; con el tipo, sí", async () => {
    const inside = (parameter: string) =>
      `from fastapi import FastAPI\n\ndef f():\n    pass\n\ndef build(${parameter}):\n${CALLS("app").replace(/^(?=.)/gm, "    ")}`;
    expect(await routes({ "main.py": inside("app") })).toEqual([]);
    expect(await routes({ "main.py": inside("app: FastAPI") })).not.toEqual([]);
  });

  it.each([
    ["Flask", "from flask import Flask\napp = Flask(__name__)\n", []],
    ["Quart", "from quart import Quart\napp = Quart(__name__)\n", []],
    [
      "FastAPI",
      `${IMPORT}app = FastAPI()\n`,
      [
        "WEBSOCKET /a main.py#a",
        "WEBSOCKET /b main.py#f",
        "GET /c main.py#f",
        "WEBSOCKET /d main.py#f",
      ],
    ],
  ])("lo importado de otro archivo, con %s", async (_, web, expected) => {
    const files = {
      "web.py": web,
      "main.py": `from web import app\n\ndef f():\n    pass\n\n${CALLS("app")}`,
    };
    expect(await routes(files)).toEqual(expected);
  });
});

describe("R8: lo que ya salía no cambia", () => {
  it("`self.router.get(…)(…)` sale ahora, y la vista de Flask en `self` sigue sin decirse", async () => {
    const source = `from fastapi import APIRouter
from flask import Flask
app = Flask(__name__)

class Servicio:
    def __init__(self):
        self.router = APIRouter()
        self.router.get("/x")(self.leer)
        app.add_url_rule("/y", view_func=self.leer)

    def leer(self):
        pass
`;
    expect(await routes({ "main.py": source })).toEqual([
      "GET /x main.py#Servicio.leer ?",
      "GET /y -",
    ]);
  });

  it("montar `self.router` sigue sin seguirse", async () => {
    const source = `${IMPORT}from items import router
app = FastAPI()

class Servicio:
    def __init__(self):
        self.app = FastAPI()
        self.app.include_router(router, prefix="/dentro")
        app.include_router(self.app, prefix="/fuera")
`;
    const items = `${IMPORT}router = APIRouter()\n\n@router.get("/i")\ndef i():\n    pass\n`;
    expect(await routes({ "main.py": source, "items.py": items })).toEqual(["GET /i items.py#i ?"]);
  });
});

/** Una clase con un enrutador guardado en `self`. */
const service = (init: string, rest = "") => `${IMPORT}from flask import Flask

class Servicio:
    def __init__(self, router):
${init.replace(/^/gm, "        ")}
${rest.replace(/^/gm, "    ")}
    def leer(self):
        pass

    async def escuchar(self, socket):
        pass
`;
const self = (init: string, rest?: string) => routes({ "main.py": service(init, rest) });

describe("R10: el enrutador guardado en `self`", () => {
  it("un `APIRouter`: dudosa, con su prefijo, y atiende el método de la clase", async () => {
    const init = `self.router = APIRouter(prefix="/s")
self.router.add_api_route("/a", self.leer)
self.router.add_api_websocket_route("/b", self.escuchar)`;
    const rest = `def mas(self):
    self.router.get("/c")(self.leer)
    self.router.add_api_route(path="/d", endpoint=self.leer, methods=["POST"])

    @self.router.websocket("/e")
    async def dentro(socket):
        pass

    @self.router.api_route("/f", methods=["PUT"])
    def otra():
        pass
`;
    expect(await self(init, rest)).toEqual([
      "GET /s/a main.py#Servicio.leer ?",
      "WEBSOCKET /s/b main.py#Servicio.escuchar ?",
      "GET /s/c main.py#Servicio.leer ?",
      "POST /s/d main.py#Servicio.leer ?",
      "WEBSOCKET /s/e - ?",
      "PUT /s/f - ?",
    ]);
  });

  it("una `FastAPI` es la aplicación", async () => {
    const init = `self.app = FastAPI()
self.app.add_api_route("/a", self.leer)
self.app.websocket("/b")(self.escuchar)`;
    expect(await self(init)).toEqual([
      "GET /a main.py#Servicio.leer",
      "WEBSOCKET /b main.py#Servicio.escuchar",
    ]);
  });

  it("no se sigue dónde se monta", async () => {
    const source = `${service('self.router = APIRouter()\nself.router.add_api_route("/a", self.leer)')}
app = FastAPI()
servicio = Servicio(None)
app.include_router(servicio.router, prefix="/api")
`;
    expect(await routes({ "main.py": source })).toEqual(["GET /a main.py#Servicio.leer ?"]);
  });

  it("cada clase, el suyo", async () => {
    const files = {
      "main.py": `${IMPORT}
class A:
    def __init__(self):
        self.router = APIRouter(prefix="/a")
        self.router.add_api_route("/x", self.leer)

    def leer(self):
        pass

class B:
    def __init__(self):
        self.router = APIRouter(prefix="/b")
        self.router.add_api_route("/x", self.leer)

    def leer(self):
        pass
`,
    };
    expect(await routes(files)).toEqual(["GET /a/x main.py#A.leer ?", "GET /b/x main.py#B.leer ?"]);
  });

  it.each([
    ["llega por parámetro", "self.router = router"],
    ["llega anotado", "self.router: APIRouter = router"],
    ["no se crea", "pass"],
    ["es de Flask", "self.router = Flask(__name__)"],
    ["es de otra cosa", "self.router = Client()"],
    ["es de otro objeto", "self.router = APIRouter()\nself = router"],
  ])("si %s, ninguna", async (_, created) => {
    const init = `${created}
self.router.add_api_route("/a", self.leer)
self.router.add_api_websocket_route("/b", self.leer)
self.router.get("/c")(self.leer)`;
    expect(await self(init)).toEqual([]);
  });

  it.each([
    ["otra clase", "class Otra:\n    def __init__(self):\n        self.router = APIRouter()\n"],
    ["la clase base", "class Base:\n    def __init__(self):\n        self.router = APIRouter()\n"],
  ])("si lo crea %s, ninguna", async (_, other) => {
    const source = `${IMPORT}
${other}
class Servicio(Base):
    def rutas(self):
        self.router.add_api_route("/a", self.leer)

    def leer(self):
        pass
`;
    expect(await routes({ "main.py": source })).toEqual([]);
  });

  it.each([
    ["otro valor", "self.app = otro"],
    ["otra llamada", "self.app = Client()"],
  ])("si además se le da %s, dudosa", async (_, second) => {
    const init = `self.app = FastAPI()\nself.app.add_api_route("/a", self.leer)`;
    const rest = `def cambia(self, otro):\n    ${second}\n`;
    expect(await self(init, rest)).toEqual(["GET /a main.py#Servicio.leer ?"]);
  });

  it("si se crea dos veces con prefijos distintos, queda el último y dudosa", async () => {
    const init = `self.router = APIRouter()\nself.router.add_api_route("/a", self.leer)`;
    const rest = 'def cambia(self):\n    self.router = APIRouter(prefix="/b")\n';
    expect(await self(init, rest)).toEqual(["GET /b/a main.py#Servicio.leer ?"]);
  });

  it("`None` antes de crearlo no es otra cosa", async () => {
    const init = `self.app = None
self.app = FastAPI()
self.app.add_api_route("/a", self.leer)`;
    expect(await self(init)).toEqual(["GET /a main.py#Servicio.leer"]);
  });

  it("si `self.leer` se asigna, no se sabe quién atiende", async () => {
    const init = `self.app = FastAPI()
self.leer = router
self.app.add_api_route("/a", self.leer)
self.app.add_api_route("/b", self.no_esta)
self.app.add_api_route("/c", self.app.leer)`;
    expect(await self(init)).toEqual(["GET /a -", "GET /b -", "GET /c -"]);
  });
});

describe("R9: los topes cuentan también estas rutas", () => {
  const limits = (diagnostics: { params: Record<string, string | number> }[]) =>
    diagnostics.map(({ params }) => params.limit).filter((limit) => limit !== undefined);
  const many = (count: number, line: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => line(i)).join("\n");

  const WRITTEN: [string, (count: number) => string][] = [
    ["`add_api_route`", (count) => FAST + many(count, (i) => `app.add_api_route("/r${i}", f)`)],
    [
      "`add_api_websocket_route`",
      (count) => FAST + many(count, (i) => `app.add_api_websocket_route("/r${i}", f)`),
    ],
    [
      "`self.router`",
      (count) =>
        `${IMPORT}class S:\n    def __init__(self):\n        self.r = APIRouter()\n${many(count, (i) => `        self.r.add_api_route("/r${i}", self.f)`)}\n`,
    ],
  ];

  it.each(WRITTEN)("1.000 de %s caben y con 1.001 se avisa", async (_, source) => {
    const whole = await extract(source(1_000), "main.py");
    expect(whole.endpoints).toHaveLength(1_000);
    expect(limits(whole.diagnostics)).toEqual([]);
    const over = await extract(source(1_001), "main.py");
    expect(over.endpoints).toHaveLength(1_000);
    expect(limits(over.diagnostics)).toEqual(["endpoints"]);
  });

  it.each([
    [0, []],
    [1, ["endpoints"]],
  ])(
    "en el proyecto, 20.000 y %i más",
    async (extra, warned) => {
      const file = (count: number) => FAST + many(count, (i) => `app.add_api_route("/r${i}", f)`);
      const files = Object.fromEntries(
        Array.from({ length: 20 }, (_, i) => [`m${i}.py`, file(1_000)]),
      );
      if (extra > 0) files["z.py"] = file(extra);
      const result = await link(files);
      expect(result.endpoints).toHaveLength(20_000);
      expect(limits(result.diagnostics)).toEqual(warned);
    },
    60_000,
  );
});
