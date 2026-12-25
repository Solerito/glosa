// C# (3.3): registro, módulo, qué es un símbolo y qué lleva (R1 a R12).
import { describe, expect, it } from "vitest";
import { languageAdapters } from "../src";
import { adapterFor, extract, find, kinds, names, textAt } from "./adapter-helpers";

const cs = (source: string, path = "a.cs") => extract(source, path);

describe("R1: registro", () => {
  it("cubre `.cs` con la gramática `csharp`", () => {
    const adapter = languageAdapters.find(({ id }) => id === "csharp");
    expect([adapter?.label, adapter?.extensions]).toEqual(["C#", ["cs"]]);
    for (const path of ["a.cs", "a/b.CS"]) {
      expect(adapterFor(path).id).toBe("csharp");
      expect(adapterFor(path).grammarFor(path)).toBe("csharp");
    }
  });
});

describe("R2: nombre y namespace del módulo", () => {
  it("se llama como el archivo, con o sin namespace", async () => {
    const { module } = await cs("class A { }", "src/Books/Library.cs");
    expect([module.name, module.namespace, module.language]).toEqual(["Library", null, "csharp"]);
  });

  it.each([
    ["de bloque", "namespace A.B { class X { } }"],
    ["de archivo", "namespace A.B;\nclass X { }"],
    ["anidado", "namespace A { namespace B { class X { } } }"],
    ["con huecos", "namespace A . /* n */ B;\nclass X { }"],
  ])("%s", async (_, source) => {
    const result = await cs(source);
    expect(result.module.namespace).toBe("A.B");
    expect(names(result)).toEqual(["X"]);
  });

  it("con varios, el primero, y los nombres llevan el suyo", async () => {
    const result = await cs(
      "namespace A { class X { void F() {} } }\nnamespace B.C { class X { } }\nclass G { }",
    );
    expect(result.module.namespace).toBe("A");
    expect(names(result)).toEqual(["A.X", "A.X.F", "B.C.X", "G"]);
    expect(find(result, "A.X").name).toBe("X");
  });

  it("un namespace repetido es uno solo", async () => {
    const result = await cs("namespace A { class X { } }\nnamespace A { class Y { } }");
    expect(names(result)).toEqual(["X", "Y"]);
  });
});

