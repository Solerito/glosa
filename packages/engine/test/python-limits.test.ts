// Python (3.1): topes y tiempo (R21 y R22 de la 1.3).
import { describe, expect, it } from "vitest";
import { analyzeProject, createCodeParser, type FileExtraction } from "../src";
import { extract } from "./adapter-helpers";
import { open, projectOf, request } from "./analyze-helpers";
import { nodeHost } from "./node-host";

const MB = 1_048_576;
const py = (source: string) => extract(source, "a.py");
/** Los de la especificación en local y el triple en CI. */
const limit = (milliseconds: number) => (process.env.CI ? 3 : 1) * milliseconds;

const limits = (result: FileExtraction) =>
  result.diagnostics
    .filter(({ code }) => code === "limit-reached")
    .map(({ params }) => params.limit);

const constants = (count: number) =>
  Array.from({ length: count }, (_, i) => `a${i} = 1`).join("\n");

const nested = (levels: number) =>
  Array.from({ length: levels }, (_, i) => `${"    ".repeat(i)}class C${i}:\n`).join("") +
  `${"    ".repeat(levels)}pass\n`;

describe("topes", () => {
  it("10.000 símbolos caben y uno más no", async () => {
    const fits = await py(constants(10_000));
    expect(fits.symbols).toHaveLength(10_000);
    expect(fits.diagnostics).toEqual([]);

    const over = await py(constants(10_001));
    expect(over.symbols).toHaveLength(10_000);
    expect(limits(over)).toEqual(["symbols"]);
  });

  it("32 niveles caben y el 33 no", async () => {
    const fits = await py(nested(32));
    expect(fits.symbols).toHaveLength(32);
    expect(limits(fits)).toEqual([]);

    const over = await py(nested(33));
    expect(over.symbols).toHaveLength(32);
    expect(limits(over)).toEqual(["depth"]);
  });

  it("un campo cuenta como un nivel", async () => {
    const source = `${nested(32).replace(/pass\n$/, "")}def __init__(self): self.x = 1\n`;
    expect(limits(await py(source))).toEqual(["depth"]);
  });
});

const fill = (unit: (i: number) => string, budget = MB) => {
  const parts: string[] = [];
  for (let i = 0, size = 0; ; i += 1) {
    const part = unit(i);
    size += part.length;
    if (size > budget) return parts.join("");
    parts.push(part);
  }
};
const around = (open: string, unit: (i: number) => string, close: string) =>
  `${open}${fill(unit, MB - open.length - close.length)}${close}`;

/** Lo que la especificación pide en 2 s. */
const DOCSTRINGS: [string, string][] = [
  ["un docstring de 1 MB", around('def f():\n    """', () => "palabra ", '"""\n')],
  ["10.000 `:param`", `def f():\n    """\n${"    :param a: x\n".repeat(10_000)}    """\n`],
  ["miles de líneas en blanco", around('def f():\n    """x', () => "\n", 'y"""\n')],
  [
    "miles de secciones",
    around('def f():\n    """\n', () => "    Args:\n        a: b\n", '    """\n'),
  ],
  ["miles de `>>>`", around('def f():\n    """\n', () => "    >>> a\n\n", '    """\n')],
  ["una línea de espacios", around('def f():\n    """:param', () => " ", 'x"""\n')],
  ["una cabecera sin fin", around('def f():\n    """Args:\n        a ', () => "(", '"""\n')],
  [
    "miles de parámetros documentados uno a uno",
    `def f(${fill((i) => `a${i},`, MB / 3)}):\n    """\n    Args:\n${fill(
      (i) => `        a${i} (int): x\n`,
      MB / 3,
    )}    """\n`,
  ],
];

describe("docstrings enormes: 2 s", () => {
  it.each(DOCSTRINGS)(
    "%s",
    async (_, source) => {
      expect(source.length).toBeLessThanOrEqual(MB);
      const start = performance.now();
      const result = await py(source);
      expect(performance.now() - start).toBeLessThan(limit(2_000));
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(50 * MB);
    },
    30_000,
  );
});

