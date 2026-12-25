// Python (3.2): intentos de sacar un `exact` falso. Una relación o ruta sin «inferred», «ambiguous»
// ni «?» se está afirmando: aquí, Python haría otra cosa o no se puede saber.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { linkProject } from "../src";
import { routes } from "./endpoints-helpers";
import { link, prepare, relations } from "./linking-helpers";

const REPO = "class Repo:\n    def save(self):\n        pass\n";

describe("R8: `super()` y la herencia", () => {
  it("R8: `super(B, self)` busca por encima de `B`, no de la clase que lo escribe", async () => {
    // En Python, `C().g()` llama a `A.f`.
    const found = await relations({
      "a.py":
        "class A:\n    def f(self):\n        pass\n\nclass B(A):\n    def f(self):\n        pass\n\nclass C(B):\n    def g(self):\n        super(B, self).f()\n",
    });
    expect(found).toContain("a.py#C extends a.py#B");
    expect(found).not.toContain("a.py#C.g calls a.py#B.f");
  });

  it.each(["make_base()", "with_meta(X)", "*bases"])(
    "R8: con `%s` delante, no se sabe si la base de detrás manda",
    async (opaque) => {
      const found = await relations({
        "a.py": `class Real:\n    def f(self):\n        pass\n\nclass C(${opaque}, Real):\n    def g(self):\n        self.f()\n`,
      });
      expect(found).toContain("a.py#C extends a.py#Real");
      expect(found).not.toContain("a.py#C.g calls a.py#Real.f");
    },
  );

  it("R8: una base del cuerpo de la clase de fuera no desaparece", async () => {
    // En Python, `Outer.K().g()` llama a `Outer.Base.f`.
    const found = await relations({
      "a.py":
        "class Mixin:\n    def f(self):\n        pass\n\nclass Outer:\n    class Base:\n        def f(self):\n            pass\n\n    class K(Base, Mixin):\n        def g(self):\n            self.f()\n",
    });
    expect(found).toContain("a.py#Outer.K extends a.py#Mixin");
    expect(found).not.toContain("a.py#Outer.K.g calls a.py#Mixin.f");
  });

  it("R8: un `self.handler = handler` tapa al método heredado", async () => {
    const found = await relations({
      "a.py":
        "class Base:\n    def handler(self):\n        pass\n\nclass S(Base):\n    def __init__(self, handler):\n        self.handler = handler\n\n    def go(self):\n        self.handler()\n",
    });
    expect(found).toContain("a.py#S extends a.py#Base");
    // Hoy sale como llamada segura a algo de la clase.
    expect(found.filter((line) => /S\.go calls \S+$/.test(line))).toEqual([]);
  });

  it.each(["for self in xs:\n            self.f()", "self = xs\n        self.f()"])(
    "R8: `self` reasignado ya no es la clase (%j)",
    async (body) => {
      const found = await relations({
        "a.py": `class A:\n    def f(self):\n        pass\n\n    def g(self, xs):\n        ${body}\n`,
      });
      expect(found).not.toContain("a.py#A.g calls a.py#A.f");
    },
  );
});

describe("R9: el tipo escrito es el de ese sitio", () => {
  const two = { "lib.py": REPO, "fake.py": REPO };

  it("R9: `Repo` importado dentro de `__init__` no es el de arriba", async () => {
    const found = await relations({
      ...two,
      "a.py":
        "from lib import Repo\n\nclass S:\n    def __init__(self):\n        from fake import Repo\n        self.r = Repo()\n\n    def go(self):\n        self.r.save()\n",
    });
    expect(found).not.toContain("a.py#S.go calls lib.py#Repo.save");
  });

  it.each([
    ["un parámetro", "def __init__(self, Repo):"],
    ["una variable local", "def __init__(self):\n        Repo = pick()"],
  ])("R9: `self.r = Repo()` con `Repo` %s no es la clase del módulo", async (_, header) => {
    const found = await relations({
      "a.py": `${REPO}\nclass S:\n    ${header}\n        self.r = Repo()\n\n    def go(self):\n        self.r.save()\n`,
    });
    expect(found).not.toContain("a.py#S.go calls a.py#Repo.save");
  });

  it("R9: en el cuerpo de una clase, `r: Repo` es su `Repo` anidado", async () => {
    const found = await relations({
      "a.py": `${REPO}\nclass S:\n    class Repo:\n        def save(self):\n            pass\n\n    r: Repo\n\n    def go(self):\n        self.r.save()\n`,
    });
    expect(found).not.toContain("a.py#S.go calls a.py#Repo.save");
  });
});

