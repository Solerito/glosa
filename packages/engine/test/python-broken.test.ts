// Python (3.1): código roto y casos límite (R17).
import { describe, expect, it } from "vitest";
import { extract, find, kinds, textAt } from "./adapter-helpers";
import { readFolder } from "./fixture-files";

const py = (source: string) => extract(source, "a.py");

const syntax = async (source: string) => {
  const result = await py(source);
  const found = result.diagnostics.find(({ code }) => code === "syntax-error");
  return {
    kinds: kinds(result),
    count: found?.params.count ?? 0,
    line: found?.at?.span?.startLine ?? null,
  };
};

describe("casos límite", () => {
  it.each(["", "\uFEFF", "# nada\n\n# más\n", "\uFEFF# x\r\n", "pass\n", "import os\n"])(
    "%j da un módulo sin símbolos ni diagnósticos",
    async (source) => {
      const result = await py(source);
      expect([result.symbols, result.diagnostics, result.module.doc]).toEqual([[], [], null]);
    },
  );

  it("`...` y `pass` salen sin documentación", async () => {
    const result = await py("class A: ...\nclass B:\n    pass\ndef f(): ...\n");
    expect(kinds(result)).toEqual(["class A", "class B", "function f"]);
    expect(result.symbols.map(({ doc }) => doc)).toEqual([null, null, null]);
    expect(result.diagnostics).toEqual([]);
  });

  it.each([
    "@dataclass\nclass A:\n    x: int\n    y: str = ''\n",
    "class A(NamedTuple):\n    x: int\n    y: str = ''\n",
    "class A(TypedDict, total=False):\n    x: int\n    y: str\n",
    "class A(BaseModel):\n    x: int = Field(1)\n    y: str\n",
  ])("%j es una clase con sus campos", async (source) => {
    expect(kinds(await py(source))).toEqual(["class A", "field A.x", "field A.y"]);
  });

  it("los nombres en Unicode, como están escritos", async () => {
    const source = "def año_😀(): pass\n";
    const broken = await py(source);
    const fine = await py("class Ñandú:\n    días: int\n    def αβ(self, ñ='😀'): pass\nZÚ = 1\n");
    expect(kinds(fine)).toEqual([
      "class Ñandú",
      "field Ñandú.días",
      "method Ñandú.αβ",
      "constant ZÚ",
    ]);
    // Un emoji no es un identificador: no se inventa la función.
    expect(broken.diagnostics.map(({ code }) => code)).toEqual(["syntax-error"]);
  });

  it("un `class A[T = int]` es un límite conocido de la gramática", async () => {
    expect(await syntax("class A[T = int]:\n    pass\ndef f(): pass\n")).toEqual({
      kinds: ["function f"],
      count: 1,
      line: 1,
    });
  });
});

describe("R17: Python 2 y sangrías", () => {
  it.each(['print "x"', "print >>sys.stderr, 'x'", "exec code", "raise E, 'msg'", "x = a <> b"])(
    "`%s` es un error de sintaxis",
    async (statement) => {
      expect(await syntax(`def f():\n    ${statement}\ndef g(): pass\n`)).toEqual({
        kinds: ["function f", "function g"],
        count: 1,
        line: 2,
      });
    },
  );

  it("lo de Python 3 que se le parece, no", async () => {
    const source =
      "print(x)\nprint (x), y\nprint()\nexec(code, ns)\nraise E('a') from b\nx = a != b\n";
    expect((await py(source)).diagnostics).toEqual([]);
  });

  it.each([
    ["def f():\n\tif x:\n        return 2\ndef g(): pass\n", ["function f", "function g"]],
    ["def f():\nreturn 1\ndef g(): pass\n", ["function f", "function g"]],
    ["class A:\n    pass\n  def n(self): pass\ndef g(): pass\n", ["class A", "function g"]],
    ["class A:\n\tdef m(self): pass\n    def n(self): pass\n", ["class A", "method A.m"]],
    ["def f(): pass\n    x = 1\n", ["function f"]],
    ["class A:\n    x = 1\n      y = 2\n    z = 3\n", ["class A", "field A.x", "field A.z"]],
  ])("%j da `syntax-error` sin inventar", async (source, expected) => {
    const result = await syntax(source);
    expect(result.count).toBeGreaterThan(0);
    expect(result.kinds).toEqual(expected);
  });

  it("mezclar tabuladores y espacios que no cambian el nivel se reconoce y se avisa", async () => {
    const result = await syntax("class A:\n\tdef m(self): pass\n        def n(self): pass\n");
    expect(result.kinds).toEqual(["class A", "method A.m", "method A.n"]);
    expect(result.count).toBe(1);
  });

  it.each([
    "if a:\n\tpass\nelse:\n\tpass\n",
    "def f():\n\tx = [\n  1,\n\t]\n\ty = 1 \\\n  + 2\n# fuera\n\t# dentro\n",
    "class A:\n    def m(self):\n        '''\nsin sangría\n  '''\n        return 1\n",
    "if a: b = 1\nwhile c: d(); e()\n",
    "def f():\n    pass\n\f\ndef g():\n    pass\n",
    "match x:\n    case 1:\n        pass\n    case _:\n        pass\n",
    "@a\n@b\nclass A:\n    @c\n    def m(self): pass\n",
  ])("%j está bien", async (source) => {
    expect((await py(source)).diagnostics).toEqual([]);
  });
});

