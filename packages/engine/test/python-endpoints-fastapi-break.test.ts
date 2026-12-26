// Límites de las rutas de la 3.7: formas de `self`, listas de métodos, texto hostil y reglas
// generales con fast-check.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze-helpers";
import { routes } from "./endpoints-helpers";
import { link } from "./linking-helpers";

const IMPORT = "from fastapi import APIRouter, FastAPI\n";
const FAST = `${IMPORT}app = FastAPI()\n\ndef f():\n    pass\n\n`;
const main = (body: string) => routes({ "main.py": FAST + body });
const indent = (text: string) => text.replace(/^/gm, "    ");
const inClass = (body: string) =>
  routes({
    "main.py": `${IMPORT}\nclass S:\n${indent(body)}\n    def leer(self):\n        pass\n`,
  });

const CREATE = "def __init__(self):\n    self.router = APIRouter()\n";
const ADD = 'self.router.add_api_route("/a", self.leer)';
const SAVED = ["GET /a main.py#S.leer ?"];

describe("R10: de qué `self` se trata", () => {
  it.each([
    [
      "con otro nombre",
      `def __init__(yo):\n    yo.router = APIRouter()\n    yo.router.add_api_route("/a", yo.leer)`,
    ],
    ["usado en un método anterior", `def rutas(self):\n    ${ADD}\n${CREATE}`],
    [
      "creado dentro de `with`, `if` y `try`",
      `def __init__(self):\n    with x():\n        if y:\n            try:\n                self.router = APIRouter()\n            except E:\n                pass\n    ${ADD}`,
    ],
    ["usado en una función interna", `${CREATE}    def registrar():\n        ${ADD}`],
  ])("%s, sale", async (_, body) => {
    expect(await inClass(body)).toEqual(SAVED);
  });

  it.each([
    ["el de un `@staticmethod`", `${CREATE}@staticmethod\ndef m(self):\n    ${ADD}`],
    ["el parámetro de una `lambda`", `${CREATE}    g = lambda self: ${ADD}`],
    [
      "`self.a.router`",
      `def __init__(self):\n    self.a.router = APIRouter()\n    self.a.router.add_api_route("/a", self.leer)`,
    ],
    [
      "una propiedad `router`",
      `@property\ndef router(self):\n    return APIRouter()\ndef m(self):\n    ${ADD}`,
    ],
    [
      "`router or APIRouter()`",
      `def __init__(self, router=None):\n    self.router = router or APIRouter()\n    ${ADD}`,
    ],
  ])("%s no es un enrutador guardado", async (_, body) => {
    expect(await inClass(body)).toEqual([]);
  });

  it("una clase dentro de otra tiene el suyo", async () => {
    const source = `${IMPORT}\nclass O:\n    class S:\n${indent(indent(`${CREATE}    ${ADD}\ndef leer(self):\n    pass`))}\n`;
    expect(await routes({ "main.py": source })).toEqual(["GET /a main.py#O.S.leer ?"]);
  });

  it("el método heredado, también de otro archivo", async () => {
    const files = {
      "base.py": "class B:\n    def heredado(self):\n        pass\n",
      "main.py": `${IMPORT}from base import B\n\nclass S(B):\n${indent(`${CREATE}    self.router.add_api_route("/a", self.heredado)`)}\n`,
    };
    expect(await routes(files)).toEqual(["GET /a base.py#B.heredado ?"]);
  });

  it.each(["leer = otra", ""])(
    "una función del módulo que se llama igual no es `self.otro` (%j)",
    async (line) => {
      const source = `${IMPORT}def otro():\n    pass\n\nclass S:\n${indent(`${line}\n${CREATE}    self.router.add_api_route("/a", self.otro)`)}\n`;
      expect(await routes({ "main.py": source })).toEqual(["GET /a - ?"]);
    },
  );
});

