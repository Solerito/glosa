// Segunda pasada a lo de Python del repaso (3.9). El número es el de la fila.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { routes } from "./endpoints-helpers";
import { relations } from "./linking-helpers";

/** Sin el archivo ni el nombre de quien atiende. */
const paths = async (files: Record<string, string>) =>
  (await routes(files)).map((line) => line.replace(/ [\w/]+\.py#\S+| -/, "")).sort();

describe("fallo 87: `methods` en una vista de Django con base propia", () => {
  it("Django no lo mira aunque la base de Django esté en otro archivo", async () => {
    const files = {
      "base.py": "from django.views import View\nclass Base(View):\n    pass\n",
      "a.py":
        "from django.urls import path\nfrom .base import Base\nclass A(Base):\n" +
        "    methods = ['POST']\n    def get(self, r):\n        pass\n" +
        "urlpatterns = [path('x/', A.as_view())]\n",
    };
    const found = await paths(files);
    expect(found.filter((line) => line.startsWith("POST"))).toEqual([]);
    expect(found.filter((line) => line.startsWith("GET /x"))).toHaveLength(1);
  });
});

const FLASK =
  "from flask import Flask\nfrom flask.views import View\napp = Flask(__name__)\n" +
  "class A(View):\n";
const RULE = "app.add_url_rule('/x', view_func=A.as_view('x'))\n";

describe("fallo 87: un `methods` de Flask que no se sabe del todo no sale como seguro", () => {
  it.each([
    ["según una condición", "    methods = ['GET']\n    if X:\n        methods = ['POST']\n"],
    ["sumado después", "    methods = ['GET']\n    methods += ['POST']\n"],
  ])("%s", async (_, body) => {
    const found = await paths({ "a.py": `${FLASK}${body}${RULE}` });
    // `paths` solo deja sin marca las seguras: o están los dos verbos o ninguno va de seguro.
    const sure = found.filter((line) => !line.includes("?"));
    const both = ["GET /x", "POST /x"].every((verb) => sure.includes(verb));
    expect(sure.length === 0 || both, found.join(" · ")).toBe(true);
  });
});

const MOUNT =
  "from fastapi import FastAPI\nfrom flask import Flask\nmain = FastAPI()\nsub = Flask('s')\n" +
  "@sub.get('/y')\ndef y():\n    pass\n";

describe("fallo 150: una aplicación envuelta que no va como argumento suelto", () => {
  it.each([
    ["por nombre, `app=sub`", "main.mount('/v1', WSGIMiddleware(app=sub))\n"],
    ["guardada antes en una variable", "w = WSGIMiddleware(sub)\nmain.mount('/v1', w)\n"],
  ])("%s: con prefijo o probable", async (_, mount) => {
    const found = await paths({ "a.py": MOUNT + mount });
    expect(found.filter((line) => /^GET \/y(?!.*\?)/.test(line))).toEqual([]);
  });
});

describe("fallos 66, 111 y 150: el orden de los archivos no cambia nada", () => {
  const files: Record<string, string> = {
    "a.py":
      "from fastapi import FastAPI\nfrom b import router as r\nfrom c import sub\n" +
      "app = FastAPI()\nx = r\ny = x\napp.include_router(y, prefix='/p')\n" +
      "app.mount('/w', Wrap(sub))\n",
    "b.py":
      "from fastapi import APIRouter\nrouter = APIRouter()\n@router.get('/b')\n" +
      "def b():\n    pass\nother = router\n@other.get('/b2')\ndef b2():\n    pass\n",
    "c.py":
      "from flask import Flask\nsub = Flask('s')\nalias = sub\n@alias.get('/c')\ndef c():\n    pass\n",
    "g.py":
      "from h import Base\ndef make():\n    class L(Base):\n        def h(self):\n            self.f()\n",
    "h.py": "class Base:\n    def f(self):\n        pass\n",
  };
  const read = async (order: string[]) => {
    const project = Object.fromEntries(order.map((path) => [path, files[path] as string]));
    return [await paths(project), (await relations(project)).sort()];
  };

  it("rutas y relaciones", async () => {
    const expected = await read(Object.keys(files));
    expect(expected[0]).not.toHaveLength(0);
    expect(expected[1]).not.toHaveLength(0);
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(Object.keys(files), { minLength: Object.keys(files).length }),
        async (order) => {
          expect(await read(order)).toEqual(expected);
        },
      ),
      { seed: 39, numRuns: 25 },
    );
  });
});
