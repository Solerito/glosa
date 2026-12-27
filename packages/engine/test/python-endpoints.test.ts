// Python (3.2): endpoints de FastAPI, Flask y Django (R12 a R17).
import { describe, expect, it } from "vitest";
import { extract } from "./adapter-helpers";
import { routes } from "./endpoints-helpers";
import { readFolder } from "./fixture-files";

/** Las de `py-api`, escritas a mano mirando el código. */
const PY_API = [
  // FastAPI
  "GET / fast/main.py#home",
  "PUT /{VERSION}/flags/:name fast/main.py#set_flag ?",
  "PATCH /admin/settings fast/main.py#change_settings",
  "GET /api/v1/users fast/routers/users.py#list_users",
  "POST /api/v1/users fast/routers/users.py#create_user",
  "GET /api/v1/users/:user_id fast/routers/users.py#read_user",
  "DELETE /api/v1/users/:user_id/files/*file_path fast/routers/users.py#delete_file",
  "GET /api/v1/users/search fast/routers/users.py#search",
  "HEAD /api/v1/users/search fast/routers/users.py#search",
  "WEBSOCKET /api/v1/users/feed fast/routers/users.py#feed",
  // Sin decorador (3.7)
  "GET /start fast/main.py#home",
  "POST /start fast/main.py#home",
  // Flask: el `url_prefix` del registro sustituye a `/blog`
  "GET /news web/blog.py#index",
  "GET /news/:post_id web/blog.py#detail",
  "POST /news/:post_id web/blog.py#detail",
  "DELETE /news/comments/:comment_id web/blog.py#remove",
  "GET /news/archive/*slug web/blog.py#archive",
  "GET /health -",
  "POST /login -",
  // Django
  "GET / shop/views.py#home",
  "GET /orders/:order_id shop/views.py#order",
  "DELETE /orders/:order_id shop/views.py#order",
  "ANY /legacy/(\\w+) shop/views.py#legacy ?",
  "GET /products shop/views.py#ProductList",
  "POST /products shop/views.py#ProductList",
  "ANY /products/:pk shop/views.py#ProductDetail",
  "POST /products/:slug/buy shop/views.py#buy",
  "GET /products/search/*query shop/views.py#search",
  "POST /products/search/*query shop/views.py#search",
];

const FAST = "from fastapi import APIRouter, FastAPI\napp = FastAPI()\n";
const FLASK = "from flask import Blueprint, Flask\napp = Flask(__name__)\n";
const DJANGO = "from django.urls import include, path, re_path\nfrom . import views\n";

const view = (name: string) => `def ${name}(request):\n    pass\n`;

describe("`py-api`", () => {
  it("saca las rutas de los tres marcos y ninguna más", async () => {
    expect((await routes(readFolder("projects/py-api"))).sort()).toEqual([...PY_API].sort());
  });
});

describe("R12: FastAPI", () => {
  it.each(["get", "post", "put", "patch", "delete", "head", "options"])(
    "`@app.%s`",
    async (verb) => {
      const main = `${FAST}@app.${verb}("/x")\ndef f():\n    pass\n`;
      expect(await routes({ "main.py": main })).toEqual([`${verb.toUpperCase()} /x main.py#f`]);
    },
  );

  it("`api_route` es GET si no dice métodos, y ANY dudoso si no se saben", async () => {
    const main = `${FAST}@app.api_route("/a")
def a():
    pass

@app.api_route("/b", methods=METHODS)
def b():
    pass
`;
    expect(await routes({ "main.py": main })).toEqual(["GET /a main.py#a", "ANY /b main.py#b ?"]);
  });

  it("los prefijos se suman a varios niveles", async () => {
    const files = {
      "main.py":
        "import fastapi\nfrom api import router\napp = fastapi.FastAPI()\napp.include_router(router, prefix='/api')\n",
      "api/__init__.py":
        "from fastapi import APIRouter\nfrom . import items\nrouter = APIRouter(prefix='/v1')\nrouter.include_router(items.router, prefix='/shop')\n",
      "api/items.py":
        "from fastapi import APIRouter as Router\nrouter = Router(prefix='/items')\n\n@router.get('')\ndef all_items():\n    pass\n",
    };
    expect(await routes(files)).toEqual(["GET /api/v1/shop/items api/items.py#all_items"]);
  });

  it("un enrutador que nadie monta es dudoso", async () => {
    const main =
      "from fastapi import APIRouter\nr = APIRouter(prefix='/a')\n\n@r.get('/b')\ndef f():\n    pass\n";
    expect(await routes({ "main.py": main })).toEqual(["GET /a/b main.py#f ?"]);
  });

  it("la aplicación que crea una función y la que se recibe", async () => {
    const files = {
      "factory.py": `from fastapi import APIRouter, FastAPI

def make_router():
    router = APIRouter()

    @router.get("/made")
    def made():
        pass

    return router

def create_app():
    app = FastAPI()
    app.include_router(make_router(), prefix="/r")
    return app

application = create_app()

@application.get("/after")
def after():
    pass

def register(app: FastAPI):
    @app.get("/given")
    def given():
        pass
`,
    };
    expect(await routes(files)).toEqual([
      "GET /r/made -",
      "GET /after factory.py#after",
      "GET /given -",
    ]);
  });

  it("una subclase del propio archivo también es la aplicación", async () => {
    const main = `from fastapi import FastAPI

class App(FastAPI):
    pass

class Other(App):
    pass

def build():
    app = App()

    @app.get("/a")
    def a():
        pass

    return app

other = Other()

@other.get("/b")
def b():
    pass
`;
    expect(await routes({ "main.py": main })).toEqual(["GET /a -", "GET /b main.py#b"]);
  });

  it("una ruta con algo que no se sabe", async () => {
    const main = `${FAST}from settings import PREFIX
BASE = "/base"

@app.get(PREFIX + "/a")
def a():
    pass

@app.get(f"{BASE}/{PREFIX}")
def b():
    pass
`;
    expect(await routes({ "main.py": main })).toEqual([
      "GET /{PREFIX}/a main.py#a ?",
      "GET /base/{PREFIX} main.py#b ?",
    ]);
  });
});