describe("R3: qué es un símbolo", () => {
  it("los tipos", async () => {
    const result = await cs(`
      class C { }
      interface I { }
      struct S { }
      enum E { }
      delegate void D(int x);
      record R;
      record class RC;
      record struct RS;
      readonly record struct RRS { }
    `);
    expect(kinds(result)).toEqual([
      "class C",
      "interface I",
      "struct S",
      "enum E",
      "delegate D",
      "record R",
      "record RC",
      "record RS",
      "record RRS",
    ]);
    expect(find(result, "D").callable).toBeNull();
  });

  it("método, operador, conversión y destructor son `method`", async () => {
    const result = await cs(`
      class C {
        void F() { }
        public static C operator +(C a, C b) => a;
        public static C operator checked -(C a) => a;
        public static bool operator ==(C a, C b) => true;
        public static implicit operator int(C c) => 1;
        public static explicit operator C(int c) => new C();
        ~C() { }
      }
    `);
    expect(kinds(result).slice(1)).toEqual([
      "method C.F",
      "method C.operator +",
      "method C.operator checked -",
      "method C.operator ==",
      "method C.operator int",
      "method C.operator C",
      "method C.~C",
    ]);
  });

  it("constructores, también el principal", async () => {
    const source = 'class A(int x, string y = "a") : B(x) { public A() : this(1) { } }';
    const result = await cs(source);
    expect(kinds(result)).toEqual(["class A", "constructor A.A", "constructor A.A"]);
    const primary = find(result, "A.A");
    expect(primary.visibility).toBe("public");
    expect(primary.signature).toBe('A(int x, string y = "a")');
    expect(primary.callable?.parameters.map(({ name }) => name)).toEqual(["x", "y"]);
    expect(textAt(source, primary.nameSpan)).toBe("A");
    expect(find(result, "A.A", 1).signature).toBe("public A()");
  });

  it("un `struct` con parámetros también tiene constructor, y una clase sin ellos, no", async () => {
    expect(kinds(await cs("struct S(int x) { }"))).toEqual(["struct S", "constructor S.S"]);
    expect(kinds(await cs("class A : B { }"))).toEqual(["class A"]);
  });

  it("propiedades, indexadores y parámetros de un `record`", async () => {
    const result = await cs(`
      public record Book(string Title, params int[] Pages);
      class C {
        int P { get; set; }
        int Q => 1;
        int this[int i] => i;
      }
    `);
    expect(kinds(result)).toEqual([
      "record Book",
      "property Book.Title",
      "property Book.Pages",
      "class C",
      "property C.P",
      "property C.Q",
      "property C.this",
    ]);
    const title = find(result, "Book.Title");
    expect([title.visibility, title.exported, title.signature, title.valueType]).toEqual([
      "public",
      true,
      "string Title",
      { text: "string" },
    ]);
  });

  it("un parámetro de `record` declarado también en el cuerpo sale una sola vez", async () => {
    const result = await cs("record R(int A, int B) { public int A { get; } = A; }");
    expect(names(result)).toEqual(["R", "R.B", "R.A"]);
    expect(find(result, "R.A").signature).toBe("public int A { get; }");
  });

  it("campos, uno por nombre, y constantes", async () => {
    const result = await cs(`
      class C {
        private int a, b = 2;
        public const string K = "v", L = "w";
        unsafe fixed byte buf[16];
      }
    `);
    expect(kinds(result).slice(1)).toEqual([
      "field C.a",
      "field C.b",
      "constant C.K",
      "constant C.L",
      "field C.buf",
    ]);
    expect(find(result, "C.b").signature).toBe("private int b");
    expect(find(result, "C.K").signature).toBe("public const string K");
    expect(find(result, "C.K").valueType).toEqual({ text: "string" });
    expect(find(result, "C.buf").signature).toBe("unsafe fixed byte buf[16]");
  });

  it("eventos y valores de un `enum`", async () => {
    const result = await cs(`
      class C {
        public event System.EventHandler? A, B;
        public event System.EventHandler E { add { } remove { } }
      }
      enum K { One, Two = 2, Three = One | Two }
    `);
    expect(kinds(result)).toEqual([
      "class C",
      "event C.A",
      "event C.B",
      "event C.E",
      "enum K",
      "enum-member K.One",
      "enum-member K.Two",
      "enum-member K.Three",
    ]);
    expect(find(result, "C.A").signature).toBe("public event System.EventHandler? A");
    expect(find(result, "C.E").signature).toBe("public event System.EventHandler E");
    expect(find(result, "K.Two").signature).toBe("Two");
  });

  it("las funciones locales de un archivo con sentencias de primer nivel", async () => {
    const result = await cs(`
      var x = 1;
      Console.WriteLine(x);
      void Local() { void Inner() { } }
      static int Other(int a) => a;
      if (x > 0) { void InBlock() { } }
      app.Run(() => { void InLambda() { } });
      record R(int A);
    `);
    expect(kinds(result)).toEqual(["function Local", "function Other", "record R", "property R.A"]);
    const local = find(result, "Local");
    expect([local.visibility, local.exported]).toEqual(["private", false]);
    expect(result.module.exports).toEqual([]);
  });
});

describe("R4: anidados y lo que no sale", () => {
  it("los tipos anidados llevan su padre y lo de dentro de un método no sale", async () => {
    const result = await cs(`
      namespace N {
        class Outer {
          class Inner { void F() { int local = 1; void G() { } } }
          int P { get { int y = 1; return y; } }
        }
      }
    `);
    expect(kinds(result)).toEqual([
      "class Outer",
      "class Outer.Inner",
      "method Outer.Inner.F",
      "property Outer.P",
    ]);
    expect(find(result, "Outer.Inner").parentId).toBe(find(result, "Outer").id);
    expect(result.module.symbolIds).toEqual([find(result, "Outer").id]);
  });
});

