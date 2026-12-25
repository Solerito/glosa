// Herencia y llamadas en C# (R6 a R12 de la 3.4).
import { describe, expect, it } from "vitest";
import { relations } from "./linking-helpers";

/** Las de un solo archivo `a.cs`, sin el nombre del archivo. */
const one = async (source: string) =>
  (await relations({ "a.cs": source })).map((line) => line.replaceAll("a.cs#", ""));

describe("herencia (R6)", () => {
  it("clase es extends e interfaz es implements; una interfaz hereda con extends", async () => {
    const source = `
class B {} interface IA {} interface IB : IA {} class Marker {}
interface Loud : IA {}
class A : B, IA {} class C : Loud {}`;
    expect(await one(source)).toEqual([
      "IB extends IA",
      "Loud extends IA",
      "A extends B",
      "A implements IA",
      "C implements Loud",
    ]);
  });

  it("fuera del proyecto, por su nombre", async () => {
    const source = "class A : Exception, IDisposable, Item {} interface I : IComparable {}";
    expect(await one(source)).toEqual([
      "A extends <Exception null> inferred",
      "A implements <IDisposable null> inferred",
      "A extends <Item null> inferred",
      "I extends <IComparable null> inferred",
    ]);
  });

  it("el tipo base de un enum no es herencia; un parámetro de tipo, tampoco", async () => {
    expect(await one("enum E : byte { X } class T {} class A<T> : T {}")).toEqual([]);
  });

  it("herencia en círculo termina", async () => {
    const source = "class A : B { void F() { G(); } } class B : A {}";
    expect(await one(source)).toEqual(["A extends B", "B extends A"]);
  });
});

describe("partial (R7)", () => {
  it("es un solo tipo: se ven sus miembros y heredar de él no es ambiguo", async () => {
    const files = {
      "a.cs": "namespace N;\npartial class P { void F() { G(); _repo.Load(); } }",
      "b.cs":
        "namespace N;\npartial class P { void G() {} private Repo _repo; }\nclass Repo { public void Load() {} }",
      "c.cs": "namespace N;\nclass Q : P {}",
    };
    expect(await relations(files)).toEqual([
      "a.cs#P.F calls b.cs#P.G",
      "a.cs#P.F calls b.cs#Repo.Load",
      "c.cs#Q extends a.cs#P",
    ]);
  });
});

describe("creación y constructores (R8)", () => {
  it("new A() y new() con el tipo delante", async () => {
    const source = `class A {} class B { A f = new(); A P { get; } = new(); void M() { var x = new A(); A y = new(); } }`;
    expect(await one(source)).toEqual([
      "B.f instantiates A",
      "B.P instantiates A",
      "B.M instantiates A",
    ]);
  });

  it("base(…) y this(…) van al constructor que cuadra", async () => {
    const source = `class B { public B(int x) {} public B(int x, int y) {} }
class A : B { A() : this(1) {} A(int x) : base(x, x) {} }`;
    expect(await one(source)).toEqual(["A extends B", "A.A calls A.A~1", "A.A~1 calls B.B~1"]);
  });

  it("un externo no es una relación", async () => {
    expect(await one("class A { void M() { var x = new List<int>(); x.Add(1); } }")).toEqual([]);
  });
});