const HOSTILE: [string, string][] = [
  ["llaves", "{".repeat(MB)],
  ["paréntesis", `a = ${"(".repeat(MB / 4)}1${")".repeat(MB / 4)}`],
  ["if anidados", Array.from({ length: 1400 }, (_, i) => `${" ".repeat(i)}if x:\n`).join("")],
  ["miles de `elif`", around("if x:\n    a = 1\n", () => "elif x:\n    a = 1\n", "")],
  ["miles de `if` seguidos", fill((i) => `if x:\n    a${i} = 1\n`)],
  ["miles de variables", fill((i) => `a${i} = 1\n`)],
  ["la misma variable miles de veces", fill(() => "a = 1\n")],
  ["asignaciones encadenadas", around("", () => "a=", "1\n")],
  ["asignaciones encadenadas distintas", around("", (i) => `a${i}=`, "TypeVar('T')\n")],
  ["un patrón con miles de nombres", around("", (i) => `a${i},`, "z = x\n")],
  [
    "un patrón con un comentario enorme dentro",
    around(`${"a,".repeat(5_000)}z = x  #`, () => " ", "\n"),
  ],
  ["miles de métodos", around("class A:\n", (i) => `    def m${i}(self): pass\n`, "")],
  [
    "miles de `self`",
    around("class A:\n    def __init__(self):\n", (i) => `        self.a${i} = 1\n`, ""),
  ],
  [
    "miles de propiedades",
    around("class A:\n", () => "    @x.setter\n    def x(self, v): pass\n", ""),
  ],
  ["miles de decoradores", around("", () => "@a\n", "def f(): pass\n")],
  ["miles de parámetros", around("def f(", (i) => `a${i},`, "): pass\n")],
  ["miles de `raise`", around("def f():\n", () => "    raise A()\n", "")],
  // Aquí caben pocos: la gramática los relee enteros en cada uno (abajo).
  ["miles de comentarios", `class A:\n${"    # x\n".repeat(4_000)}    pass\n`],
  ["miles de continuaciones", `def f(a, ${"\\\n".repeat(4_000)}b): pass\n`],
  ["miles de `__all__` sin leer", around("", () => "if x:\n    del y, __all__\n", "")],
  ["miles de `__all__` de solo leer", around("", () => "__all__.count(1)\n", "")],
  ["miles de `__all__`", around('__all__ = ["a"]\n', (i) => `__all__.append("a${i}")\n`, "")],
  ["miles de imports", fill((i) => `from .m import a${i}\n`)],
  ["miles de errores", fill(() => 'print "x"\n')],
  ["cadenas sin cerrar", fill(() => '"""\n\'\n')],
  ["miles de `def` sin cerrar", fill(() => "def f(\n")],
  ["sangrías que no casan", fill((i) => `${" ".repeat(i % 7)}x${i} = 1\n`)],
  ["nombres larguísimos", fill((i) => `${"a".repeat(20_000)}${i % 10}${i} = 1\n`)],
  [
    "una clase de nombre enorme con miles de métodos",
    around(`class ${"A".repeat(MB / 2)}:\n`, (i) => `    def m${i}(self): pass\n`, ""),
  ],
];

describe("1 MB hostil", () => {
  it.each(HOSTILE)(
    "%s: termina, no desborda y no pasa de 50 MB",
    async (_, source) => {
      expect(source.length).toBeLessThanOrEqual(MB);
      const start = performance.now();
      const result = await py(source);
      expect(performance.now() - start).toBeLessThan(limit(10_000));
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(50 * MB);
    },
    60_000,
  );
});

// La gramática de Python es cuadrática con ellos: lo que corta es el límite por archivo.
describe("1 MB de comentarios o de continuaciones seguidas", () => {
  it.each([
    ["comentarios", around("class A:\n", () => "    # x\n", "    pass\n")],
    ["continuaciones", around("def f(a, ", () => "\\\n", "b): pass\n")],
  ])(
    "%s: el límite de tiempo lo corta",
    async (_, source) => {
      const start = performance.now();
      const result = await createCodeParser(nodeHost).parse(
        {
          source,
          grammar: "python",
          timeLimitMs: 2_000,
          signal: { aborted: false },
          now: () => performance.now(),
        },
        () => null,
      );
      expect(result.status).toBe("timeout");
      expect(performance.now() - start).toBeLessThan(limit(10_000));
    },
    60_000,
  );
});

// Por el recorrido entero y con reloj: el ayudante de arriba lo tiene parado, y ahí no corta nada.
it("muchas líneas con `\\` seguidas: el límite por archivo las corta", async () => {
  const source = "\\\n".repeat(65_536);
  const start = performance.now();
  const { model } = await analyzeProject(
    request(await open({ "a.py": source }), { now: () => performance.now() }),
  ).then((result) => projectOf(result));
  expect(model.files[0]?.status).toEqual({ kind: "failed", reason: "timeout" });
  expect(performance.now() - start).toBeLessThan(limit(10_000));
}, 60_000);

it("cancelado, no saca nada más", async () => {
  const result = await extract("x = 1\ny = 2\n", "a.py", { aborted: true });
  expect(result.symbols).toEqual([]);
});
