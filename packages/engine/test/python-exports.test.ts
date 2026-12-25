// Python (3.1): público y exportado (R10 y R11).
import { describe, expect, it } from "vitest";
import type { FileExtraction } from "../src";
import { extract, find } from "./adapter-helpers";
import { analyze } from "./analyze-helpers";

const py = (source: string, path = "a.py") => extract(source, path);

const seen = (result: FileExtraction) =>
  result.symbols.map(
    ({ qualifiedName, visibility, exported }) =>
      `${qualifiedName} ${visibility}${exported ? " exported" : ""}`,
  );

/** `nombre`, o `nombre from .x`; `-` si no apunta a ningún símbolo. */
const exportsOf = (result: FileExtraction) => {
  const names = new Map(result.symbols.map(({ id, qualifiedName }) => [id, qualifiedName]));
  return result.module.exports.map(({ name, symbolId, from }) => {
    const target = symbolId === null ? "-" : names.get(symbolId);
    return from === null ? `${name} ${target}` : `${name} ${target} ${from}`;
  });
};

describe("R10: visibilidad", () => {
  const source = `def f(): pass
def _g(): pass
def __h__(): pass
class A:
    x = 1
    _y = 2
    def __init__(self): pass
    def __z(self): pass
class _B:
    w = 1
`;

  it("`_` es privado y `__x__`, público", async () => {
    expect(seen(await py(source))).toEqual([
      "f public exported",
      "_g private",
      "__h__ public",
      "A public exported",
      "A.x public exported",
      "A._y private",
      "A.__init__ public exported",
      "A.__z private",
      "_B private",
      "_B.w public",
    ]);
  });

  it.each(["_a.py", "pkg/_internal/a.py", "_vendor/x/a.py", "a/_b.pyi"])(
    "en %s lo público es interno",
    async (path) => {
      const result = await py("def f(): pass\ndef _g(): pass\n", path);
      expect(seen(result)).toEqual(["f internal", "_g private"]);
      expect(result.module.exports).toEqual([]);
    },
  );

  it.each(["__init__.py", "a/__main__.py", "__pkg__/a.py"])(
    "%s no es un módulo privado",
    async (path) => {
      expect(seen(await py("def f(): pass\n", path))).toEqual(["f public exported"]);
    },
  );
});