describe("sin receptor, this, base y Clase (R9)", () => {
  it("la clase, lo heredado, el tipo que la contiene y using static", async () => {
    const source = `using static N.Helpers;
namespace N {
  static class Helpers { public static void Help() {} }
  class B { public void Base() {} public virtual void V() {} }
  class Outer {
    static void O() {}
    class A : B {
      void Own() {}
      public override void V() { base.V(); }
      void M() { Own(); this.V(); Base(); O(); Help(); Helpers.Help(); }
    }
  }
}`;
    expect((await one(source)).filter((line) => line.includes("calls"))).toEqual([
      "Outer.A.V calls B.V",
      "Outer.A.M calls Outer.A.Own",
      "Outer.A.M calls Outer.A.V",
      "Outer.A.M calls B.Base",
      "Outer.A.M calls Outer.O",
      "Outer.A.M calls Helpers.Help",
    ]);
  });

  it("con una base de fuera, lo que no está en la clase no se sabe de quién es", async () => {
    const source = `using static H;
static class H { public static void Help() {} }
class Util { public static void Run() {} }
class A : Unknown { void Own() {} void M() { Own(); Help(); Util.Run(); Ok(); } }`;
    expect((await one(source)).filter((line) => line.includes("calls"))).toEqual([
      "A.M calls A.Own",
      "A.M calls H.Help inferred",
      "A.M calls Util.Run inferred",
    ]);
  });

  it("varias con el mismo nombre: la que cuadra en número, y si no, ambiguous", async () => {
    const source = `class A { void F() {} void F(int x) {} void G(int a) {} void G(string a) {}
void H(params int[] a) {} void M() { F(); F(1); G(1); H(); H(1, 2, 3); F(1, 2); } }`;
    expect(await one(source)).toEqual([
      "A.M calls A.F",
      "A.M calls A.F~1",
      "A.M calls A.G|A.G~1 ambiguous",
      "A.M calls A.H",
    ]);
  });

  it("la de la base que cuadra, si la propia no", async () => {
    const source = `class B { public void F() {} } class A : B { void F(int x) {} void M() { F(); } }`;
    expect(await one(source)).toEqual(["A extends B", "A.M calls B.F"]);
  });

  it("con otra firma en la base y el mismo número, no se sabe", async () => {
    const source = `class B { public void F(User u) {} } class A : B { public void F(Order o) {} void M() { F(x); } }`;
    expect(await one(source)).toContain("A.M calls A.F inferred");
  });
});

