// Python (3.2): lo que se cambió tras la primera revisión, sin la parte de `relations-break`.
import { describe, expect, it } from "vitest";
import { buildDiagram } from "../src";
import { analyze } from "./analyze-helpers";
import { routes } from "./endpoints-helpers";
import { link, relations } from "./linking-helpers";
import { indexOf, resolved } from "./resolve-helpers";

const REPO = "class Repo:\n    def save(self):\n        pass\n";
const FAST = "from fastapi import APIRouter, FastAPI\napp = FastAPI()\n";
const FLASK =
  "from flask import Blueprint, Flask\nfrom flask.views import MethodView\napp = Flask(__name__)\n";

const imports = async (files: Record<string, string>) => {
  const { relations: found, diagnostics } = await link(files);
  return [
    ...found
      .filter(({ kind }) => kind === "imports")
      .map(({ targets }) =>
        targets.map((t) => (t.kind === "external" ? `<${t.name}>` : t.id.slice(2))).join("|"),
      ),
    ...diagnostics.map(({ params }) => `sin resolver ${params.specifier}`),
  ];
};

describe("R3: las raíces de los demás `pyproject.toml`", () => {
  const pkg = ["shared/core/__init__.py", "shared/core/db.py", "api/main.py"];

  it("se mira en ellas si no está en las del archivo", () => {
    const project = indexOf(pkg, { "shared/pyproject.toml": "[project]\nname = 'c'\n" });
    expect(resolved("core.db", "api/main.py", project)).toBe("shared/core/db.py");
  });

  it("también en su `src` y en las que declaran", () => {
    const files = ["a/src/one/__init__.py", "b/lib/two/__init__.py", "api/main.py"];
    const project = indexOf(files, {
      "a/pyproject.toml": "[project]\nname = 'a'\n",
      "b/pyproject.toml": "[tool.setuptools.packages.find]\nwhere = ['lib']\n",
    });
    expect(resolved("one", "api/main.py", project)).toBe("a/src/one/__init__.py");
    expect(resolved("two", "api/main.py", project)).toBe("b/lib/two/__init__.py");
  });

  it("solo si lo tiene una nada más", () => {
    const files = ["x/core/__init__.py", "y/core/__init__.py", "api/main.py"];
    const project = indexOf(files, { "x/pyproject.toml": "", "y/pyproject.toml": "" });
    expect(resolved("core", "api/main.py", project)).toBe("no");
  });

  it("y nunca para un nombre de la biblioteca estándar", () => {
    const project = indexOf(["shared/logging/__init__.py", "api/main.py"], {
      "shared/pyproject.toml": "",
    });
    expect(resolved("logging", "api/main.py", project)).toBe("externo null");
  });
});

describe("R5: una carpeta sin `__init__.py` no tapa a un paquete instalado", () => {
  it("`from alembic import op` con una carpeta de migraciones", async () => {
    const files = {
      "alembic/env.py": "from alembic import context\n",
      "alembic/versions/a1.py": "import alembic.op\nfrom alembic import op\n",
    };
    expect(await imports(files)).toEqual(["<alembic>", "<alembic>"]);
  });

  it("un paquete con `__init__.py` sí", async () => {
    const files = { "pkg/__init__.py": "", "main.py": "import pkg.gone\n" };
    expect(await imports(files)).toEqual(["sin resolver pkg.gone"]);
  });
});

describe("`os.path` es de `os`", () => {
  it("la relación y la caja del diagrama se llaman `os`", async () => {
    const files = { "a.py": "import os\nimport os.path\nfrom os.path import join\n" };
    expect(await imports(files)).toEqual(["<os>"]);
    const { model } = await analyze(files);
    const diagram = buildDiagram(model, {
      kind: "dependencies",
      external: true,
      folder: null,
      tests: true,
      groups: new Map(),
    });
    expect(diagram.nodes.map(({ label }) => label).sort()).toEqual(["a", "os"]);
  });
});

