// Python (3.2): llamadas y herencia (R7 a R11).
import { describe, expect, it } from "vitest";
import { extract, referenceLines } from "./adapter-helpers";
import { relations } from "./linking-helpers";

const referenced = async (source: string) => referenceLines(await extract(source, "a.py"));

/** Lo que llama o hereda `main.py`, con `lib.py` al lado. */
async function fromMain(main: string, others: Record<string, string> = {}): Promise<string[]> {
  const found = await relations({ ...others, "main.py": main });
  return found.filter((line) => line.startsWith("main.py"));
}

const REPO = `class Repo:
    def save(self):
        pass

    @staticmethod
    def make():
        pass

class Other:
    def save(self):
        pass
`;

describe("qué se apunta de cada llamada", () => {
  it("el receptor, y de quién es", async () => {
    const source = `import os
from lib import Repo, make

def f(repo: Repo, other):
    make()
    os.path.join()
    repo.save()
    other.run()
    other.a.b()
    Repo().close()
    "x".join([])
    [].append(1)
    (other or repo).stop()
    super()
`;
    expect(await referenced(source)).toEqual([
      "f calls make",
      "f calls os.path.join",
      "f calls (Repo).save",
      "f calls ?.run",
      "f calls ?.b",
      "f calls (Repo).close",
      "f calls Repo",
      "f calls ?.stop",
    ]);
  });

  it("lo local de una función no se busca fuera", async () => {
    const source = `from lib import run, stop, go

def f(run):
    run()
    stop = lambda: None
    stop()
    for go in x:
        go()

    def inner():
        pass

    inner()
    [run() for run in x]
`;
    expect(await referenced(source)).toEqual([]);
  });

  it("un import dentro de una función vale para ella", async () => {
    const source = `def f():
    from lib import run
    run()

def g():
    run()
`;
    expect(await referenced(source)).toEqual(["f calls run"]);
  });

  it("el cuerpo de una clase no se ve desde sus métodos", async () => {
    const source = `def run():
    pass

class A:
    def run(self):
        run()
`;
    expect(await referenced(source)).toEqual(["A.run calls run"]);
  });

  it("`self.x.f()` con el tipo de `x`, se declare donde se declare", async () => {
    const source = `class A:
    b: B
    c = C()

    def __init__(self, d: D, e):
        self.d = d
        self.e = E()
        self.g = e

    def run(self):
        self.b.f()
        self.c.f()
        self.d.f()
        self.e.f()
        self.g.h()
        self.later.i()
        self.j()
        self.later = Later()
`;
    expect(await referenced(source)).toEqual([
      "A.c calls C",
      "A.__init__ calls E",
      "A.run calls (B).f",
      "A.run calls (C).f",
      "A.run calls (D).f",
      "A.run calls (E).f",
      "A.run calls ?.h",
      "A.run calls (Later).i",
      "A.run calls this.j",
      "A.run calls Later",
    ]);
  });

  it.each([
    ["x: Repo", "(Repo).save"],
    ["x: lib.Repo", "(lib.Repo).save"],
    ["x: Repo | None", "(Repo).save"],
    ["x: None | Repo", "(Repo).save"],
    ["x: Optional[Repo]", "(Repo).save"],
    ["x: typing.Optional[Repo]", "(Repo).save"],
    ["x: Union[Repo, None]", "(Repo).save"],
    ["x: Annotated[Repo, 1]", "(Repo).save"],
    ['x: "Repo"', "(Repo).save"],
    ['x: "Repo | None"', "(Repo).save"],
    ['x: "Optional[Repo]"', "(Repo).save"],
    ["x: Box[int]", "(Box).save"],
    ["x: Repo | Other", "?.save"],
    ["x: Union[Repo, Other]", "?.save"],
    ["x: Any", "?.save"],
    ["x: object", "?.save"],
    ["x: Self", "?.save"],
    ["x: type(y)", "?.save"],
    ["x", "?.save"],
    ["x=None", "?.save"],
    ["x=Repo()", "?.save"],
    ["*x: Repo", "(tuple).save"],
    ["**x: Repo", "(dict).save"],
  ])("el parámetro `%s` es `%s`", async (parameter, expected) => {
    expect(await referenced(`def f(${parameter}):\n    x.save()\n`)).toContain(
      `f calls ${expected}`,
    );
  });

  it.each([
    ["x = Repo()", "(Repo).save"],
    ["x = Repo()\n    x = Repo()", "(Repo).save"],
    ["x = None\n    x = Repo()", "(Repo).save"],
    ["x: Repo = make()", "(Repo).save"],
    ["x = y = Repo()", "(Repo).save"],
    ["x = []", "(list).save"],
    ["x = Repo()\n    x = Other()", "?.save"],
    ["x = Repo()\n    x = make()", "?.save"],
    ["x = Repo()\n    x += 1", "?.save"],
    ["x = Repo()\n    for x in y:\n        pass", "?.save"],
    ["x = Repo()\n    x, z = y", "?.save"],
    ["x = Repo()\n    with y as x:\n        pass", "?.save"],
    ["x = Repo()\n    if (x := y):\n        pass", "?.save"],
    ["x = Repo()\n    match y:\n        case [x]:\n            pass", "?.save"],
    ["x = factory()", "?.save"],
    ["x = await Repo.create()", "?.save"],
  ])("`%s` hace que sea `%s`", async (assignment, expected) => {
    const source = `def f(y):\n    ${assignment}\n    x.save()\n`;
    expect(await referenced(source)).toContain(`f calls ${expected}`);
  });

  it("un tipo que allí es otra cosa no vale", async () => {
    const source = `def f(Repo, x: Repo):
    x.save()

def g():
    class Repo:
        pass

    x = Repo()
    x.save()
`;
    expect(await referenced(source)).toEqual(["f calls ?.save", "g calls ?.save"]);
  });

  it("las bases de una clase, sin `metaclass=` ni los argumentos de `Generic`", async () => {
    const source = `from typing import Generic

class A(B, c.D, Generic[T], metaclass=Meta, *more):
    pass
`;
    // `*more` es una base que no se sabe cuál es: se apunta para que ocupe su sitio.
    const bases = ["A extends B", "A extends c.D", "A extends Generic", "A extends ?.?"];
    expect(await referenced(source)).toEqual(bases);
  });

  it("los decoradores son llamadas de lo decorado", async () => {
    const source = `from lib import cached, app

@cached
def f():
    pass

class A:
    @app.wraps(1)
    def m(self):
        pass
`;
    expect(await referenced(source)).toEqual(["f calls cached", "A.m calls app.wraps"]);
  });

  it("una vez por quién llama y a qué", async () => {
    expect(await referenced("def f():\n    g()\n    g()\ng()\n")).toEqual([
      "f calls g",
      "- calls g",
    ]);
  });
});