describe("tipos escritos (R10)", () => {
  const repo = "class Repo { public void Save() {} }\n";

  it("campo, propiedad, parámetro, variable, new, foreach y constructor principal", async () => {
    const source = `${repo}class A(Repo main) {
  Repo _f; Repo P { get; set; }
  void F1() => _f.Save();
  void F2() => this.P.Save();
  void F3(Repo r) => r.Save();
  void F4() { Repo v = Get(); v.Save(); }
  void F5() { var v = new Repo(); v.Save(); }
  void F6() { foreach (Repo v in all) v.Save(); }
  void F7() => main.Save();
  void F8(object o) { if (o is Repo r) r.Save(); }
  void F9(object o) { ((Repo)o).Save(); (o as Repo).Save(); }
  void F10() => new Repo().Save();
  void F11(Repo? r) { r?.Save(); r!.Save(); }
}`;
    const calls = (await one(source)).filter((line) => line.includes("calls"));
    expect(calls).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `A.F${n} calls Repo.Save`),
    );
  });

  it("por una cadena de miembros con tipo", async () => {
    const source = `${repo}class Unit { public Repo Repo { get; } }
class A { Unit u; void M() => u.Repo.Save(); void N(Unit x) => x.Repo.Save(); }`;
    expect(await one(source)).toEqual(["A.M calls Repo.Save", "A.N calls Repo.Save"]);
  });

  it("una interfaz lleva a su método, no a quien la implementa", async () => {
    const source = `interface IRepo { void Save(); } class Repo : IRepo { public void Save() {} }
class A(IRepo repo) { void M() => repo.Save(); }`;
    expect(await one(source)).toEqual(["Repo implements IRepo", "A.M calls IRepo.Save"]);
  });

  it("Color Color: la variable", async () => {
    const source = `class Color { public void Paint() {} public static void Mix() {} }
class A { Color Color; void M() { Color.Paint(); Color.Mix(); } }`;
    expect(await one(source)).toEqual(["A.M calls Color.Paint", "A.M calls Color.Mix"]);
  });

  describe("lo que tapa o cambia un nombre", () => {
    const types = `class User { public static void Load() {} public void Go() {} }
class Other { public void Go() {} public void Load() {} }\n`;
    const calls = async (body: string) =>
      (await one(`${types}class A { ${body} }`)).filter((line) => line.includes("calls"));

    it("parámetro, variable, campo y propiedad con el nombre de un tipo", async () => {
      expect(await calls("void M(Other User) => User.Load();")).toEqual(["A.M calls Other.Load"]);
      expect(await calls("void M() { var User = Get(); User.Load(); }")).toEqual([
        "A.M calls User.Load|Other.Load ambiguous",
      ]);
      expect(await calls("Other User; void M() => User.Load();")).toEqual(["A.M calls Other.Load"]);
      expect(await calls("Other User { get; } void M() => User.Load();")).toEqual([
        "A.M calls Other.Load",
      ]);
    });

    it("parámetro de una lambda, con el nombre de un tipo o de un local", async () => {
      expect(await calls("void M(Other x) { list.Each(User => User.Qux()); }")).toEqual([]);
      expect(await calls("void M() { var u = new User(); list.Each(u => u.Qux()); }")).toEqual([]);
    });

    it("parámetro, variable o función local con el nombre de un método", async () => {
      expect(await calls("void F() {} void M(Action F) => F();")).toEqual([]);
      expect(await calls("void F() {} void M() { Action F = null; F(); }")).toEqual([]);
      expect(await calls("void F() {} void M() { F(); void F() {} }")).toEqual([]);
      expect(await calls("Action F; void M() => F();")).toEqual([]);
    });

    it("var reasignada con otro tipo, y var con dos tipos", async () => {
      expect(await calls("void M() { var u = new User(); u = new Other(); u.Go(); }")).toEqual([
        "A.M calls User.Go inferred",
      ]);
      expect(
        await calls("void M(bool c) { var u = c ? new User() : new Other(); u.Go(); }"),
      ).toEqual(["A.M calls User.Go|Other.Go ambiguous"]);
    });

    it("un parámetro de tipo que se llama como una clase", async () => {
      expect(await calls("void M<User>() { User.Load(); var x = new User(); }")).toEqual([]);
      expect(await calls("void M<User>(User u) { u.Go(); }")).toEqual([
        "A.M calls User.Go|Other.Go ambiguous",
      ]);
    });

    it("un tipo anidado tapa al de fuera", async () => {
      expect(
        await calls("class User { public static void Load() {} } void M() => User.Load();"),
      ).toEqual(["A.M calls A.User.Load"]);
    });

    it("dos tipos con el mismo nombre en namespaces abiertos", async () => {
      const files = {
        "a.cs": "namespace A;\npublic class X { public static void F() {} }",
        "b.cs": "namespace B;\npublic class X { public static void F() {} }",
        "c.cs": "using A;\nusing B;\nclass C { void M() => X.F(); }",
      };
      expect(await relations(files)).toEqual(["c.cs#C.M calls a.cs#X.F|b.cs#X.F ambiguous"]);
    });
  });
});

describe("sin saber de quién es (R11)", () => {
  it("por el nombre del método, salvo los de .NET y LINQ, y solo entre C#", async () => {
    const files = {
      "a.cs": "class A { public void Refresh() {} public void Add() {} public void Select() {} }",
      "b.cs":
        "class B { void M() { Get().Refresh(); Get().Add(); Get().Select(x); Get().ToString(); } }",
      "c.ts": "export class C { refresh() {} Refresh() {} }",
    };
    expect(await relations(files)).toEqual(["b.cs#B.M calls a.cs#A.Refresh inferred"]);
  });

  it("Task.Run y Console.WriteLine no son de nadie", async () => {
    const source = `class A { void Run() {} void WriteLine() {} void M() { Task.Run(F); Console.WriteLine(); System.Console.WriteLine(); string.Join(); } }`;
    expect(await one(source)).toEqual([]);
  });
});