describe("R12: `app.get(…)(funcion)`, sin decorador", () => {
  it("es una ruta, y la atiende la función", async () => {
    const files = {
      "views.py": "def health():\n    pass\n",
      "main.py": `${FAST}from views import health

def local():
    pass

def build():
    router = APIRouter(prefix="/r")
    router.get("/a")(health)
    router.api_route("/b", methods=["PUT"])(local)
    app.include_router(router)
    app.post("/c")(health)

    def inner():
        pass

    app.get("/d")(inner)
`,
    };
    expect(await routes(files)).toEqual([
      "GET /r/a views.py#health",
      "PUT /r/b main.py#local",
      "POST /c views.py#health",
      "GET /d -",
    ]);
  });

  it("en una aplicación importada también, y lo de otra cosa no", async () => {
    const files = {
      "core.py": "from fastapi import FastAPI\napp = FastAPI()\n",
      "main.py": `import requests
from core import app

def f():
    pass

app.get("/a")(f)
requests.get("/b")(f)
cache = {}
cache.get("/c")(f)
`,
    };
    expect(await routes(files)).toEqual(["GET /a main.py#f"]);
  });
});

describe("R9: `self.x` en cualquier método", () => {
  const calls = async (body: string) =>
    (
      await relations({
        "a.py": `${REPO}\nclass Other:\n    def save(self):\n        pass\n\nclass S:\n${body}\n    def go(self):\n        self.r.save()\n`,
      })
    ).filter((line) => line.startsWith("a.py#S.go"));

  it("con un solo tipo, `None` aparte", async () => {
    const body =
      "    def __init__(self):\n        self.r = None\n\n    def open(self):\n        self.r = Repo()\n";
    expect(await calls(body)).toEqual(["a.py#S.go calls a.py#Repo.save"]);
  });

  it("con dos tipos no se sabe", async () => {
    const body =
      "    def __init__(self):\n        self.r = Repo()\n\n    def open(self):\n        self.r = Other()\n";
    expect(await calls(body)).toEqual(["a.py#S.go calls a.py#Repo.save|a.py#Other.save ambiguous"]);
  });
});

describe("R13 y R14: una clase de vista", () => {
  it("con `add_url_rule` y sin `methods`, los verbos que define", async () => {
    const main = `${FLASK}
class Users(MethodView):
    def post(self):
        pass

class Empty(MethodView):
    pass

app.add_url_rule("/users", view_func=Users.as_view("u"))
app.add_url_rule("/empty", view_func=Empty.as_view("e"))
app.add_url_rule("/put", view_func=Users.as_view("p"), methods=["PUT"])
`;
    expect(await routes({ "main.py": main })).toEqual([
      "POST /users main.py#Users",
      "ANY /empty main.py#Empty",
      "PUT /put main.py#Users",
    ]);
  });

  const urls = (name: string) =>
    `from django.contrib import admin\nfrom django.urls import path\nfrom views import ${name}\nurlpatterns = [path("admin/", admin.site.urls), path("a/", ${name}.as_view())]\n`;

  it.each([
    [
      "class Base(View):\n    def get(self, r):\n        pass\n\nclass V(Base):\n    def post(self, r):\n        pass\n",
      ["GET /a views.py#V", "POST /a views.py#V"],
    ],
    [
      "class Base(View):\n    def get(self, r):\n        pass\n\nclass V(LoginRequiredMixin, Base):\n    pass\n",
      ["GET /a views.py#V"],
    ],
    ["class V(TemplateView):\n    pass\n", ["ANY /a views.py#V ?"]],
    ["class V(TemplateView):\n    def post(self, r):\n        pass\n", ["POST /a views.py#V ?"]],
    [
      "class Base(Unknown):\n    pass\n\nclass V(Base):\n    def get(self, r):\n        pass\n",
      ["GET /a views.py#V ?"],
    ],
    ["class V(make_base()):\n    def get(self, r):\n        pass\n", ["GET /a views.py#V ?"]],
    ["class V(object):\n    pass\n", ["ANY /a views.py#V"]],
  ])("los que hereda: %j", async (classes, expected) => {
    const views = `from django.contrib.auth.mixins import LoginRequiredMixin\nfrom django.views import View\nfrom django.views.generic import TemplateView\n\n${classes}`;
    expect(await routes({ "urls.py": urls("V"), "views.py": views })).toEqual(expected);
  });
});

