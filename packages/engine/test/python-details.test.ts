// Python (3.1): qué lleva cada símbolo (R6 a R9).
import { describe, expect, it } from "vitest";
import { extract, find, textAt } from "./adapter-helpers";

const py = (source: string) => extract(source, "a.py");
const signatureOf = async (source: string, name = "f") => find(await py(source), name).signature;

describe("R6: firma y decoradores", () => {
  it.each([
    ["def f(a, b=1): pass", "def f(a, b=1)"],
    ["async def f() -> None:\n    pass", "async def f() -> None"],
    ["def f(\n    a: int,  # la a\n    b,\n) -> int:\n    pass", "def f( a: int, b, ) -> int"],
    ["def f(a, \\\n      b) \\\n  -> int:\n    pass", "def f(a, b) -> int"],
    ['def f(a=":"): pass', 'def f(a=":")'],
  ])("%j", async (source, signature) => {
    expect(await signatureOf(source)).toBe(signature);
  });

  it("de una clase, sin su cuerpo ni sus decoradores", async () => {
    expect(await signatureOf("@dataclass\nclass A(B, metaclass=M):\n    x: int\n", "A")).toBe(
      "class A(B, metaclass=M)",
    );
  });

  it("los decoradores, como están escritos y sin `@`", async () => {
    const source = '@ dataclass\n@app.route("/a", methods=["GET"])  # ruta\n@x\ndef f(): pass\n';
    const result = await py(source);
    expect(find(result, "f").decorators).toEqual([
      "dataclass",
      'app.route("/a", methods=["GET"])',
      "x",
    ]);
    expect(find(result, "f").signature).toBe("def f()");
    expect(find(result, "f").span.startOffset).toBe(0);
  });

  it("se recorta a 1.000 caracteres", async () => {
    const signature = await signatureOf(`def f(${"aaaaaaaa, ".repeat(200)}): pass`);
    expect(signature).toHaveLength(1000);
    expect(signature.endsWith("…")).toBe(true);
  });

  it("el `span` no se lleva el comentario de detrás", async () => {
    const source = "def f():\n    pass  # fin\n    # más\n\nx = 1  # c\n";
    const result = await py(source);
    expect(textAt(source, find(result, "f").span)).toBe("def f():\n    pass");
    expect(textAt(source, find(result, "x").span)).toBe("x = 1");
  });
});

describe("R7: parámetros y tipos", () => {
  it("`*args`, `**kwargs`, valores por defecto y separadores", async () => {
    const result = await py(
      "def f(a, b: int, c=1, d: str = 'x', /, e=None, *, g, **kw: Any) -> list[int]: pass\n" +
        "def h(*args: int, **kwargs): pass\n",
    );
    const parameter = (name: string, over: object = {}) => ({
      name,
      type: null,
      optional: false,
      rest: false,
      defaultValue: null,
      ...over,
    });
    expect(find(result, "f").callable?.parameters).toEqual([
      parameter("a"),
      parameter("b", { type: { text: "int" } }),
      parameter("c", { optional: true, defaultValue: "1" }),
      parameter("d", { type: { text: "str" }, optional: true, defaultValue: "'x'" }),
      parameter("e", { optional: true, defaultValue: "None" }),
      parameter("g"),
      parameter("kw", { type: { text: "Any" }, rest: true }),
    ]);
    expect(find(result, "f").callable?.returnType).toEqual({ text: "list[int]" });
    expect(find(result, "h").callable?.parameters).toEqual([
      parameter("args", { type: { text: "int" }, rest: true }),
      parameter("kwargs", { rest: true }),
    ]);
    expect(find(result, "h").callable?.returnType).toBeNull();
  });

  it("sin `self` ni `cls` cuando son el primero de un método", async () => {
    const result = await py(`class A:
    def __init__(self, a): pass
    def m(self, self_): pass
    @classmethod
    def c(cls, b): pass
    @staticmethod
    def s(self, c): pass
    def other(me, cls): pass

def f(self, cls): pass
`);
    const names = (name: string) => find(result, name).callable?.parameters.map((p) => p.name);
    expect(names("A.__init__")).toEqual(["a"]);
    expect(names("A.m")).toEqual(["self_"]);
    expect(names("A.c")).toEqual(["b"]);
    expect(names("A.s")).toEqual(["self", "c"]);
    expect(names("A.other")).toEqual(["me", "cls"]);
    expect(names("f")).toEqual(["self", "cls"]);
  });

  it("cuenta las líneas de la función sin sus decoradores ni lo de detrás", async () => {
    const result = await py("@a\ndef f():\n    x = 1\n    return x\n    # fin\n");
    expect(find(result, "f").callable?.lineCount).toBe(3);
  });

  it("los tipos genéricos de una función o una clase", async () => {
    const result = await py("def f[T, *Ts](a: T): pass\nclass A[K: str, V](Base): pass\n");
    expect(find(result, "f").typeParameters).toEqual(["T", "*Ts"]);
    expect(find(result, "A").typeParameters).toEqual(["K: str", "V"]);
  });
});