describe("R13: Flask", () => {
  it("`route`, los verbos y `add_url_rule`", async () => {
    const main = `${FLASK}@app.route("/a")
def a():
    pass

@app.route("/b", methods=("PUT", "DELETE"))
def b():
    pass

@app.patch("/c")
def c():
    pass

def d():
    pass

app.add_url_rule("/d", "d", d, methods=["POST"])
app.add_url_rule("/e", view_func=d)
`;
    expect(await routes({ "main.py": main })).toEqual([
      "GET /a main.py#a",
      "PUT /b main.py#b",
      "DELETE /b main.py#b",
      "PATCH /c main.py#c",
      "POST /d main.py#d",
      "GET /e main.py#d",
    ]);
  });

  it.each([
    ["", "/own/x"],
    [", url_prefix='/other'", "/other/x"],
  ])("`register_blueprint(bp%s)`", async (extra, path) => {
    const files = {
      "main.py": `${FLASK}from bp import bp\napp.register_blueprint(bp${extra})\n`,
      "bp.py":
        "from flask import Blueprint\nbp = Blueprint('b', __name__, url_prefix='/own')\n\n@bp.route('/x')\ndef x():\n    pass\n",
    };
    expect(await routes(files)).toEqual([`GET ${path} bp.py#x`]);
  });

  it("un blueprint dentro de otro suma", async () => {
    const main = `${FLASK}outer = Blueprint("o", __name__, url_prefix="/o")
inner = Blueprint("i", __name__, url_prefix="/i")
outer.register_blueprint(inner)
app.register_blueprint(outer)

@inner.route("/x")
def x():
    pass
`;
    expect(await routes({ "main.py": main })).toEqual(["GET /o/i/x main.py#x"]);
  });
});