describe("R14: los verbos, solo de los decoradores propios", () => {
  it("ni una llamada en el cuerpo ni el de una función anidada", async () => {
    const files = {
      "urls.py":
        "from django.contrib import admin\nfrom django.urls import path\nimport views\nurlpatterns = [path('admin/', admin.site.urls), path('a/', views.a), path('b/', views.b)]\n",
      "views.py": `from django.views.decorators.http import require_GET

def show(r):
    pass

def a(r):
    return require_GET(show)(r)

def b(r):
    @require_GET
    def inner(r):
        pass

    return inner(r)
`,
    };
    expect(await routes(files)).toEqual(["ANY /a views.py#a", "ANY /b views.py#b"]);
  });
});

describe("R12 y R13: `**` puede traer un prefijo o los métodos", () => {
  it.each([
    [
      'bp = Blueprint("b", __name__, **options)\n@bp.route("/x", methods=["GET"])\ndef f():\n    pass\napp.register_blueprint(bp)\n',
      "GET /x main.py#f ?",
    ],
    [
      'bp = Blueprint("b", __name__)\n@bp.route("/x", methods=["GET"])\ndef f():\n    pass\napp.register_blueprint(bp, **options)\n',
      "GET /x main.py#f ?",
    ],
    [
      'bp = Blueprint("b", __name__, **options)\n@bp.route("/x", methods=["GET"])\ndef f():\n    pass\napp.register_blueprint(bp, url_prefix="/u")\n',
      "GET /u/x main.py#f",
    ],
    ['@app.route("/x", **options)\ndef f():\n    pass\n', "GET /x main.py#f ?"],
    ['@app.route("/x", methods=["PUT"], **options)\ndef f():\n    pass\n', "PUT /x main.py#f"],
  ])("%j", async (body, expected) => {
    expect(await routes({ "main.py": `${FLASK}${body}` })).toEqual([expected]);
  });
});

