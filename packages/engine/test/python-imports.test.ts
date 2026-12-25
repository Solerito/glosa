// Python (3.2): qué importa un archivo y a qué apunta (R1 a R6).
import { describe, expect, it } from "vitest";
import { extract } from "./adapter-helpers";
import { link, relationLine } from "./linking-helpers";
import { indexOf, resolved } from "./resolve-helpers";

/** Cada import en una línea: `especificador nombres…`. */
async function written(source: string, path = "a.py"): Promise<string[]> {
  const { imports } = await extract(source, path);
  return imports.map(({ specifier, names, typeOnly }) =>
    [
      specifier,
      ...names.map(({ imported, local, submodule }) =>
        [imported, local, ...(submodule === undefined ? [] : [`(${submodule})`])].join(" "),
      ),
      ...(typeOnly ? ["solo-tipo"] : []),
    ].join(" | "),
  );
}

describe("R1: un import por cada sentencia", () => {
  it.each([
    ["import a.b", ["a.b | * a.b"]],
    ["import a as x, os", ["a | * x", "os | * os"]],
    ["from a import b, c as d", ["a | b b (a.b) | c d (a.c)"]],
    ["from a.b import (\n    c,\n)", ["a.b | c c (a.b.c)"]],
    ["from . import x", [". | x x (.x)"]],
    ["from .. import x", [".. | x x (..x)"]],
    ["from ..m.n import x", ["..m.n | x x (..m.n.x)"]],
    ["from a import *", ["a | * *"]],
    [
      "from __future__ import annotations",
      ["__future__ | annotations annotations (__future__.annotations)"],
    ],
  ])("%j", async (source, expected) => {
    expect(await written(source)).toEqual(expected);
  });

  it("esté donde esté", async () => {
    const source = `class A:
    import a

    def f(self):
        with x:
            try:
                from b import c
            except ImportError:
                c = None
`;
    expect(await written(source)).toEqual(["a | * a", "b | c c (b.c)"]);
  });

  it("dentro de `if TYPE_CHECKING` es solo de tipo, y en su `else` no", async () => {
    const source = `import typing
if TYPE_CHECKING:
    import a
elif x:
    import c
if typing.TYPE_CHECKING:
    import b
else:
    import d
`;
    expect(await written(source)).toEqual([
      "typing | * typing",
      "a | * a | solo-tipo",
      "c | * c",
      "b | * b | solo-tipo",
      "d | * d",
    ]);
  });

  it("un import de dentro de una función no quita el nombre al del módulo", async () => {
    const source = `from a import run
from b import other

def other():
    pass

def f():
    from c import run
    from a import run as again
`;
    expect(await written(source)).toEqual([
      "a | run run (a.run)",
      // `def other` está después y manda.
      "b | other  (b.other)",
      "c | run  (c.run)",
      "a | run again (a.run)",
    ]);
  });
});

const files = [
  "app.py",
  "app/__init__.py",
  "app/models.py",
  "app/models.pyi",
  "app/types.py",
  "app/api/__init__.py",
  "app/api/users.py",
  "app/space/thing.py",
  "only/stubs.pyi",
  "tests/test_app.py",
  "lib/src/pkg/__init__.py",
  "lib/src/pkg/core.py",
  "lib/tests/test_core.py",
  "services/one/app/__init__.py",
  "services/one/app/main.py",
  "services/one/app/config.py",
  "services/two/app/__init__.py",
  "services/two/app/main.py",
  "services/two/app/config.py",
  "tools/python/helper/__init__.py",
  "tools/run.py",
];
const configs = {
  "tools/pyproject.toml": '[tool.setuptools.packages.find]\nwhere = ["python"]\n',
};

