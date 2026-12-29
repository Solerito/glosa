// Los prefijos de un enrutador creado por una función pasan todos los niveles (R10 de la 3.10).
import { describe, expect, it } from "vitest";
import { EXPRESS, routes } from "./endpoints-helpers";

const F = "function f() {}\n";
const ROUTER = 'import { Router } from "express";\n';
const BASE = `${ROUTER}${F}export function base() { const r = Router(); r.get("/x", f); return r; }\n`;

const PY = "from fastapi import APIRouter, FastAPI\n";
const PY_APP = "from fastapi import FastAPI\napp = FastAPI()\n";
const PY_BASE = `${PY}def f():
    pass
def base():
    r = APIRouter()
    r.add_api_route("/x", f)
    return r
`;

describe("una función que devuelve lo que crea otra (TypeScript)", () => {
  const main = (wrapper: string, use: string) => ({
    "base.ts": BASE,
    "main.ts": `${EXPRESS}import { base } from "./base";\n${wrapper}\n${use}`,
  });

  it.each([
    ["`return base()`", "function wrapper() { return base(); }"],
    ["guardado antes", "function wrapper() { const r = base(); return r; }"],
    ["flecha sin llaves", "const wrapper = () => base();"],
    ["dos niveles", "function mid() { return base(); }\nfunction wrapper() { return mid(); }"],
  ])("%s: con su prefijo", async (_, wrapper) => {
    const files = main(wrapper, 'const api = wrapper();\napp.use("/pre", api);');
    expect(await routes(files)).toEqual(["GET /pre/x base.ts#f"]);
  });

  it("montada en el sitio", async () => {
    const files = main("function wrapper() { return base(); }", 'app.use("/pre", wrapper());');
    expect(await routes(files)).toEqual(["GET /pre/x base.ts#f"]);
  });

  it("desde un tercer archivo", async () => {
    const files = {
      "base.ts": BASE,
      "wrap.ts": 'import { base } from "./base";\nexport function wrapper() { return base(); }',
      "main.ts": `${EXPRESS}import { wrapper } from "./wrap";\napp.use("/pre", wrapper());`,
    };
    expect(await routes(files)).toEqual(["GET /pre/x base.ts#f"]);
  });

  it("si puede devolver otra cosa, probable", async () => {
    const files = main(
      "function wrapper(c) { if (c) return other(); return base(); }",
      'app.use("/pre", wrapper());',
    );
    expect(await routes(files)).toEqual(["GET /pre/x base.ts#f ?"]);
  });

  it("dos que se devuelven una a otra no cuelgan ni dan nada seguro", async () => {
    const source = `${EXPRESS}function a() { return b(); }
function b() { return a(); }
app.use("/pre", a());
const x = b();
app.use("/q", x);`;
    expect(await routes({ "main.ts": source })).toEqual([]);
  });

  it("lo que devuelve un plugin no se lleva su prefijo", async () => {
    const source = `import Fastify from "fastify";
import { base } from "./base";
const app = Fastify();
function g() {}
async function plugin(s) { s.get("/y", g); return base(); }
app.register(plugin, { prefix: "/p" });`;
    expect(await routes({ "base.ts": BASE, "main.ts": source })).toEqual([
      "GET /x base.ts#f ?",
      "GET /p/y main.ts#g",
    ]);
  });
});

describe("el prefijo pasa todos los niveles", () => {
  it("`export const api = made`", async () => {
    const files = {
      "base.ts": BASE,
      "api.ts": 'import { base } from "./base";\nconst made = base();\nexport const api = made;',
      "main.ts": `${EXPRESS}import { api } from "./api";\napp.use("/pre", api);`,
    };
    expect(await routes(files)).toEqual(["GET /pre/x base.ts#f"]);
  });

  it("una función que devuelve lo guardado de otra, en Python", async () => {
    const files = {
      "base.py": PY_BASE,
      "wrap.py": "from base import base\n\ndef wrapper():\n    return base()\n",
      "main.py": `${PY_APP}from wrap import wrapper\napp.include_router(wrapper(), prefix="/pre")\n`,
    };
    expect(await routes(files)).toEqual(["GET /pre/x base.py#f"]);
  });

  it.each([
    ["`return base()`", "    return base()\n"],
    ["guardado antes", "    r = base()\n    return r\n"],
  ])("Python, en el mismo archivo, %s", async (_, body) => {
    const source = `${PY_BASE}def wrapper():
${body}app = FastAPI()
api = wrapper()
app.include_router(api, prefix="/pre")
`;
    expect(await routes({ "main.py": source })).toEqual(["GET /pre/x main.py#f"]);
  });

  it("`api = made`, en Python", async () => {
    const files = {
      "base.py": PY_BASE,
      "api.py": "from base import base\nmade = base()\napi = made\n",
      "main.py": `${PY_APP}from api import api\napp.include_router(api, prefix="/pre")\n`,
    };
    expect(await routes(files)).toEqual(["GET /pre/x base.py#f"]);
  });
});

