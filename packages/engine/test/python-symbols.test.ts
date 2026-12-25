// Python (3.1): registro, módulo y qué es un símbolo (R1 a R5).
import { describe, expect, it } from "vitest";
import { languageAdapters } from "../src";
import { adapterFor, extract, find, kinds, textAt } from "./adapter-helpers";

const py = (source: string, path = "a.py") => extract(source, path);

describe("R1: registro", () => {
  it("cubre `.py` y `.pyi` con la gramática `python`", () => {
    const adapter = languageAdapters.find(({ id }) => id === "python");
    expect([adapter?.label, adapter?.extensions]).toEqual(["Python", ["py", "pyi"]]);
    for (const path of ["a.py", "a/b.pyi", "A.PY"]) {
      expect(adapterFor(path).id).toBe("python");
      expect(adapterFor(path).grammarFor(path)).toBe("python");
    }
  });

  it("no resuelve imports ni saca referencias todavía", async () => {
    const result = await py("import os\nfrom .x import y\nclass A(B):\n    def m(self): f()\n");
    expect([result.imports, result.references, result.endpoints]).toEqual([[], [], []]);
    const index = {
      has: () => true,
      isAnalyzed: () => true,
      configPaths: () => [],
      readConfig: () => null,
      modulesIn: () => [],
    };
    expect(adapterFor("a.py").resolveImport(".x", "a.py", index)).toEqual({ kind: "unresolved" });
  });
});

describe("R2: nombre y paquete del módulo", () => {
  const has = (...files: string[]) => {
    const set = new Set(files);
    return (path: string) => set.has(path);
  };
  const named = async (path: string, ...files: string[]) => {
    const { module } = await extract("", path, { aborted: false }, has(...files));
    return [module.name, module.namespace];
  };

  it("se llama como el archivo y su paquete son las carpetas con `__init__.py`", async () => {
    expect(await named("app/api/users.py", "app/__init__.py", "app/api/__init__.py")).toEqual([
      "users",
      "app.api",
    ]);
  });

  it("la cadena se corta en la primera carpeta sin `__init__.py`", async () => {
    expect(await named("src/app/api/users.py", "src/app/api/__init__.py")).toEqual([
      "users",
      "api",
    ]);
    expect(await named("app/api/users.py", "app/__init__.py")).toEqual(["users", null]);
  });

  it("un `__init__.py` se llama como su carpeta", async () => {
    expect(await named("app/api/__init__.py", "app/__init__.py", "app/api/__init__.py")).toEqual([
      "api",
      "app.api",
    ]);
    expect(await named("__init__.py", "__init__.py")).toEqual(["__init__", null]);
  });

  it("sin carpetas o sin saber qué hay, `null`", async () => {
    expect(await named("a.py")).toEqual(["a", null]);
    expect((await py("", "app/a.py")).module.namespace).toBeNull();
  });
});