describe("R19 y R20 de la 1.3", () => {
  it("una cabecera rota no sale y lo demás, sí", async () => {
    const result = await py("def broken(a, :\n    pass\n\nclass C:\n    def ok(self): pass\n");
    expect(kinds(result)).toEqual(["class C", "method C.ok"]);
    expect(result.diagnostics).toEqual([
      {
        severity: "warning",
        code: "syntax-error",
        params: { count: 1 },
        at: { path: "a.py", span: expect.objectContaining({ startLine: 1 }) },
      },
    ]);
  });

  it("un error en el cuerpo no esconde la función", async () => {
    const result = await py("def f(a):\n    x = (1,,\n    return x\n\ndef g(): pass\n");
    expect(kinds(result)).toContain("function f");
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["syntax-error"]);
  });

  it("un paréntesis sin cerrar deja ver lo que va detrás", async () => {
    const result = await syntax("x = (\ndef a(): pass\nclass B: pass\n");
    expect(result.kinds).toEqual(["function a", "class B"]);
  });

  it("de las marcas de conflicto salen las de antes y las de después", async () => {
    const source =
      "def a(): pass\n<<<<<<< HEAD\ndef b(): pass\n=======\ndef c(): pass\n>>>>>>> x\ndef d(): pass\n";
    const result = await syntax(source);
    expect(result.kinds).toEqual(["function a", "function b", "function c", "function d"]);
    expect(result.line).toBe(2);
  });

  it("nunca lanza, tampoco cortando o pegando en cualquier sitio", async () => {
    const source = readFolder("projects/py-basic")["inventory.py"] as string;
    const noise = ["", "(", "[", "{", '"""', "'", "\t", "\n  ", ":", "@", "\\", "def ", "class "];
    for (let at = 0; at < source.length; at += 7) {
      const extra = noise[at % noise.length] ?? "";
      const text = source.slice(0, at) + extra + source.slice(at + (at % 3));
      const result = await py(text);
      for (const { nameSpan, name } of result.symbols) expect(textAt(text, nameSpan)).toBe(name);
    }
  }, 60_000);

  it("`__proto__` y `constructor` son un nombre más", async () => {
    const result = await py("class constructor:\n    __proto__ = 1\n__proto__ = 2\n");
    expect(kinds(result)).toEqual([
      "class constructor",
      "field constructor.__proto__",
      "variable __proto__",
    ]);
    expect(find(result, "__proto__").visibility).toBe("public");
  });
});

// Los de `fixtures/broken`: de cada uno sale lo que la gramática reconoce, y el resto no se supone.
describe("los archivos rotos", () => {
  const broken = readFolder("broken");

  it.each([
    ["bad-encoding.py", ["constant NAME", "function still"], 0],
    ["conflict.py", ["function before", "constant LIMIT", "function after"], 1],
    ["empty.py", [], 0],
    [
      "mixed-indentation.py",
      ["function first", "class Box", "method Box.open", "function last"],
      1,
    ],
    [
      "python2.py",
      ["function before", "function greet", "class Old", "method Old.fail", "function after"],
      1,
    ],
    ["truncated.py", ["function first"], 1],
    ["unclosed-docstring.py", ["function before", "function broken"], 1],
    ["unclosed-paren.py", ["function before"], 1],
  ])("%s", async (file, expected, warnings) => {
    const result = await extract(broken[file] as string, file);
    expect(kinds(result)).toEqual(expected);
    expect(result.diagnostics.map(({ code }) => code)).toEqual(
      Array(warnings).fill("syntax-error"),
    );
  });
});