describe("casos límite: en el módulo también manda lo que tapa al import", () => {
  it.each([
    "for run in tasks():\n    run()\n",
    "with ctx() as run:\n    run()\n",
    "run, other = make()\nrun()\n",
  ])("R7: %j", async (body) => {
    const found = await relations({
      "a.py": `from conf import run\n\n${body}`,
      "conf.py": "def run():\n    pass\n",
    });
    expect(found).not.toContain("a.py calls conf.py#run");
  });
});

const FAST = "from fastapi import APIRouter, FastAPI\napp = FastAPI()\n";
const HANDLER = "def f():\n    pass\n";

describe("R15 y 1.5 R7: una constante que cambia no se sabe", () => {
  it.each([
    ["en un `if`", "if DEV:\n    PREFIX = '/dev'\n"],
    ["con `global`", "def setup():\n    global PREFIX\n    PREFIX = '/dev'\n\nsetup()\n"],
    [
      "con un import en un `try`",
      "try:\n    from local import PREFIX\nexcept ImportError:\n    pass\n",
    ],
  ])("R15: reasignada %s, la ruta no es segura", async (_, change) => {
    const found = await routes({
      "a.py": `${FAST}PREFIX = '/api'\n${change}\n@app.get(PREFIX)\n${HANDLER}`,
    });
    expect(found).toEqual([expect.stringMatching(/ \?$/)]);
  });

  it("R15: como variable de un `for`, la ruta no es segura", async () => {
    const found = await routes({
      "a.py": `${FAST}PREFIX = '/api'\nfor PREFIX in ['/a', '/b']:\n    @app.get(PREFIX)\n    def f():\n        pass\n`,
    });
    expect(found).toEqual([expect.stringMatching(/ \?$/)]);
  });
});

describe("R12: prefijos", () => {
  it("R12: dos `APIRouter` con el mismo nombre no comparten prefijo", async () => {
    const found = await routes({
      "a.py": `${FAST}router = APIRouter(prefix='/a')\n@router.get('/x')\ndef x():\n    pass\napp.include_router(router)\n\nrouter = APIRouter(prefix='/b')\n@router.get('/y')\ndef y():\n    pass\napp.include_router(router)\n`,
    });
    expect(found).not.toContain("GET /a/y a.py#y");
  });

  it("R12: la variable de un `for` que se llama como un enrutador no lo monta", async () => {
    const found = await routes({
      "a.py": `${FAST}from other import routers\nrouter = APIRouter()\n@router.get('/x')\ndef x():\n    pass\nfor router in routers:\n    app.include_router(router, prefix='/api')\n`,
      "other.py": "routers = []\n",
    });
    expect(found).not.toContain("GET /api/x a.py#x");
  });

  it.each([
    ["APIRouter(**options)", "app.include_router(router)"],
    ["APIRouter()", "app.include_router(router, **options)"],
  ])("R12: con `%s` y `%s` puede haber un prefijo que no se ve", async (create, include) => {
    const found = await routes({
      "a.py": `${FAST}router = ${create}\n@router.get('/x')\n${HANDLER}${include}\n`,
    });
    expect(found).toEqual([expect.stringMatching(/ \?$/)]);
  });
});