describe("dos valores distintos en el objeto de una ruta", () => {
  it.each([
    "app = FastAPI()\n@app.get('/x')\ndef f():\n    pass\napp = Bot()\n",
    "app = Bot()\napp = FastAPI()\n@app.get('/x')\ndef f():\n    pass\n",
    "from core import app\napp = FastAPI()\n@app.get('/x')\ndef f():\n    pass\n",
  ])("dudosa: %j", async (body) => {
    const main = `from fastapi import FastAPI\n${body}`;
    expect(await routes({ "main.py": main, "core.py": "app = 1\n" })).toEqual([
      "GET /x main.py#f ?",
    ]);
  });

  it("con `None` antes, no", async () => {
    const main =
      "from fastapi import FastAPI\napp = None\napp = FastAPI()\n@app.get('/x')\ndef f():\n    pass\n";
    expect(await routes({ "main.py": main })).toEqual(["GET /x main.py#f"]);
  });

  it("cada enrutador redefinido lleva sus rutas y su montaje", async () => {
    const main = `${FAST}router = APIRouter(prefix='/a')
@router.get('/x')
def x():
    pass
app.include_router(router)

router = APIRouter(prefix='/b')
@router.get('/y')
def y():
    pass
app.include_router(router)
`;
    expect(await routes({ "main.py": main })).toEqual(["GET /a/x main.py#x", "GET /b/y main.py#y"]);
  });

  it("redefinido según una condición, el prefijo no se sabe", async () => {
    const main = `${FAST}if DEV:
    router = APIRouter(prefix='/a')
else:
    router = APIRouter(prefix='/b')

@router.get('/x')
def x():
    pass
app.include_router(router)
`;
    expect(await routes({ "main.py": main })).toEqual([expect.stringMatching(/\/x main.py#x \?$/)]);
  });
});

describe("R14: otras formas de llenar `urlpatterns`", () => {
  const head =
    "from django.conf.urls.i18n import i18n_patterns\nfrom django.contrib import admin\nfrom django.urls import path\nimport views\nurlpatterns = [path('admin/', admin.site.urls)]\n";
  const views = "def a(r):\n    pass\n";

  it.each([
    ["urlpatterns.append(path('a/', views.a))", "ANY /a views.py#a"],
    ["urlpatterns.extend([path('a/', views.a)])", "ANY /a views.py#a"],
    ["urlpatterns.insert(0, path('a/', views.a))", "ANY /a views.py#a"],
    ["urlpatterns += i18n_patterns(path('a/', views.a))", "ANY /a views.py#a ?"],
    ["urlpatterns += wrap([path('a/', views.a)])", "ANY /a views.py#a ?"],
  ])("%s", async (line, expected) => {
    expect(await routes({ "urls.py": `${head}${line}\n`, "views.py": views })).toEqual([expected]);
  });
});

describe("R7: lo externo que solo llega por `*` no se afirma", () => {
  it("un nombre integrado no es del paquete, y otro queda como deducido", async () => {
    const source =
      "from django.db.models import *\n\nclass MyError(Exception):\n    pass\n\nclass M(Model):\n    pass\n";
    const found = await relations({ "a.py": source });
    // `Exception` es del lenguaje, como sin el `*`: sin paquete.
    expect(found).toEqual([
      "a.py#MyError extends <Exception null> inferred",
      "a.py#M extends <Model django> inferred",
    ]);
  });

  it("y por un módulo que lo pasa, tampoco", async () => {
    const found = await relations({
      "lib.py": "from django.db.models import *\n",
      "a.py": "from lib import Model\n\nclass M(Model):\n    pass\n",
    });
    expect(found).toEqual(["a.py#M extends <Model django> inferred"]);
  });
});

describe("R19: muchos nombres que pueden ser submódulos", () => {
  const LIMIT = process.env.CI ? 15_000 : 5_000;

  it("un paquete con 9.999 `from . import x` y otro archivo con 9.999 `from a import x`", async () => {
    const files = {
      "a/__init__.py": "from . import x\n".repeat(9_999),
      "a/x.py": "",
      "b.py": "from a import x\n".repeat(9_999),
    };
    const start = performance.now();
    await link(files);
    expect(performance.now() - start).toBeLessThan(LIMIT);
  }, 60_000);
});

describe("R18: TypeScript sigue como estaba", () => {
  it("entre varias bases gana la del nivel más cercano", async () => {
    const source = `class Z {
  f() {}
}
interface A extends Z {}
interface B {
  f(): void;
}
interface C extends A, B {}
class C {
  g() {
    this.f();
  }
}
`;
    const found = await relations({ "a.ts": source });
    expect(found.filter((line) => line.startsWith("a.ts#C.g"))).toEqual([
      "a.ts#C.g calls a.ts#B.f",
    ]);
  });

  it("una clase no hereda de una interfaz con `extends`", async () => {
    const found = await relations({ "a.ts": "interface I {}\nclass K extends I {}\n" });
    expect(found).toEqual([]);
  });
});

describe("R19: preguntar por un nombre no crece con lo que se ha escrito de él", () => {
  const LIMIT = process.env.CI ? 15_000 : 5_000;

  const timed = async (source: string) => {
    const start = performance.now();
    await link({ "a.py": source });
    expect(performance.now() - start).toBeLessThan(LIMIT);
  };

  it("9.999 imports del mismo nombre y 60.000 usos", async () => {
    const source = `def f():\n${"    from b import x\n".repeat(9_999)}${"    x.g()\n".repeat(60_000)}`;
    await timed(source);
  }, 60_000);

  it("5.000 aplicaciones con el mismo nombre, cada una con su ruta", async () => {
    const one = "app = FastAPI()\n@app.get('/x')\ndef f():\n    pass\n";
    await timed(`from fastapi import FastAPI\n${one.repeat(5_000)}`);
  }, 60_000);
});

describe("R8: `self.x()` cuando la clase se asigna `self.x`", () => {
  const of = async (body: string) =>
    (await relations({ "a.py": `def build():\n    pass\n\n${body}` })).filter((line) =>
      line.includes(".go calls "),
    );

  it("llamar a un campo propio, sin métodos que se llamen así, sigue siendo seguro", async () => {
    const body =
      "class S:\n    def __init__(self, clock):\n        self.clock = clock\n\n    def go(self):\n        self.clock()\n";
    expect(await of(body)).toEqual(["a.py#S.go calls a.py#S.clock"]);
  });

  it("asignado en otro método, el heredado tampoco es seguro", async () => {
    const body =
      "class Base:\n    def f(self):\n        pass\n\nclass S(Base):\n    def setup(self):\n        self.f = build\n\n    def go(self):\n        self.f()\n";
    expect(await of(body)).toEqual(["a.py#S.go calls a.py#Base.f inferred"]);
  });
});