describe("R5: `#if`", () => {
  it("salen todas las ramas", async () => {
    const result = await cs(`
      class C {
      #if DEBUG
        public void A() { }
      #elif X
        public void B() { }
      #else
        public void D() { }
      #endif
      #region r
        public void E() { }
      #endregion
      }
      enum K {
        One,
      #if Z
        Two,
      #else
        Three,
      #endif
      }
    `);
    expect(names(result)).toEqual([
      "C",
      "C.A",
      "C.B",
      "C.D",
      "C.E",
      "K",
      "K.One",
      "K.Two",
      "K.Three",
    ]);
    expect(result.diagnostics).toEqual([]);
    expect(find(result, "C.A").signature).toBe("public void A()");
  });

  it("anidados, y con la rama vacía o solo con comentarios", async () => {
    const result = await cs(`
      #if A
        #if B
      class X { }
        #else
      class Y { }
        #endif
      #else
        // nada
      #endif
    `);
    expect(names(result)).toEqual(["X", "Y"]);
    expect(result.diagnostics).toEqual([]);
  });

  it("si las ramas no se pueden juntar, sale la primera y no hay error", async () => {
    const result = await cs(`
      #if NET
      public class Foo : IAsyncDisposable
      #else
      public class Foo
      #endif
      {
        public void F() { }
      }
    `);
    expect(names(result)).toEqual(["Foo", "Foo.F"]);
    expect(find(result, "Foo").signature).toBe("public class Foo : IAsyncDisposable");
    expect(result.diagnostics).toEqual([]);
  });

  it("una línea `#else` dentro de una cadena o de un comentario no es una directiva", async () => {
    const result = await cs(
      'class C {\n  const string S = @"\n#if X\n#else\n#endif";\n  /*\n#else\n  */\n  void F() { }\n}\n',
    );
    expect(names(result)).toEqual(["C", "C.S", "C.F"]);
    expect(result.diagnostics).toEqual([]);
  });

  it("las directivas entre parámetros, atributos o enumerados no salen en las firmas", async () => {
    const result = await cs(`
      class C {
        [Fact]
      #if X
        [Theory]
      #endif
        public void D(
          int a,
      #if Y
          int b,
      #endif
          int c) { }
      #pragma warning disable
        public int P { get; }
      }
    `);
    const method = find(result, "C.D");
    expect(method.signature).toBe("public void D( int a, int b, int c)");
    expect(method.decorators).toEqual(["Fact", "Theory"]);
    expect(method.callable?.parameters.map(({ name }) => name)).toEqual(["a", "b", "c"]);
    expect(find(result, "C.P").signature).toBe("public int P { get; }");
  });
});

describe("R6: firma", () => {
  it("en una línea, sin atributos, cuerpo ni valor, y con `where`", async () => {
    const result = await cs(`
      [Serializable]
      public sealed partial class Foo<T>(int x) : Bar(x), IFoo
        where T : class, new()
      {
        [Obsolete]
        public async Task<T> F<U>([FromBody] int a, /* b */ U b)
          where U : struct => default;
        public C(int a) : base(a) { }
      }
    `);
    expect(find(result, "Foo").signature).toBe(
      "public sealed partial class Foo<T>(int x) : Bar(x), IFoo where T : class, new()",
    );
    expect(find(result, "Foo.F").signature).toBe(
      "public async Task<T> F<U>(int a, U b) where U : struct",
    );
    expect(find(result, "Foo.C").signature).toBe("public C(int a)");
  });

  it("una propiedad, con sus accesos", async () => {
    const result = await cs(`
      class C {
        public int A { get; init; }
        public int B { get => _b; private set => _b = value; } = 3;
        public int D => 1;
        public string this[int i] { get { return ""; } }
        [field: NonSerialized] public int E { [Obsolete] get; set; }
      }
    `);
    expect(result.symbols.slice(1).map(({ signature }) => signature)).toEqual([
      "public int A { get; init; }",
      "public int B { get; private set; }",
      "public int D { get; }",
      "public string this[int i] { get; }",
      "public int E { get; set; }",
    ]);
  });
});