describe("R1 y R4: la lista de métodos", () => {
  it.each([
    ['["get", "GET", "Post"]', ["GET /x main.py#f", "POST /x main.py#f"]],
    ["[]", []],
    ['["TRACE"]', []],
    ['"GET"', ["ANY /x main.py#f ?"]],
    ["[*X]", ["ANY /x main.py#f ?"]],
    ["[HTTPMethod.GET]", ["ANY /x main.py#f ?"]],
  ])("`methods=%s`", async (methods, expected) => {
    expect(await main(`app.add_api_route("/x", f, methods=${methods})\n`)).toEqual(expected);
  });

  const written = fc.constantFrom("GET", "get", "Post", "PUT", "delete", "PATCH", "head");
  const brackets = fc.constantFrom("[]", "()", "{}");

  it("una lista escrita da una ruta por verbo distinto, en el orden en que salen", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(written, { minLength: 1, maxLength: 8 }),
        brackets,
        async (list, pair) => {
          const [open = "", close = ""] = pair;
          const methods = `${open}${list.map((it) => `"${it}",`).join("")}${close}`;
          const verbs = [...new Set(list.map((it) => it.toUpperCase()))];
          expect(await main(`app.add_api_route("/x", f, methods=${methods})\n`)).toEqual(
            verbs.map((verb) => `${verb} /x main.py#f`),
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("R5: sin FastAPI, nada de lo nuevo", () => {
  const object = fc.constantFrom("app", "bp", "otra", "self.router", "cliente");
  const call = fc.constantFrom(
    'websocket("/a")(f)',
    'add_api_route("/b", f)',
    'add_api_websocket_route("/c", f)',
    'websocket_connect("/d")',
  );
  const head = fc.constantFrom(
    "from flask import Flask, Blueprint\napp = Flask(__name__)\nbp = Blueprint('b', __name__)\n",
    "from quart import Quart, Blueprint\napp = Quart(__name__)\nbp = Blueprint('b', __name__)\n",
    "import httpx\nfrom starlette.testclient import TestClient\napp = Cosa()\nbp = httpx.Client()\n",
    "from libreria import app, bp\n",
  );

  it("sea cual sea el objeto y la llamada", async () => {
    await fc.assert(
      fc.asyncProperty(
        head,
        fc.array(fc.tuple(object, call), { minLength: 1, maxLength: 6 }),
        async (top, lines) => {
          const body = lines.map(([to, what]) => `${to}.${what}`).join("\n");
          const source = `${top}def f():\n    pass\n\ncliente = TestClient(app)\n${body}\nclass S:\n    def m(self):\n        self.router = bp\n${indent(indent(body))}\n`;
          expect(await routes({ "main.py": source })).toEqual([]);
        },
      ),
      { numRuns: 100 },
    );
  });
});

const WHOLE = `${IMPORT}app = FastAPI()

def f():
    pass

class Señal:
    def __init__(self):
        self.router = APIRouter(prefix="/s")
        self.router.add_api_route("/año", self.leer, methods=["POST", "PUT"])
        self.router.add_api_websocket_route(path="/😀", endpoint=self.leer)
        self.router.websocket("/c")(self.leer)

    def leer(self):
        pass

@app.websocket("/w/{x:path}")
async def w(s):
    pass

app.add_api_route("/d", f, **opciones)
`;

describe("R2 y R4: texto hostil", () => {
  const EXPECTED = [
    "POST /s/año main.py#Señal.leer ?",
    "PUT /s/año main.py#Señal.leer ?",
    "WEBSOCKET /s/😀 main.py#Señal.leer ?",
    "WEBSOCKET /s/c main.py#Señal.leer ?",
    "WEBSOCKET /w/*x main.py#w",
    "GET /d main.py#f ?",
  ];

  it.each([
    ["tal cual", WHOLE],
    ["con CRLF", WHOLE.replaceAll("\n", "\r\n")],
    ["con BOM", `\uFEFF${WHOLE}`],
  ])("Unicode %s", async (_, source) => {
    expect(await routes({ "main.py": source })).toEqual(EXPECTED);
  });

  it("cortado por cualquier sitio: sin excepciones, igual dos veces y con los tramos dentro", async () => {
    const at = fc.integer({ min: 0, max: WHOLE.length });
    await fc.assert(
      fc.asyncProperty(at, at, async (from, to) => {
        const source = WHOLE.slice(0, from) + (to > from ? WHOLE.slice(to) : "");
        const first = await link({ "main.py": source });
        expect((await link({ "main.py": source })).endpoints).toStrictEqual(first.endpoints);
        for (const { at: place } of first.endpoints) {
          expect(place.span.startOffset).toBeGreaterThanOrEqual(0);
          expect(place.span.endOffset).toBeGreaterThan(place.span.startOffset);
          expect(place.span.endOffset).toBeLessThanOrEqual(source.length);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("una clave en la ruta de un `websocket` o en el prefijo de `self.router` se tapa", async () => {
    const key = `sk_live_${"4eC39HqLyjWZpTmJq8Xv2Rn5Tb7Yd1Fg"}`;
    const { model } = await analyze({
      "main.py": `${FAST}app.add_api_websocket_route("/ws/${key}", f)

class S:
    def __init__(self):
        self.router = APIRouter(prefix="/${key}")
        self.router.add_api_route("/x", self.leer)

    def leer(self):
        pass
`,
    });
    expect(model.endpoints).toHaveLength(2);
    expect(JSON.stringify(model)).not.toContain(key);
  });
});

describe("R9: el tope por archivo, mezclando las formas nuevas y las de antes", () => {
  const forms = [
    (i: number) => `        self.r.add_api_route("/s${i}", self.m)`,
    (i: number) => `        app.websocket("/w${i}")(f)`,
    (i: number) => `        app.add_api_websocket_route("/a${i}", f)`,
    (i: number) => `        app.get("/g${i}")(f)`,
  ];
  const source = (count: number) =>
    `${FAST}class S:\n    def m(self):\n        self.r = APIRouter()\n${Array.from({ length: count }, (_, i) => forms[i % 4]?.(i)).join("\n")}\n`;

  it.each([
    [1_000, []],
    [1_001, ["endpoints"]],
  ])("con %i", async (count, warned) => {
    const { endpoints, diagnostics } = await link({ "main.py": source(count) });
    expect(endpoints).toHaveLength(1_000);
    expect(diagnostics.map(({ params }) => params.limit).filter(Boolean)).toEqual(warned);
  });
});