describe("R7: llamadas y herencia enlazadas", () => {
  const lib = { "lib.py": `${REPO}\ndef run():\n    pass\n` };

  it("llamar a una clase la instancia; a una función, la llama", async () => {
    const main = "from lib import Repo, run\n\ndef f():\n    Repo()\n    run()\n";
    expect(await fromMain(main, lib)).toEqual([
      "main.py#f instantiates lib.py#Repo",
      "main.py#f calls lib.py#run",
    ]);
  });

  it("y con `import lib`", async () => {
    const main = "import lib\n\ndef f():\n    lib.Repo()\n    lib.run()\n    lib.Repo.make()\n";
    expect(await fromMain(main, lib)).toEqual([
      "main.py#f instantiates lib.py#Repo",
      "main.py#f calls lib.py#run",
      "main.py#f calls lib.py#Repo.make",
    ]);
  });

  it("un decorador del proyecto", async () => {
    const main = "from lib import run\n\n@run\ndef f():\n    pass\n";
    expect(await fromMain(main, lib)).toEqual(["main.py#f calls lib.py#run"]);
  });

  it("cada base es herencia", async () => {
    const main = "from lib import Repo, Other\n\nclass A(Repo, Other):\n    pass\n";
    expect(await fromMain(main, lib)).toEqual([
      "main.py#A extends lib.py#Repo",
      "main.py#A extends lib.py#Other",
    ]);
  });
});

describe("R8: `self`, `cls`, `super()` y por el nombre", () => {
  const source = `class Base:
    def save(self):
        pass

    @staticmethod
    def make():
        pass

class A(Base):
    def save(self):
        super().save()

    def run(self):
        self.save()
        self.make()

    @classmethod
    def build(cls):
        cls.make()
        cls.run()
        Base.make()
`;

  it("lo propio, lo heredado, lo estático y lo de encima", async () => {
    expect(await fromMain(source)).toEqual([
      "main.py#A extends main.py#Base",
      "main.py#A.save calls main.py#Base.save",
      "main.py#A.run calls main.py#A.save",
      "main.py#A.run calls main.py#Base.make",
      "main.py#A.build calls main.py#Base.make",
      "main.py#A.build calls main.py#A.run",
    ]);
  });

  it("un método estático no tiene `self`", async () => {
    const source =
      "class A:\n    @staticmethod\n    def f(x):\n        x.g()\n\n    def g(self):\n        pass\n";
    expect(await referenced(source)).toEqual(["A.f calls staticmethod", "A.f calls ?.g"]);
  });
});