describe("R11: con `__all__`", () => {
  it("se exporta lo que dice, aunque empiece por `_`, y en su orden", async () => {
    const result = await py(
      '__all__ = ["_b", "a"]\ndef a(): pass\ndef _b(): pass\ndef c(): pass\n',
    );
    expect(exportsOf(result)).toEqual(["_b _b", "a a"]);
    expect(seen(result)).toEqual([
      "__all__ public",
      "a public exported",
      "_b private exported",
      "c public",
    ]);
  });

  it("admite tupla, `+=`, `append` y `extend` con literales", async () => {
    const source =
      '__all__: list[str] = ("a",)\n__all__ += ["b"]\n__all__.append("c")\n' +
      "__all__.extend(('d', 'e'))\nif x:\n    __all__ += ['f']\n";
    const result = await py(source);
    expect(result.module.exports.map(({ name }) => name)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("lo que no está sale sin símbolo, y lo importado con su `from`", async () => {
    const result = await py('from os import path as p\n__all__ = ["p", "nada"]\n');
    expect(exportsOf(result)).toEqual(["p - os", "nada -"]);
  });

  it("los miembros de una clase exportada se exportan si son públicos", async () => {
    const result = await py(
      '__all__ = ["A"]\nclass A:\n    def m(self): pass\n    def _n(self): pass\n' +
        "class B:\n    def m(self): pass\n",
    );
    expect(seen(result)).toEqual([
      "__all__ public",
      "A public exported",
      "A.m public exported",
      "A._n private",
      "B public",
      "B.m public",
    ]);
  });

  it("con sobrecargas apunta a la primera y todas van exportadas", async () => {
    const result = await py('__all__ = ["f"]\ndef f(a: int): pass\ndef f(a: str): pass\n');
    expect(result.module.exports).toEqual([{ name: "f", symbolId: "s:a.py#f~0", from: null }]);
    expect(result.symbols.slice(1).map((s) => s.exported)).toEqual([true, true]);
  });

  it.each([
    "__all__ = otro.__all__",
    '__all__ = ["a"] + otro',
    "__all__ = [a, b]",
    "__all__ = [f'{a}']",
    '__all__ = ["a"]\n__all__ += otro.__all__',
    '__all__ = ["a"]\n__all__.append(x)',
    '__all__ = ["a"]\n__all__.extend(x)',
    '__all__ = ["a"]\n__all__.remove("a")',
    '__all__ += ["a"]',
    '__all__.append("a")',
  ])("si no se entiende, como si no hubiera: %j", async (all) => {
    const result = await py(`${all}\ndef a(): pass\ndef b(): pass\ndef _c(): pass\n`);
    const names = result.module.exports.map(({ name }) => name);
    expect(names.filter((name) => name !== "__all__")).toEqual(["a", "b"]);
  });
});

describe("R11: sin `__all__`", () => {
  it("lo que empieza por `_` no, tampoco `__x__`, como hace `import *`", async () => {
    const source = `__version__ = "1"\n__author__ = "Ada"\n__all__ = otro.__all__\ndef __getattr__(name): pass\ndef f(): pass\n`;
    const result = await py(source);
    expect(exportsOf(result)).toEqual(["f f"]);
    expect(result.symbols.filter((symbol) => symbol.exported).map(({ name }) => name)).toEqual([
      "f",
    ]);
  });

  it("y por eso no cuentan en la cobertura", async () => {
    const { model } = await analyze({ "a.py": '__version__ = "1"\n__all__ = []\nX = 1\n' });
    expect(model.coverage.total).toBe(0);
    const other = await analyze({ "a.py": '__version__ = "1"\nX = 1\n' });
    expect(other.model.coverage.total).toBe(1);
  });

  it("con `__all__`, sale lo que diga, también `__x__`", async () => {
    const result = await py('__version__ = "1"\n__all__ = ["__version__"]\n');
    expect(exportsOf(result)).toEqual(["__version__ __version__"]);
  });

  it("lo público de primer nivel declarado en el archivo", async () => {
    const result = await py("from os import path\nA = 1\n_b = 2\ndef c(): pass\n");
    expect(exportsOf(result)).toEqual(["A A", "c c"]);
  });

  it("en un `__init__.py`, además, lo importado con `from .x import y`", async () => {
    const source = `from .x import y, _z, w as v, __version__
from . import sub
from ..up.other import t
from abs.pkg import no
import os
from .star import *
if TYPE_CHECKING:
    from .types import T

def own(): pass
try:
    from .fast import speed
except ImportError:
    speed = None
`;
    expect(exportsOf(await py(source, "pkg/__init__.py"))).toEqual([
      "y - .x",
      "v - .x",
      "sub - .",
      "t - ..up.other",
      "* - .star",
      "T - .types",
      "own own",
      "speed speed",
    ]);
    expect(exportsOf(await py(source, "pkg/a.py"))).toEqual(["own own", "speed speed"]);
  });
});

describe("exportado y sin `__all__` en un `.pyi`", () => {
  it("salen sus símbolos como en cualquier archivo", async () => {
    const result = await py("class A:\n    def m(self) -> int: ...\n", "a.pyi");
    expect(seen(result)).toEqual(["A public exported", "A.m public exported"]);
    expect(find(result, "A.m").callable?.returnType).toEqual({ text: "int" });
  });
});

describe("R11: `__all__` tocado de otras formas", () => {
  const names = async (all: string) => {
    const source = `${all}\ndef a(): pass\ndef b(): pass\ndef c(): pass\n`;
    const result = await py(source);
    return result.module.exports.map(({ name }) => name).filter((name) => !/^(add|x)$/.test(name));
  };

  it.each([
    '__all__ = ["b", "a"]\n__all__.sort()',
    '__all__ = ["b", "a"]\n__all__.reverse()',
    '__all__ = ["b", "a"]\nprint(__all__.index("a"), len(__all__))',
    '__all__ = "b", "a"',
    '__all__ = []\n__all__ += "b", "a"',
    'if x:\n    __all__ = ["b", "a"]',
  ])("se sigue entendiendo: %j", async (all) => {
    expect((await names(all)).sort()).toEqual(["a", "b"]);
  });

  it.each([
    '__all__ = ["a"]\nwhile x:\n    __all__.append("b")',
    '__all__ = ["a"]\nfor n in NAMES:\n    __all__ += [n]',
    '__all__ = ["a"]\ndef add():\n    __all__.append("z")',
    '__all__ = ["a"]\ndef add():\n    global __all__\n    __all__ = ["z"]',
    '__all__ = ["a"]\n__all__[0] = "b"',
    '__all__ = ["a"]\ndel __all__[0]',
    '__all__ = ["a"]\nx, __all__ = y',
    'try:\n    __all__ = ["a"]\nexcept ImportError:\n    __all__ = []',
    'if x:\n    __all__ = ["a"]\nelse:\n    __all__ = ["b"]',
    '__all__ = ["a"]\nif x:\n    __all__ = ["b"]',
  ])("no se entiende, y sale lo público: %j", async (all) => {
    expect(await names(all)).toEqual(["a", "b", "c"]);
  });
});