describe("métodos de extensión (R12)", () => {
  const ext = "namespace E;\npublic static class X { public static void Shout(this string s) {} }";

  it("por su nombre si su namespace está abierto: inferred", async () => {
    const files = {
      "e.cs": ext,
      "a.cs": 'using E;\nclass A { void M(string s) { s.Shout(); "x".Shout(); } }',
    };
    expect(await relations(files)).toEqual(["a.cs#A.M calls e.cs#X.Shout inferred"]);
  });

  it("sin abrirlo, nada", async () => {
    const files = { "e.cs": ext, "a.cs": "class A { void M(string s) => s.Shout(); }" };
    expect(await relations(files)).toEqual([]);
  });

  it("con dos, ambiguous", async () => {
    const files = {
      "e.cs": ext,
      "f.cs": "namespace F;\npublic static class Y { public static void Shout(this string s) {} }",
      "a.cs": "using E;\nusing F;\nclass A { void M(string s) => s.Shout(); }",
    };
    expect(await relations(files)).toEqual(["a.cs#A.M calls e.cs#X.Shout|f.cs#Y.Shout ambiguous"]);
  });
});

describe("parámetros de indexadores y de delegate", () => {
  it("también tapan", async () => {
    const source = `class User { public static void Load() {} } class Other { public void Load() {} }
class A { int this[Other User] { get { User.Load(); return 0; } }
void M() { Run(delegate(Other User) { User.Load(); }); } }`;
    expect((await one(source)).filter((line) => line.includes("calls"))).toEqual([
      "A.this calls Other.Load",
      "A.M calls Other.Load",
    ]);
  });
});

describe("sentencias de primer nivel", () => {
  it("llaman desde el módulo", async () => {
    const files = {
      "Program.cs": "using N;\nvar s = new Service();\ns.Start();\nLocal();\nvoid Local() {}\n",
      "s.cs": "namespace N;\npublic class Service { public void Start() {} }",
    };
    expect(await relations(files)).toEqual([
      "Program.cs instantiates s.cs#Service",
      "Program.cs calls s.cs#Service.Start",
      "Program.cs calls Program.cs#Local",
    ]);
  });
});

describe("Clase.F() desde una clase con constructor", () => {
  it("el constructor no es un miembro con el nombre de la clase", async () => {
    const source = `class Money { public Money(int v) {} public static Money Zero() => null;
public void M() { Money.Zero(); } }`;
    expect((await one(source)).filter((line) => line.includes("calls"))).toEqual([
      "Money.M calls Money.Zero",
    ]);
  });
});

describe("using dentro del namespace", () => {
  it("gana a los namespaces que lo contienen, y no al propio", async () => {
    const found = await relations({
      "r.cs": "namespace A { public static class Repo { public static void Load() {} } }",
      "l.cs": "namespace Lib { public static class Repo { public static void Load() {} } }",
      "a.cs": "namespace A.B { using Lib; class X { void F() { Repo.Load(); } } }",
    });
    expect(
      found.filter(
        (line) => line.startsWith("a.cs#A.B.X.F calls") || line.startsWith("a.cs#X.F calls"),
      ),
    ).toEqual([expect.stringContaining("calls l.cs#Repo.Load")]);
  });
});

describe("miembros de dos tipos con el mismo nombre (L1)", () => {
  const config = (space: string, loader: string) =>
    `namespace ${space} { public static class Config { public static ${loader} Current; }
public class ${loader} { public void Load() {} } }`;

  it("abiertos los dos, ninguno es seguro", async () => {
    const found = await relations({
      "a.cs": config("A", "One"),
      "b.cs": config("B", "Two"),
      "c.cs": "using A; using B; class X { void F() { Config.Current.Load(); } }",
    });
    expect(found.filter((line) => line.startsWith("c.cs#X.F calls"))).toEqual([
      "c.cs#X.F calls a.cs#One.Load|b.cs#Two.Load ambiguous",
    ]);
  });

  it("si solo uno tiene el miembro, sigue sin ser seguro", async () => {
    const found = await relations({
      "a.cs": config("A", "One"),
      "b.cs": "namespace B { public static class Config { } }",
      "c.cs": "using A; using B; class X { void F() { Config.Current.Load(); } }",
    });
    expect(found.filter((line) => line.startsWith("c.cs#X.F calls"))).toEqual([
      "c.cs#X.F calls a.cs#One.Load inferred",
    ]);
  });
});