describe("R2 a R5: a qué apunta", () => {
  const index = indexOf(files, configs);

  it.each([
    // R2: desde el paquete del archivo.
    [".users", "app/api/__init__.py", "app/api/users.py"],
    [".", "app/api/users.py", "app/api/__init__.py"],
    ["..models", "app/api/users.py", "app/models.py"],
    ["..", "app/api/users.py", "app/__init__.py"],
    [".missing", "app/api/users.py", "no"],
    ["....x", "app/api/users.py", "no"],
    ["..app", "tools/run.py", "app/__init__.py"],
    ["...x", "tools/run.py", "no"],
    // R3: la raíz de código, un `src`, las del `pyproject.toml` y las carpetas de encima.
    ["app.models", "app/api/users.py", "app/models.py"],
    ["app", "tests/test_app.py", "app/__init__.py"],
    ["pkg.core", "lib/tests/test_core.py", "lib/src/pkg/core.py"],
    ["pkg", "lib/src/pkg/core.py", "lib/src/pkg/__init__.py"],
    ["app.config", "services/one/app/main.py", "services/one/app/config.py"],
    ["app.config", "services/two/app/main.py", "services/two/app/config.py"],
    ["helper", "tools/run.py", "tools/python/helper/__init__.py"],
    ["only.stubs", "tests/test_app.py", "only/stubs.pyi"],
    // Un paquete sin `__init__.py` también vale: no tiene archivo al que apuntar.
    ["app.space", "tests/test_app.py", ""],
    ["app.space.thing", "tests/test_app.py", "app/space/thing.py"],
    // R5: fuera, la biblioteca estándar y lo que no se encuentra.
    ["requests", "app/api/users.py", "externo requests"],
    ["sqlalchemy.orm", "app/api/users.py", "externo sqlalchemy"],
    ["os.path", "app/api/users.py", "externo null"],
    ["tomllib", "app/api/users.py", "externo null"],
    ["types", "app/api/users.py", "externo null"],
    // `types.py` es de un paquete: un nombre suelto no llega a él.
    ["types", "app/models.py", "externo null"],
    ["app.missing", "app/api/users.py", "no"],
    // Una carpeta sin `__init__.py` no tapa a un paquete instalado (R5).
    ["services.gone", "app/api/users.py", "externo services"],
    // Lo que es de un paquete no es un nombre de primer nivel.
    ["users", "tools/run.py", "externo users"],
  ])("%s desde %s: %s", (specifier, from, expected) => {
    expect(resolved(specifier, from, index)).toBe(expected);
  });

  it.each(["", "a..b", "a.", `a.${"b".repeat(2000)}`])(
    "lo que no es un nombre de módulo, %j, no se busca",
    (specifier) => {
      expect(resolved(specifier, "tools/run.py", index)).toBe("no");
    },
  );

  it("un módulo de la biblioteca estándar no es un hermano suelto que se llame igual", () => {
    const loose = indexOf(["a/b/logging.py", "a/b/main.py", "script.py", "email.py"]);
    expect(resolved("logging", "a/b/main.py", loose)).toBe("externo null");
    // En la raíz, un archivo propio tapa al de la biblioteca, como en Python.
    expect(resolved("email", "script.py", loose)).toBe("email.py");
  });

  it("un archivo que importa un nombre como el suyo pide el de fuera", () => {
    const own = indexOf(["a/redis.py"]);
    expect(resolved("redis", "a/redis.py", own)).toBe("externo redis");
  });

  it.each([
    ['[tool.poetry]\npackages = [{ include = "pkg", from = "code" }]'],
    ['[tool.setuptools]\npackage-dir = { "" = "code" }'],
    ['[tool.hatch.build.targets.wheel]\npackages = ["code/pkg"]'],
    ['[tool.pytest.ini_options]\npythonpath = ["./code/"]'],
    ['[tool.pyright]\nextraPaths = ["code"]'],
    ['[tool.mypy]\nmypy_path = "missing:code"'],
    ['[tool.uv.build-backend]\nmodule-root = "code"'],
    ['[tool.maturin]\npython-source = "code"'],
    ['[tool.pdm.build]\npackage-dir = "code"'],
  ])("las raíces que declara el `pyproject.toml`: %j", (text) => {
    const project = indexOf(["code/pkg/__init__.py", "bin/run.py"], { "pyproject.toml": text });
    expect(resolved("pkg", "bin/run.py", project)).toBe("code/pkg/__init__.py");
  });

  it.each([
    "no es toml [",
    "[tool]\npytest = 1\nsetuptools = 'x'",
    '[tool.pytest.ini_options]\npythonpath = ["../../fuera", 3, {}]',
    `a = ${"[".repeat(5000)}`,
    "[__proto__]\nx = 1",
  ])("un `pyproject.toml` que no sirve no lanza: %j", (text) => {
    const project = indexOf(["code/pkg/__init__.py", "bin/run.py"], { "pyproject.toml": text });
    // `pkg` es del proyecto y no se llega a él.
    expect(resolved("pkg", "bin/run.py", project)).toBe("no");
  });
});

const imports = async (project: Record<string, string>) => {
  const result = await link(project);
  return [
    ...result.relations.filter(({ kind }) => kind === "imports").map(relationLine),
    ...result.diagnostics.map(({ code, params }) => `${code} ${params.specifier}`),
  ];
};

describe("R4: `from a import b`", () => {
  const base = {
    "pkg/__init__.py": "def declared():\n    pass\n",
    "pkg/sub.py": "def f():\n    pass\n",
    "pkg/declared.py": "",
  };

  it("es del submódulo si el paquete no lo declara", async () => {
    expect(await imports({ ...base, "main.py": "from pkg import sub\n" })).toEqual([
      "main.py imports pkg/sub.py",
    ]);
  });

  it("es del paquete si lo declara, aunque haya un archivo que se llame igual", async () => {
    expect(await imports({ ...base, "main.py": "from pkg import declared, sub\n" })).toEqual([
      "main.py imports pkg/__init__.py",
      "main.py imports pkg/sub.py",
    ]);
  });

  it("lo que el paquete importa también es suyo", async () => {
    const project = {
      "pkg/__init__.py": "from .other import sub\n",
      "pkg/sub.py": "",
      "pkg/other.py": "def sub():\n    pass\n",
      "main.py": "from pkg import sub\n",
    };
    expect(await imports(project)).toContain("main.py imports pkg/__init__.py");
  });

  it("`from . import x` en el `__init__.py` es del submódulo", async () => {
    const project = { "pkg/__init__.py": "from . import sub\n", "pkg/sub.py": "" };
    expect(await imports(project)).toEqual(["pkg/__init__.py imports pkg/sub.py"]);
  });

  it("de una carpeta sin `__init__.py`, lo que no está no es del proyecto (R5)", async () => {
    const project = {
      "space/sub.py": "",
      "main.py": "import space\nfrom space import sub, gone\n",
    };
    expect(await imports(project)).toEqual([
      "main.py imports space/sub.py",
      "main.py imports <space space>",
    ]);
  });

  it("lo externo es una sola relación, con su paquete", async () => {
    const project = { "main.py": "from os import path, sep\nfrom flask.views import View\n" };
    expect(await imports(project)).toEqual([
      "main.py imports <os null>",
      "main.py imports <flask flask>",
    ]);
  });

  it("`try` con dos imports del mismo nombre: los dos, sin avisos", async () => {
    const source = "try:\n    import tomllib\nexcept ImportError:\n    import tomli as tomllib\n";
    expect(await imports({ "main.py": source })).toEqual([
      "main.py imports <tomllib null>",
      "main.py imports <tomli tomli>",
    ]);
  });
});