describe("R14: Django", () => {
  it.each([
    ['include("app.urls")', "app/urls.py"],
    ['include(("app.urls", "app"), namespace="a")', "app/urls.py"],
    ["include(urls)", "app/urls.py"],
    ["include(app.urls)", "app/urls.py"],
  ])("`%s`", async (included) => {
    const files = {
      "site_urls.py": `from django.urls import include, path\nfrom app import urls\nimport app.urls\nurlpatterns = [path("p/", ${included})]\n`,
      "app/__init__.py": "",
      "app/urls.py": `${DJANGO}urlpatterns = [path("x/", views.x)]\n`,
      "app/views.py": view("x"),
    };
    expect(await routes(files)).toEqual(["ANY /p/x app/views.py#x"]);
  });

  it("listas sumadas, dentro de la misma y de una variable", async () => {
    const urls = `${DJANGO}extra = [path("b/", views.b)]
urlpatterns = [path("i/", include([path("c/", views.c)])), path("v/", include(extra))]
urlpatterns += [path("a/", views.a)]
urlpatterns = urlpatterns + [path("d/", views.d)]
`;
    const files = {
      "app/urls.py": urls,
      "app/__init__.py": "",
      "app/views.py": ["a", "b", "c", "d"].map(view).join("\n"),
    };
    expect((await routes(files)).sort()).toEqual([
      "ANY /a app/views.py#a",
      "ANY /d app/views.py#d",
      "ANY /i/c app/views.py#c",
      "ANY /v/b app/views.py#b",
    ]);
  });

  it.each([
    ["^a/$", "/a", ""],
    ["^a/?$", "/a", ""],
    [String.raw`^a/(?P<id>[0-9]+)/b\Z`, "/a/:id/b", ""],
    ["^a/(?P<id>(x|y))/", "/a/:id", ""],
    [String.raw`^a\.json$`, "/a.json", ""],
    [String.raw`^a/(\d+)/`, String.raw`/a/(\d+)`, " ?"],
    ["^a/.*", "/a/.*", " ?"],
    ["^(?:a|b)/", "/(?:a|b)", " ?"],
  ])("`re_path(r%j)`", async (pattern, path, doubt) => {
    const files = {
      "urls.py": `from django.contrib import admin\nfrom django.urls import path, re_path\nimport views\nurlpatterns = [path("admin/", admin.site.urls), re_path(r"${pattern}", views.x)]\n`,
      "views.py": view("x"),
    };
    expect(await routes(files)).toEqual([`ANY ${path} views.py#x${doubt}`]);
  });

  it("los verbos de la vista", async () => {
    const files = {
      "urls.py": `from django.urls import include, path
import views
urlpatterns = [
    path("x/", include("nothing")),
    path("a/", views.safe),
    path("b/", views.Mine.as_view()),
    path("c/", views.plain),
]
`,
      "views.py": `from django.views.decorators.http import require_safe
from django.views.generic import View

@require_safe
def safe(request):
    pass

class Mine(View):
    def delete(self, request):
        pass

    def helper(self):
        pass

def require_GET(f):
    return f

@require_GET
def plain(request):
    pass
`,
    };
    expect(await routes(files)).toEqual([
      "GET /a views.py#safe",
      "HEAD /a views.py#safe",
      "DELETE /b views.py#Mine",
      "ANY /c views.py#plain",
    ]);
  });
});

describe("R15: los parámetros", () => {
  it.each([
    ["/u/{id}", "/u/:id"],
    ["/u/{id:int}", "/u/:id"],
    ["/u/<int:id>", "/u/:id"],
    ["/u/<id>", "/u/:id"],
    ["/f/{ruta:path}", "/f/*ruta"],
    ["/f/<path:ruta>", "/f/*ruta"],
    ["/f/<any(a, b):x>/", "/f/:x"],
    ["f//g/", "/f/g"],
  ])("%s", async (written, path) => {
    const main = `${FAST}@app.get("${written}")\ndef f():\n    pass\n`;
    expect(await routes({ "main.py": main })).toEqual([`GET ${path} main.py#f`]);
  });
});

describe("R16: solo lo que viene de esos marcos", () => {
  it.each([
    'import requests\n\n@requests.get("/a")\ndef f():\n    pass\n',
    'from mock import patch\n\n@patch.object("x", "y")\ndef f():\n    pass\n',
    'cache = {}\n\ndef f():\n    cache.get("/a")\n',
    'from pathlib import Path as path\nurlpatterns = [path("a/")]\n',
    'def FastAPI():\n    pass\n\napp = make()\n\n@app.get("/a")\ndef f():\n    pass\n',
    'from tests import client\n\nclient.get("/a")\n',
  ])("%j", async (main) => {
    expect(await routes({ "main.py": main })).toEqual([]);
  });

  it("una aplicación importada del proyecto sí lo es", async () => {
    const files = {
      "core.py": "from fastapi import FastAPI\napp = FastAPI()\n",
      "main.py": 'from core import app\n\n@app.get("/a")\ndef f():\n    pass\n',
    };
    expect(await routes(files)).toEqual(["GET /a main.py#f"]);
  });
});

describe("R17: dónde está y quién atiende", () => {
  it("una vista importada dentro de una función no es la de arriba que se llama igual", async () => {
    const files = {
      "other.py": "def view():\n    pass\n",
      "main.py": `${FLASK}def view():
    pass

def build():
    from other import view
    app.add_url_rule("/a", view_func=view)
`,
    };
    expect(await routes(files)).toEqual(["GET /a -"]);
  });

  it("`at` va del nombre del método al final de los argumentos", async () => {
    const source = `${FAST}@app.get("/x", tags=["a"])\ndef f():\n    pass\n`;
    const [endpoint] = (await extract(source, "main.py")).endpoints;
    const { startOffset, endOffset } = endpoint?.at.span ?? { startOffset: 0, endOffset: 0 };
    expect(source.slice(startOffset, endOffset)).toBe('get("/x", tags=["a"])');
    expect(endpoint?.handlerId).toBe("s:main.py#f~0");
  });
});
