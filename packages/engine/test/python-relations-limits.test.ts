// Python (3.2): topes, círculos y tiempo (R19).
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type FileExtraction, linkProject } from "../src";
import { extract } from "./adapter-helpers";
import { endpointLine } from "./endpoints-format";
import { readFolder } from "./fixture-files";
import { link, prepare, relationLine } from "./linking-helpers";

const MB = 1_048_576;
const py = (source: string) => extract(source, "a.py");
/** La 3.2 no fija tiempos: estos son holgados para no fallar con la máquina ocupada, y en CI el triple. */
const limit = (milliseconds: number) => (process.env.CI ? 3 : 1) * milliseconds;

const limits = (result: FileExtraction) =>
  result.diagnostics
    .filter(({ code }) => code === "limit-reached")
    .map(({ params }) => params.limit);

const lines = (count: number, line: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => line(i)).join("\n");

const fill = (unit: (i: number) => string, budget = MB) => {
  const parts: string[] = [];
  for (let i = 0, size = 0; ; i += 1) {
    const part = unit(i);
    size += part.length;
    if (size > budget) return parts.join("");
    parts.push(part);
  }
};

const FAST = "from fastapi import FastAPI\napp = FastAPI()\n";
const route = (i: number) => `@app.get("/r${i}")\ndef f${i}():\n    pass`;

describe("topes: en el límite y uno más", () => {
  it("10.000 referencias e imports", async () => {
    const calls = (count: number) => lines(count, (i) => `f${i}()`);
    const fits = await py(`import os\n${calls(9_999)}`);
    expect(fits.imports.length + fits.references.length).toBe(10_000);
    expect(limits(fits)).toEqual([]);

    const over = await py(`import os\n${calls(10_000)}`);
    expect(over.imports.length + over.references.length).toBe(10_000);
    expect(limits(over)).toEqual(["references"]);
  });

  it("10.000 nombres importados", async () => {
    const names = (count: number) =>
      `from a import ${lines(count, (i) => `n${i},`).replaceAll("\n", "")}`;
    expect(limits(await py(`${names(10_000)}\n`.replace(/,\n$/, "\n")))).toEqual([]);
    expect(limits(await py(`${names(10_001)}\n`.replace(/,\n$/, "\n")))).toEqual(["references"]);
  });

  it("1.000 endpoints por archivo", async () => {
    const fits = await py(`${FAST}${lines(1_000, route)}\n`);
    expect(fits.endpoints).toHaveLength(1_000);
    expect(limits(fits)).toEqual([]);

    const over = await py(`${FAST}${lines(1_001, route)}\n`);
    expect(over.endpoints).toHaveLength(1_000);
    expect(limits(over)).toEqual(["endpoints"]);
  });

  it("1.000 montajes por archivo", async () => {
    const mounts = (count: number) =>
      `${FAST}from b import r\n${lines(count, () => "app.include_router(r)")}\n`;
    expect(limits(await py(mounts(1_000)))).toEqual([]);
    const over = await py(mounts(1_001));
    expect(over.mounts).toHaveLength(1_000);
    expect(limits(over)).toEqual(["endpoints"]);
  });

  it("100 prefijos por enrutador", async () => {
    const main = (count: number) => ({
      "main.py": `${FAST}from fastapi import APIRouter\nr = APIRouter()\n${lines(count, (i) => `app.include_router(r, prefix="/p${i}")`)}\n\n@r.get("/x")\ndef x():\n    pass\n`,
    });
    expect((await link(main(100))).endpoints).toHaveLength(100);
    expect((await link(main(101))).endpoints).toHaveLength(100);
  });
});

describe("círculos", () => {
  it("`from x import *` en círculo, y un paquete que se incluye a sí mismo", async () => {
    const files = {
      "a.py": "from b import *\n\ndef fa():\n    fb()\n    nothing()\n",
      "b.py": "from a import *\nfrom c import *\n\ndef fb():\n    fa()\n",
      "c.py": "from a import *\n",
      "p/__init__.py": "from . import *\nfrom p import *\n\ndef g():\n    g()\n    missing()\n",
      "main.py": "from c import *\nfrom p import *\n\ndef f():\n    fa()\n    g()\n    gone()\n",
    };
    const { relations } = await link(files);
    expect(
      relations
        .filter(({ kind }) => kind === "calls")
        .map(relationLine)
        .sort(),
    ).toEqual([
      "a.py#fa calls b.py#fb",
      "b.py#fb calls a.py#fa",
      "main.py#f calls a.py#fa",
      "main.py#f calls p/__init__.py#g",
      "p/__init__.py#g calls p/__init__.py#g",
    ]);
  });

  it("`include()` en círculo y herencia en círculo", async () => {
    const urls = (other: string) =>
      `from django.urls import include, path\nimport views\nurlpatterns = [path("x/", include("${other}")), path("v/", views.v)]\n`;
    const files = {
      "a.py": urls("b"),
      "b.py": urls("a"),
      "views.py": "def v(request):\n    pass\n",
      "h.py":
        "class A(B):\n    def f(self):\n        self.gone()\n        super().gone()\n\nclass B(A):\n    pass\n",
    };
    const { endpoints, relations } = await link(files);
    // En un círculo no se sabe dónde acaba el prefijo: las dos quedan dudosas, y no se repiten.
    expect(endpoints.map(endpointLine)).toEqual(["ANY /x/v views.py#v ?", "ANY /v views.py#v ?"]);
    expect(
      relations
        .filter(({ kind }) => kind !== "imports")
        .map(relationLine)
        .sort(),
    ).toEqual(["h.py#A extends h.py#B", "h.py#B extends h.py#A"]);
  });
});