describe("un método estático que crea el enrutador, montado en el sitio", () => {
  const TS = `${ROUTER}${F}export class C {
  static create() { const r = Router(); r.get("/x", f); return r; }
}`;
  const CLS = `${PY}def f():
    pass
class C:
    @staticmethod
    def create():
        r = APIRouter()
        r.add_api_route("/x", f)
        return r
`;

  it("Express, en otro archivo", async () => {
    const files = {
      "c.ts": TS,
      "main.ts": `${EXPRESS}import { C } from "./c";\napp.use("/pre", C.create());`,
    };
    expect(await routes(files)).toEqual(["GET /pre/x c.ts#f"]);
  });

  it("Express, en el mismo archivo", async () => {
    const source = `${EXPRESS}${F}class C {
  static create() { const r = express.Router(); r.get("/x", f); return r; }
}
app.use("/pre", C.create());`;
    expect(await routes({ "main.ts": source })).toEqual(["GET /pre/x main.ts#f"]);
  });

  it("FastAPI, en otro archivo", async () => {
    const files = {
      "c.py": CLS,
      "main.py": `${PY_APP}from c import C\napp.include_router(C.create(), prefix="/pre")\n`,
    };
    expect(await routes(files)).toEqual(["GET /pre/x c.py#f"]);
  });

  it("FastAPI, en el mismo archivo", async () => {
    const source = `${CLS}app = FastAPI()\napp.include_router(C.create(), prefix="/pre")\n`;
    expect(await routes({ "main.py": source })).toEqual(["GET /pre/x main.py#f"]);
  });
});

describe("lo que no baja de segura", () => {
  const make = (body: string) => ({
    "r.ts": `${ROUTER}${F}export function make(c) {\n${body}\n}`,
    "main.ts": `${EXPRESS}import { make } from "./r";\napp.use("/pre", make(1));`,
  });

  it.each([
    ["sin llaves", "let r; if (c) r = Router(); else r = Router();"],
    ["con bloques", "let r; if (c) { r = Router({ strict: true }); } else { r = Router(); }"],
  ])("las dos ramas de un `if` crean lo mismo, %s", async (_, head) => {
    const files = make(`${head}\nr.get("/x", f); return r;`);
    expect(await routes(files)).toEqual(["GET /pre/x r.ts#f"]);
  });

  it.each([
    ["sin `else`", "let r = Router(); if (c) r = Router();"],
    ["dos seguidas", "let r; r = Router(); r = Router();"],
    ["una rama crea otra cosa", "let r; if (c) r = Router(); else r = other();"],
    ["ramas con dos cada una", "let r; if (c) { r = Router(); r = Router(); } else r = Router();"],
    ["y otra más después", "let r; if (c) r = Router(); else r = Router(); r = Router();"],
  ])("%s: probable", async (_, head) => {
    const files = make(`${head}\nr.get("/x", f); return r;`);
    expect(await routes(files)).toEqual(["GET /pre/x r.ts#f ?"]);
  });

  const factory = (body: string) => ({
    "r.py": `${PY}def f():\n    pass\n\ndef make(c):\n${body}    r.add_api_route("/x", f)\n    return r\n`,
    "main.py": `${PY_APP}from r import make\napp.include_router(make(1), prefix="/pre")\n`,
  });

  it("Python: creado dentro de un `with`", async () => {
    const files = factory("    with c:\n        r = APIRouter()\n");
    expect(await routes(files)).toEqual(["GET /pre/x r.py#f"]);
  });

  it.each([
    ["en un `if` dentro de un `with`", "    with c:\n        if c:\n            r = APIRouter()\n"],
    ["en un `for`", "    for x in c:\n        r = APIRouter()\n"],
    ["en un `try`", "    try:\n        r = APIRouter()\n    except Exception:\n        pass\n"],
  ])("Python: %s, probable", async (_, body) => {
    expect(await routes(factory(body))).toEqual(["GET /pre/x r.py#f ?"]);
  });
});