describe("R7: atributos", () => {
  it("uno por cada uno, sin corchetes y con su destino", async () => {
    const result = await cs(`
      [Serializable, Obsolete("x")]
      [return: NotNull, Other(Name = "n")]
      public class C {
        [field: NonSerialized] public int X;
      }
      enum E { [Description("uno")] One }
    `);
    expect(find(result, "C").decorators).toEqual([
      "Serializable",
      'Obsolete("x")',
      "return: NotNull",
      'return: Other(Name = "n")',
    ]);
    expect(find(result, "C.X").decorators).toEqual(["field: NonSerialized"]);
    expect(find(result, "E.One").decorators).toEqual(['Description("uno")']);
  });
});

describe("R8: parámetros y tipos", () => {
  it("tipos, `params`, valores por defecto y `ref`, `out`, `in` y `this`", async () => {
    const result = await cs(`
      static class C {
        public static string? F(this string s, ref int a, out int? b, in int c = 1,
          [FromBody] ref readonly scoped Span<int> d = default, params List<int> e) => null;
      }
    `);
    const { callable } = find(result, "C.F");
    expect(callable?.returnType).toEqual({ text: "string?" });
    expect(
      callable?.parameters.map(({ name, type, optional, rest, defaultValue }) => [
        name,
        type?.text,
        optional,
        rest,
        defaultValue,
      ]),
    ).toEqual([
      ["s", "this string", false, false, null],
      ["a", "ref int", false, false, null],
      ["b", "out int?", false, false, null],
      ["c", "in int", true, false, "1"],
      ["d", "ref readonly scoped Span<int>", true, false, "default"],
      ["e", "List<int>", false, true, null],
    ]);
  });

  it("genéricos anidados, tuplas y punteros, tal como están escritos", async () => {
    const result = await cs(`
      unsafe class C {
        Dictionary<string, List<int?[]>> a;
        (int x, int y) b;
        nint* c;
        delegate*<int, void> d;
        ref readonly int R => ref _r;
      }
    `);
    expect(result.symbols.slice(1).map(({ valueType }) => valueType?.text)).toEqual([
      "Dictionary<string, List<int?[]>>",
      "(int x, int y)",
      "nint*",
      "delegate*<int, void>",
      "ref readonly int",
    ]);
  });

  it("constructores sin retorno, `void` escrito y parámetros de tipo", async () => {
    const result = await cs("class C<in T, out U> { C() { } void F<V>() { } ~C() { } }");
    expect(find(result, "C").typeParameters).toEqual(["in T", "out U"]);
    expect(find(result, "C.F").typeParameters).toEqual(["V"]);
    expect(find(result, "C.C").callable?.returnType).toBeNull();
    expect(find(result, "C.~C").callable?.returnType).toBeNull();
    expect(find(result, "C.F").callable?.returnType).toEqual({ text: "void" });
  });
});

describe("R9: modificadores", () => {
  it("los del modelo, en el orden escrito", async () => {
    const result = await cs(`
      public abstract partial class C {
        public static readonly int A;
        public virtual void B() { }
        public abstract void D();
        public sealed override async Task E() { }
        public required unsafe extern new int F { get; set; }
        public int G { get; }
        public int H => 1;
        public int I { get; init; }
        public IEnumerable<int> J() { yield return 1; }
        public void K() { IEnumerable<int> L() { yield break; } }
      }
      readonly ref struct S { }
    `);
    const modifiers = Object.fromEntries(
      result.symbols.map((symbol) => [symbol.qualifiedName, symbol.modifiers]),
    );
    expect(modifiers).toEqual({
      C: ["abstract", "partial"],
      "C.A": ["static", "readonly"],
      "C.B": ["virtual"],
      "C.D": ["abstract"],
      "C.E": ["sealed", "override", "async"],
      "C.F": [],
      "C.G": ["readonly"],
      "C.H": ["readonly"],
      "C.I": [],
      "C.J": ["generator"],
      "C.K": [],
      S: ["readonly"],
    });
  });
});