const HOSTILE: [string, () => string][] = [
  ["llamadas distintas", () => fill((i) => `f${i}()\n`)],
  ["la misma llamada", () => fill(() => "f()\n")],
  ["una cadena de atributos sin fin", () => `a${".a".repeat(MB / 2 - 2)}()`],
  ["llamadas sobre llamadas", () => `a${"()".repeat(MB / 2 - 1)}`],
  ["llamadas unas dentro de otras", () => `${"f(".repeat(MB / 3)}${")".repeat(MB / 3)}`],
  ["lambdas unas dentro de otras", () => `x = ${"lambda: ".repeat(MB / 9)}a()`],
  [
    "comprensiones unas dentro de otras",
    () => `${"[a(x) for x in ".repeat(MB / 20)}y${"]".repeat(MB / 20)}`,
  ],
  ["una unión sin fin", () => `def f(x: ${"A | ".repeat(MB / 5)}A):\n    x.g()\n`],
  ["asignaciones encadenadas", () => `${"a = ".repeat(MB / 5)}B()`],
  ["un import con miles de nombres", () => `import ${"a, ".repeat(MB / 4)}a`],
  [
    "el mismo nombre importado arriba y dentro",
    () =>
      `${lines(5_000, (i) => `from m${i} import a`)}\ndef f():\n${lines(5_000, (i) => `    from n${i} import a`)}\n`,
  ],
  [
    "miles de `self.x = y` y de `self.x.f()`",
    () =>
      `class A:\n    def f(self, y: B):\n${lines(20_000, () => "        self.x = y")}\n${lines(20_000, (i) => `        self.x.f${i}()`)}\n`,
  ],
  [
    "`import a.b` y miles de rutas de algo que no está",
    () =>
      `${lines(9_000, (i) => `import p.m${i}`)}\n${fill((i) => `@q.r.get("/a")\ndef f${i}():pass\n`, MB - 200_000)}`,
  ],
  ["rutas", () => `${FAST}${fill((i) => `@app.get("/r")\ndef f${i}():pass\n`, MB - 100)}`],
  [
    "una ruta con miles de sumas",
    () => `${FAST}@app.get(${'"/a" + '.repeat(MB / 8)}"/b")\ndef f():\n    pass\n`,
  ],
  [
    "una ruta con miles de llaves",
    () => `${FAST}@app.get("/${"{".repeat(MB - 100)}")\ndef f():\n    pass\n`,
  ],
  [
    "una ruta con miles de `<`",
    () => `${FAST}@app.get("/${"<a".repeat(MB / 3)}")\ndef f():\n    pass\n`,
  ],
  [
    "una expresión regular sin cerrar",
    () =>
      `from django.urls import path, re_path\nurlpatterns = [${'re_path(r"^(?P<a>((((((((((", v),'.repeat(20_000)}]\n`,
  ],
  [
    "miles de constantes que se nombran",
    () => lines(20_000, (i) => `a${i} = a${i + 1} + a${i + 1} + "/x"`),
  ],
  [
    "listas de rutas unas dentro de otras",
    () =>
      `from django.urls import path, include\nurlpatterns = [${'path("a/", include(['.repeat(2_000)}${"]))".repeat(2_000)}]\n`,
  ],
];

describe("archivos hostiles de 1 MB: terminan", () => {
  it.each(HOSTILE)(
    "%s",
    async (_, source) => {
      const text = source();
      expect(text.length).toBeLessThanOrEqual(MB * 1.01);
      const start = performance.now();
      const result = await py(text);
      expect(performance.now() - start).toBeLessThan(limit(5_000));
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(50 * MB);
    },
    30_000,
  );
});

describe("enlazar cadenas largas: termina", () => {
  it.each([
    [
      "herencia de 3.000 clases",
      () => ({
        "a.py": `class C0:\n    def f(self):\n        pass\n\n${lines(3_000, (i) => `class C${i + 1}(C${i}):\n    def g${i}(self):\n        self.f()\n        super().gone()\n`)}`,
      }),
    ],
    [
      "300 módulos que se lo pasan todo en círculo",
      () =>
        Object.fromEntries(
          Array.from({ length: 300 }, (_, i) => [
            `m${i}.py`,
            `from m${(i + 1) % 300} import *\n\ndef f${i}():\n    f${(i + 150) % 300}()\n    nothing${i}()\n`,
          ]),
        ),
    ],
  ])(
    "%s",
    async (_, files) => {
      const input = await prepare(files());
      const start = performance.now();
      linkProject(input);
      expect(performance.now() - start).toBeLessThan(limit(5_000));
    },
    60_000,
  );
});

describe("el orden de los archivos no cambia nada", () => {
  it.each(["py-workspace", "py-api"])(
    "%s",
    async (project) => {
      const input = await prepare(readFolder(`projects/${project}`));
      const described = (files: typeof input) => {
        const { relations, endpoints, diagnostics } = linkProject(files);
        return [
          relations.map(relationLine).sort(),
          endpoints.map(endpointLine).sort(),
          diagnostics.map((diagnostic) => JSON.stringify(diagnostic)).sort(),
        ];
      };
      const expected = described(input);
      await fc.assert(
        fc.property(
          fc.shuffledSubarray([...input.extractions], { minLength: input.extractions.length }),
          fc.shuffledSubarray([...input.files], { minLength: input.files.length }),
          (extractions, files) => {
            expect(described({ ...input, extractions, files })).toEqual(expected);
          },
        ),
        { numRuns: 50 },
      );
    },
    60_000,
  );
});