const URLS =
  "from django.urls import path\nfrom django.contrib import admin\nfrom . import views\nurlpatterns = [path('admin/', admin.site.urls), path('a/', views.a)]\n";

describe("R14 y R17: Django", () => {
  it.each([
    ["rest_framework.decorators", "api_view"],
    ["django.views.decorators.http", "require_http_methods"],
  ])("R14: `%s.%s` con una lista que no se lee es `ANY` dudoso", async (module, name) => {
    const found = await routes({
      "urls.py": URLS,
      "views.py": `from ${module} import ${name}\n@${name}(METHODS)\ndef a(request):\n    pass\n`,
    });
    expect(found).toEqual(["ANY /a views.py#a ?"]);
  });

  it("R14: `require_GET` importado con otro nombre sigue siendo GET", async () => {
    const found = await routes({
      "urls.py": URLS,
      "views.py":
        "from django.views.decorators.http import require_GET as only_get\n@only_get\ndef a(request):\n    pass\n",
    });
    expect(found).toEqual(["GET /a views.py#a"]);
  });

  it("R17 (1.5 R11): de un envoltorio de dos argumentos no se sabe quién atiende", async () => {
    const found = await routes({
      "urls.py": URLS.replace("views.a)", "views.build('x', views.on_ok))"),
      "views.py": "def build(name, then):\n    pass\n\ndef on_ok(request):\n    pass\n",
    });
    expect(found).not.toContain("ANY /a views.py#on_ok");
  });
});

/** Nombres repetidos a propósito: es donde el orden podría elegir. */
const CLASH: Record<string, string> = {
  "s1/app/__init__.py": "from .m import *\n",
  "s1/app/m.py": REPO,
  "s2/app/__init__.py": "",
  "s2/app/m.py": REPO,
  "s2/main.py": "from app.m import Repo\n\ndef f(r: Repo):\n    r.save()\n",
  "a.py": "from b import *\nfrom c import *\nrun()\n",
  "b.py": "from c import *\n\ndef run():\n    pass\n",
  "c.py": "from b import *\n\ndef run():\n    pass\n",
  "web.py": `${FAST}from r import router\napp.include_router(router, prefix='/1')\napp.include_router(router, prefix='/2')\n`,
  "r.py":
    "from fastapi import APIRouter\nrouter = APIRouter()\n@router.get('/x')\ndef x():\n    pass\n",
  "t.ts": "export class K { save() {} }\n",
};

describe("R18 y R19: el orden de los archivos", () => {
  it("R19: con nombres repetidos y `import *` en círculo, barajar no cambia nada", async () => {
    const input = await prepare(CLASH);
    const expected = JSON.stringify(linkProject(input));
    expect((await link(CLASH)).endpoints).toHaveLength(2);
    const size = input.extractions.length;
    await fc.assert(
      fc.property(
        fc.shuffledSubarray([...input.extractions], { minLength: size, maxLength: size }),
        fc.shuffledSubarray([...input.files], {
          minLength: input.files.length,
          maxLength: input.files.length,
        }),
        (extractions, files) => {
          // `modules` sale por ruta; `files` llega como lo dé el inventario.
          expect(JSON.stringify(linkProject({ ...input, extractions, files }))).toBe(expected);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("R19: muchos imports del mismo nombre y muchos usos", () => {
  const LIMIT = process.env.CI ? 30_000 : 10_000;
  const lines = (count: number, line: string) => `${line}\n`.repeat(count);

  it("R19: 9.999 veces `from b import x` y 60.000 `x()` terminan", async () => {
    const files = {
      "a.py": `${lines(9_999, "from b import x")}def f():\n${lines(60_000, "    x()")}`,
      "b.py": "def x():\n    pass\n",
    };
    const start = performance.now();
    const found = await relations(files);
    expect(performance.now() - start).toBeLessThan(LIMIT);
    expect(found).toEqual(["a.py#f calls b.py#x"]);
  }, 60_000);
});