describe("R10: visibilidad", () => {
  it("la escrita", async () => {
    const result = await cs(`
      public class C {
        public int a; protected int b; internal int c; private int d;
        protected internal int e; private protected int f;
      }
      file class F { }
    `);
    expect(result.symbols.map(({ visibility }) => visibility)).toEqual([
      "public",
      "public",
      "protected",
      "internal",
      "private",
      "protected",
      "private",
      "private",
    ]);
  });

  it("sin escribir: según dónde está", async () => {
    const result = await cs(`
      class C { int a; class N { } C() { } static C() { } }
      interface I { void F(); int P { get; } class Z { } private void G() { } }
      enum E { One }
      delegate void D();
    `);
    expect(result.symbols.map((symbol) => `${symbol.visibility} ${symbol.qualifiedName}`)).toEqual([
      "internal C",
      "private C.a",
      "private C.N",
      "private C.C",
      "private C.C",
      "internal I",
      "public I.F",
      "public I.P",
      "public I.Z",
      "private I.G",
      "internal E",
      "public E.One",
      "internal D",
    ]);
  });

  it("una implementación explícita es `private`", async () => {
    const source = `class C : IFoo<int> {
      void IFoo.Bar() { }
      int IFoo<int>.P { get; }
      int IFoo.this[int i] => i;
      event System.Action IFoo.E { add { } remove { } }
    }`;
    const result = await cs(source);
    expect(kinds(result).slice(1)).toEqual([
      "method C.IFoo.Bar",
      "property C.IFoo<int>.P",
      "property C.IFoo.this",
      "event C.IFoo.E",
    ]);
    for (const symbol of result.symbols.slice(1)) {
      expect([symbol.visibility, symbol.exported]).toEqual(["private", false]);
      expect(textAt(source, symbol.nameSpan)).toBe(symbol.name);
    }
  });
});

describe("R11: exportado", () => {
  it("lo público de quien está exportado, y lo `protected` si se puede heredar", async () => {
    const result = await cs(`
      public class Open { public int a; protected int b; protected internal int c;
        private protected int d; internal int e;
        public class N { public int f; } protected class M { public int g; } }
      public sealed class Closed { protected int h; public int i; }
      class Hidden { public int j; public class K { public int k; } }
      public interface I { void F(); }
      public enum E { One }
    `);
    const exported = result.symbols
      .filter((symbol) => symbol.exported)
      .map((symbol) => symbol.qualifiedName);
    expect(exported).toEqual([
      "Open",
      "Open.a",
      "Open.b",
      "Open.c",
      "Open.N",
      "Open.N.f",
      "Open.M",
      "Open.M.g",
      "Closed",
      "Closed.i",
      "I",
      "I.F",
      "E",
      "E.One",
    ]);
  });

  it("`exports` lleva los tipos públicos de primer nivel", async () => {
    const result = await cs(`
      namespace N;
      public class A { public class B { } }
      public class A<T> { }
      class C { }
      public delegate void D();
      internal struct S { }
    `);
    expect(result.module.exports).toEqual([
      { name: "A", symbolId: find(result, "A").id, from: null },
      { name: "D", symbolId: find(result, "D").id, from: null },
    ]);
  });
});