describe("R3: qué es un símbolo", () => {
  it("funciones y lambdas de primer nivel", async () => {
    const result = await py("def f(): pass\nasync def g(): pass\nh = lambda x: x\n");
    expect(kinds(result)).toEqual(["function f", "function g", "function h"]);
    expect(find(result, "h").callable?.parameters.map(({ name }) => name)).toEqual(["x"]);
    expect(find(result, "h").signature).toBe("h = lambda x");
  });

  it.each([
    ["class A: pass", "class"],
    ["class A(Base): pass", "class"],
    ["class A(Enum): pass", "enum"],
    ["class A(enum.IntEnum): pass", "enum"],
    ["class A(str, StrEnum): pass", "enum"],
    ["class A(Flag): pass", "enum"],
    ["class A(enum.IntFlag): pass", "enum"],
    ["class A(Protocol): pass", "interface"],
    ["class A(typing.Protocol[T]): pass", "interface"],
    ["class A(Generic[T]): pass", "class"],
    ["class A(metaclass=Enum): pass", "class"],
  ])("%s es `%s`", async (source, kind) => {
    expect(kinds(await py(source))).toEqual([`${kind} A`]);
  });

  it("los `def` de una clase son métodos y `__init__`, el constructor", async () => {
    const result = await py(
      "class A:\n    def __init__(self): pass\n    def m(self): pass\n    async def n(self): pass\n",
    );
    expect(kinds(result)).toEqual([
      "class A",
      "constructor A.__init__",
      "method A.m",
      "method A.n",
    ]);
  });

  it("una propiedad con su `setter` y su `deleter` sale una vez", async () => {
    const source = `class A:
    @property
    def x(self) -> int:
        return 1

    @x.setter
    def x(self, value: int) -> None:
        pass

    @x.deleter
    def x(self):
        pass

    @functools.cached_property
    def y(self): pass
`;
    const result = await py(source);
    expect(kinds(result)).toEqual(["class A", "property A.x", "property A.y"]);
    const x = find(result, "A.x");
    expect([x.valueType, x.callable, x.decorators]).toEqual([{ text: "int" }, null, ["property"]]);
    expect(x.signature).toBe("def x(self) -> int");
  });

  it("los campos del cuerpo de una clase y los valores de un enum", async () => {
    const result = await py(
      "class A:\n    x: int\n    y = 2\n    z: str = 'a'\n" +
        "class B(Enum):\n    _ignore_ = []\n    RED = 1\n    GREEN, BLUE = 2, 3\n    note: str\n",
    );
    expect(kinds(result)).toEqual([
      "class A",
      "field A.x",
      "field A.y",
      "field A.z",
      "enum B",
      "field B._ignore_",
      "enum-member B.RED",
      "enum-member B.GREEN",
      "enum-member B.BLUE",
      "field B.note",
    ]);
    expect(find(result, "A.z").signature).toBe("z: str");
    expect(find(result, "A.z").valueType).toEqual({ text: "str" });
    expect(find(result, "B.RED").signature).toBe("RED");
  });

  it("los `self.x` de `__init__` que no están ya en el cuerpo", async () => {
    const source = `class A:
    x: int

    def __init__(me, other):
        me.x = 1
        me.y = 2
        me.z: list[int] = []
        if other:
            me.w, me.v = 1, 2
        me.y += 1
        other.no = 1
        me.deep.no = 1
        me.items[0] = 1
        me.m = None

        def inner():
            me.hidden = 1

    def m(me):
        me.never = 1
`;
    const result = await py(source);
    expect(kinds(result)).toEqual([
      "class A",
      "field A.x",
      "constructor A.__init__",
      "field A.y",
      "field A.z",
      "field A.w",
      "field A.v",
      "method A.m",
    ]);
    const z = find(result, "A.z");
    expect([z.signature, z.valueType]).toEqual(["me.z: list[int]", { text: "list[int]" }]);
    expect(textAt(source, z.nameSpan)).toBe("z");
    expect(z.parentId).toBe(find(result, "A").id);
  });

  it("constantes y variables de primer nivel", async () => {
    const result = await py(
      "MAX = 1\nAPI_V2: int = 2\nx: Final = 3\ny: typing.Final[int] = 4\nz = 5\nMixed = 6\n_ = 7\n" +
        "a: int\n",
    );
    expect(kinds(result)).toEqual([
      "constant MAX",
      "constant API_V2",
      "constant x",
      "constant y",
      "variable z",
      "variable Mixed",
      "variable _",
      "variable a",
    ]);
    expect(find(result, "y").signature).toBe("y: typing.Final[int]");
    expect(find(result, "MAX").signature).toBe("MAX");
  });

  it("los alias de tipo", async () => {
    const source =
      'type A = int\ntype B[T] = list[T]\nC: TypeAlias = "int"\nD = NewType("D", int)\n' +
      'E = typing.TypeVar("E")\nf = make("f")\n';
    const result = await py(source);
    expect(kinds(result)).toEqual([
      "type-alias A",
      "type-alias B",
      "type-alias C",
      "type-alias D",
      "type-alias E",
      "variable f",
    ]);
    expect(find(result, "B").typeParameters).toEqual(["T"]);
    expect(find(result, "B").valueType).toEqual({ text: "list[T]" });
    expect(find(result, "B").signature).toBe("type B[T] = list[T]");
    expect(find(result, "C").signature).toBe('C: TypeAlias = "int"');
    expect(find(result, "D").signature).toBe('D = NewType("D", int)');
    expect(find(result, "D").valueType).toEqual({ text: 'NewType("D", int)' });
  });

  it("asignar a un atributo o a un índice no declara nada", async () => {
    expect(kinds(await py("a.b = 1\nc[0] = 2\nd += 3\n"))).toEqual([]);
  });
});

describe("R4: lo que está en un bloque de primer nivel", () => {
  it("`if`, `try` y `with` cuentan", async () => {
    const source = `if TYPE_CHECKING:
    a = 1
elif x:
    b = 2
else:
    c = 3
try:
    d = 4
except ImportError:
    def e(): pass
else:
    f = 6
finally:
    g = 7
with x:
    if y:
        class H: pass
`;
    expect(kinds(await py(source))).toEqual([
      "variable a",
      "variable b",
      "variable c",
      "variable d",
      "function e",
      "variable f",
      "variable g",
      "class H",
    ]);
  });

  it.each(['__name__ == "__main__"', "'__main__' == __name__", '(__name__ == "__main__")'])(
    "lo de `if %s` no cuenta, pero su `else` sí",
    async (condition) => {
      const source = `if ${condition}:\n    a = 1\n    def f(): pass\nelse:\n    b = 2\n`;
      expect(kinds(await py(source))).toEqual(["variable b"]);
    },
  );

  it("lo de dentro de una función o de un bucle no cuenta", async () => {
    const source =
      "def f():\n    x = 1\n    def g(): pass\n    class H: pass\nfor i in y:\n    z = 1\n" +
      "while y:\n    def w(): pass\nmatch y:\n    case 1:\n        v = 1\n";
    expect(kinds(await py(source))).toEqual(["function f"]);
  });

  it("en el cuerpo de una clase, también los de sus bloques", async () => {
    const source = "class A:\n    if x:\n        def m(self): pass\n    try:\n        y = 1\n";
    expect(kinds(await py(`${source}    except E:\n        pass\n`))).toEqual([
      "class A",
      "method A.m",
      "field A.y",
    ]);
  });
});

describe("R5: sobrecargas y variables repetidas", () => {
  it("`@overload` da un símbolo por firma", async () => {
    const source =
      "@overload\ndef f(a: int) -> int: ...\n@overload\ndef f(a: str) -> str: ...\n" +
      "def f(a): return a\n";
    const result = await py(source);
    expect(result.symbols.map(({ id }) => id)).toEqual(["s:a.py#f~0", "s:a.py#f~1", "s:a.py#f~2"]);
  });

  it("una variable asignada varias veces sale una vez", async () => {
    const result = await py(
      "x = 1\nx = 2\nif y:\n    x = 3\nclass A:\n    z = 1\n    z = 2\n" +
        "def f(): pass\nf = deco(f)\n",
    );
    expect(kinds(result)).toEqual(["variable x", "class A", "field A.z", "function f"]);
  });

  it("y se queda con el comentario que tenga", async () => {
    const result = await py('x = None\nx = 2\n"""El dos."""\n');
    expect(find(result, "x").doc?.summary).toBe("El dos.");
  });
});