describe("R8: modificadores", () => {
  it("cada decorador y lo escrito", async () => {
    const result = await py(`@final
class A:
    @staticmethod
    def s(): pass
    @classmethod
    def c(cls): pass
    @abc.abstractmethod
    async def a(self): pass
    @typing.override
    def o(self): yield 1
    @final
    def f(self): x = yield
    async def g(self): yield from y
    @property
    def r(self): pass
    @property
    def w(self): pass
    @w.setter
    def w(self, v): pass
    @property
    @abstractmethod
    def p(self): pass
    def outer(self):
        def inner():
            yield 1
        return (lambda: (yield))
`);
    const of = (name: string) => find(result, name).modifiers;
    expect(of("A")).toEqual(["sealed"]);
    expect(of("A.s")).toEqual(["static"]);
    expect(of("A.c")).toEqual(["static"]);
    expect(of("A.a")).toEqual(["abstract", "async"]);
    expect(of("A.o")).toEqual(["override", "generator"]);
    expect(of("A.f")).toEqual(["sealed", "generator"]);
    expect(of("A.g")).toEqual(["async", "generator"]);
    expect(of("A.r")).toEqual(["readonly"]);
    expect(of("A.w")).toEqual([]);
    expect(of("A.p")).toEqual(["abstract", "readonly"]);
    expect(of("A.outer")).toEqual([]);
  });
});

describe("R9: errores y complejidad", () => {
  const thrown = async (source: string) =>
    find(await py(source), "f").callable?.throws.map(({ type }) => type);

  it.each([
    ["raise ValueError('x')", "ValueError"],
    ["raise errors.NotFound(a) from e", "errors.NotFound"],
    ["raise KeyError", "KeyError"],
    ["raise _Private()", "_Private"],
    ["raise", null],
    ["raise e", null],
    ["raise self.error('x')", null],
    ["raise make_error()", null],
    ["raise errors[0]", null],
  ])("`%s` lanza %s", async (statement, type) => {
    expect(await thrown(`def f():\n    ${statement}\n`)).toEqual([type]);
  });

  it("un `raise` solo dentro de un `except` no dice qué lanza", async () => {
    const source = "def f():\n    try:\n        g()\n    except ValueError:\n        raise\n";
    expect(await thrown(source)).toEqual([null]);
  });

  it("sin los de las funciones y clases de dentro", async () => {
    const source =
      "def f():\n    def g():\n        raise A()\n    class H:\n        raise B()\n    raise C()\n";
    expect(await thrown(source)).toEqual(["C"]);
  });

  it("como mucho 100 por función", async () => {
    expect(await thrown(`def f():\n${"    raise A()\n".repeat(101)}`)).toHaveLength(100);
  });

  it("apunta a la sentencia", async () => {
    const source = "def f():\n    raise A()  # ay\n";
    const [error] = find(await py(source), "f").callable?.throws ?? [];
    expect(error && textAt(source, error.span)).toBe("raise A()");
  });

  const complexity = async (body: string) =>
    find(await py(`def f(a=x or y):\n${body}`), "f").callable?.complexity;

  it.each([
    ["    pass\n", 1],
    ["    if a:\n        pass\n", 2],
    ["    if a:\n        pass\n    elif b:\n        pass\n    else:\n        pass\n", 3],
    ["    for i in a:\n        pass\n    async for i in a:\n        pass\n", 3],
    ["    while a:\n        pass\n", 2],
    ["    try:\n        pass\n    except A:\n        pass\n    except B:\n        pass\n", 3],
    ["    try:\n        pass\n    except* A:\n        pass\n    finally:\n        pass\n", 2],
    ["    match a:\n        case 1:\n            pass\n        case _:\n            pass\n", 3],
    ["    x = a and b or c\n", 3],
    ["    x = 1 if a else 2\n", 2],
    ["    x = [i for i in a if i for j in i]\n", 4],
    ["    x = {i: 1 for i in a}\n    y = (i for i in a if i)\n", 4],
    ["    def g():\n        if a:\n            pass\n", 2],
  ])("%j mide %i", async (body, expected) => {
    expect(await complexity(body)).toBe(expected);
  });

  it("una lambda con nombre lleva la suya", async () => {
    const result = await py("f = lambda a: a or 1\n");
    expect(find(result, "f").callable?.complexity).toBe(2);
  });
});

describe("R9: un `raise` con paréntesis de más", () => {
  it.each([
    "raise (ValueError)",
    'raise ((ValueError("x")))',
    'raise (  # porque sí\n        ValueError("x")\n    ) from error',
  ])("%j", async (statement) => {
    const thrown = find(await py(`def f():\n    ${statement}\n`), "f").callable?.throws;
    expect(thrown?.map((each) => each.type)).toEqual(["ValueError"]);
  });
});

describe("una línea partida con `\\` dentro de un bloque", () => {
  it("no es una sentencia ni rompe la sangría", async () => {
    const result = await py("class A:\n    x = 1\n    \\\n\n    y = 2\n    z = \\\n        3\n");
    expect(result.diagnostics).toEqual([]);
    expect(result.symbols.map((symbol) => symbol.qualifiedName)).toEqual([
      "A",
      "A.x",
      "A.y",
      "A.z",
    ]);
  });

  it("ni estorba a un docstring ni a sus parámetros", async () => {
    const source = 'def f(*\\\n      a, **\\\n      b):\n    "Uno." \\\n\n    pass\n';
    const f = find(await py(source), "f");
    expect(f.callable?.parameters.map((param) => [param.name, param.rest])).toEqual([
      ["a", true],
      ["b", true],
    ]);
    expect(f.doc?.summary).toBe("Uno.");
  });
});

describe("R3: el orden y el tipo de una variable repetida", () => {
  it("el símbolo está donde aparece primero, con el tipo que se escriba después", async () => {
    const source =
      "class A:\n    def __init__(self, c):\n        if c:\n            self.x = None\n        self.x: int = 1\n";
    const x = find(await py(source), "A.x");
    expect([x.span.startLine, x.valueType?.text, x.signature]).toEqual([4, "int", "self.x: int"]);
  });

  it("igual en el módulo", async () => {
    const x = find(await py("x = None\nif y:\n    x: int = 5\n"), "x");
    expect([x.span.startLine, x.valueType?.text, x.signature]).toEqual([1, "int", "x: int"]);
  });
});