describe("R12: errores lanzados y complejidad", () => {
  it("son los `throw new`, también como expresión", async () => {
    const result = await cs(`
      class C {
        void F(string s) {
          if (s == null) throw new ArgumentNullException(nameof(s));
          var a = s ?? throw new System.InvalidOperationException("x");
          var b = s is null ? throw new(): s;
          try { } catch (Exception e) { throw; }
          try { } catch (Exception e) { throw e; }
          System.Action g = () => throw new InLambda();
          void L() { throw new InLocal(); }
        }
      }
    `);
    expect(find(result, "C.F").callable?.throws.map(({ type }) => type)).toEqual([
      "ArgumentNullException",
      "System.InvalidOperationException",
      null,
    ]);
  });

  it.each([
    ["if", "if (a) ;", 2],
    ["else if", "if (a) ; else if (b) ; else ;", 3],
    ["for", "for (;;) ;", 2],
    ["foreach", "foreach (var x in y) ;", 2],
    ["foreach con tupla", "foreach (var (a, b) in y) ;", 2],
    ["while", "while (a) ;", 2],
    ["do", "do ; while (a);", 2],
    ["case", "switch (a) { case 1: case 2: break; default: break; }", 3],
    ["goto case", "switch (a) { case 1: goto case 1; }", 2],
    ["switch como expresión", "var x = a switch { 1 => 1, _ => 2 };", 3],
    ["catch", "try { } catch (A) { } catch { }", 3],
    ["when en catch", "try { } catch (A) when (b) { }", 3],
    ["when en case", "switch (a) { case int i when i > 0: break; }", 3],
    ["?:", "var x = a ? 1 : 2;", 2],
    ["&& y ||", "var x = a && b || c;", 3],
    ["??", "var x = a ?? b;", 2],
    ["nada", "a ??= b; var y = a?.b;", 1],
    ["dentro de una lambda", "f(x => x && y);", 2],
    ["en el preprocesador no", "\n#if A && B\n#endif\n", 1],
  ])("%s", async (_, body, complexity) => {
    const result = await cs(`class C { void F() { ${body} } }`);
    expect(find(result, "C.F").callable?.complexity).toBe(complexity);
  });

  it("las líneas van de la firma al final, sin los atributos", async () => {
    const result = await cs("class C {\n  [A]\n  void F()\n  {\n  }\n}\n");
    expect(find(result, "C.F").callable?.lineCount).toBe(3);
  });
});

describe("casos límite", () => {
  it.each([
    ["vacío", ""],
    ["solo `using`", "using System;\nglobal using static System.Math;\n"],
    ["solo atributos de ensamblado", '[assembly: InternalsVisibleTo("x")]\n'],
    ["solo un BOM", "\uFEFF"],
  ])("%s: módulo sin símbolos", async (_, source) => {
    const result = await cs(source);
    expect(result.symbols).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  it("`partial` sale en cada archivo con su modificador", async () => {
    const result = await cs("public partial class A { partial void F(); }");
    expect(find(result, "A").modifiers).toEqual(["partial"]);
    expect(find(result, "A.F").modifiers).toEqual(["partial"]);
  });

  it("`@class` se llama `class` y `nameSpan` es lo escrito", async () => {
    const source = "class @class { void @int(int @this) { } int @new; }";
    const result = await cs(source);
    expect(names(result)).toEqual(["class", "class.int", "class.new"]);
    expect(textAt(source, find(result, "class").nameSpan)).toBe("@class");
    expect(find(result, "class.int").callable?.parameters[0]?.name).toBe("this");
  });

  it("con BOM y CRLF sale lo mismo", async () => {
    const source = "namespace A;\n\n/// <summary>s</summary>\npublic class C\n{\n  int x;\n}\n";
    const windows = `\uFEFF${source.replaceAll("\n", "\r\n")}`;
    const result = await cs(windows);
    expect(names(result)).toEqual(names(await cs(source)));
    expect(result.diagnostics).toEqual([]);
    expect(textAt(windows, find(result, "C").nameSpan)).toBe("C");
    expect(find(result, "C").doc?.summary).toBe("s");
  });

  it("las interpolaciones y las cadenas en bruto no confunden el resto", async () => {
    const result = await cs(
      'class C {\n  string A = $"a {X("}")} b";\n  string B = """\n  raw " {\n  """;\n' +
        '  string D = $$"""{{X}} {""";\n  string E = @"v\n}";\n  void F() { }\n}\n',
    );
    expect(names(result)).toEqual(["C", "C.A", "C.B", "C.D", "C.E", "C.F"]);
    expect(result.diagnostics).toEqual([]);
  });

  it("los miembros de un bloque `extension` son de la clase", async () => {
    const result = await cs(
      "public static class E { extension(string s) { public int Len => 1; } }",
    );
    expect(names(result)).toEqual(["E", "E.Len"]);
  });
});