describe("R9: un tipo escrito", () => {
  const lib = { "lib.py": REPO };
  const main = `from typing import Optional
from lib import Repo

class Service:
    typed: Repo

    def __init__(self, repo: Optional[Repo]):
        self.repo = repo

    def run(self, given: "Repo | None"):
        given.save()
        self.repo.save()
        self.typed.make()

def f():
    repo = Repo()
    repo.save()
`;

  it("lleva al método de esa clase, con certeza", async () => {
    expect(await fromMain(main, lib)).toEqual([
      "main.py#Service.run calls lib.py#Repo.save",
      "main.py#Service.run calls lib.py#Repo.make",
      "main.py#f instantiates lib.py#Repo",
      "main.py#f calls lib.py#Repo.save",
    ]);
  });
});

describe("R10: sin saber de quién es", () => {
  it("un solo método con ese nombre: deducido", async () => {
    const main = "def f(x):\n    x.make()\n";
    expect(await fromMain(main, { "lib.py": REPO })).toEqual([
      "main.py#f calls lib.py#Repo.make inferred",
    ]);
  });

  it("varios: ambiguo", async () => {
    const main = "def f(x):\n    x.save()\n";
    expect(await fromMain(main, { "lib.py": REPO })).toEqual([
      "main.py#f calls lib.py#Repo.save|lib.py#Other.save ambiguous",
    ]);
  });

  it("de un método de un tipo de Python no se deduce nada", async () => {
    const lib =
      "class A:\n    def get(self):\n        pass\n\n    def append(self):\n        pass\n";
    expect(await fromMain("def f(x):\n    x.get()\n    x.append()\n", { "lib.py": lib })).toEqual(
      [],
    );
  });

  it("ni se une con un método de otro lenguaje", async () => {
    const other = { "lib.ts": "export class A {\n  persist() {}\n}\n" };
    expect(await fromMain("def f(x):\n    x.persist()\n", other)).toEqual([]);
  });
});

describe("R11: lo que no se exporta también se puede importar", () => {
  it.each([
    ["def _hidden():\n    pass\n", "_hidden"],
    ["__all__ = []\n\ndef out():\n    pass\n", "out"],
  ])("%j", async (lib, name) => {
    const main = `from lib import ${name}\n\ndef f():\n    ${name}()\n`;
    expect(await fromMain(main, { "lib.py": lib })).toEqual([`main.py#f calls lib.py#${name}`]);
  });
});

describe("casos límite", () => {
  const lib = { "lib.py": "def run():\n    pass\n" };

  it.each([
    "from lib import run\n\ndef f(run):\n    run()\n",
    "from lib import run\n\ndef f():\n    run = make()\n    run()\n",
    "from lib import run\n\ndef run():\n    pass\n\ndef f():\n    run = 1\n    run()\n",
  ])("lo local gana al nombre importado: %j", async (main) => {
    expect((await fromMain(main, lib)).filter((line) => line.includes("lib.py"))).toEqual([]);
  });

  it("lo declarado después del import gana", async () => {
    const main = "from lib import run\n\ndef run():\n    pass\n\ndef f():\n    run()\n";
    expect(await fromMain(main, lib)).toEqual(["main.py#f calls main.py#run"]);
  });

  it("un import de dentro de una función no se confunde con lo de arriba", async () => {
    const main =
      "def run():\n    pass\n\ndef f():\n    from lib import run\n    run()\n\ndef g():\n    run()\n";
    expect(await fromMain(main, lib)).toEqual(["main.py#g calls main.py#run"]);
  });

  it("el `except ImportError` de repuesto no esconde el import", async () => {
    const main =
      "try:\n    from lib import run\nexcept ImportError:\n    def run():\n        pass\n\ndef f():\n    run()\n";
    // `lib` está en el proyecto: el import no falla.
    expect(await fromMain(main, lib)).toEqual(["main.py#f calls lib.py#run"]);
  });
});
