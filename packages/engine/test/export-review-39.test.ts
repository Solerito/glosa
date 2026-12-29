// Fallos de la página de módulo y de la identidad de un símbolo (lote 4b de la 3.9).
import markdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { buildReference, createSectionRenderer, measureCoverage } from "../src";
import { analyze } from "./analyze-helpers";
import { brokenLinks, pages } from "./export-helpers";

const paint = (markdown: string) => markdownIt({ html: true }).render(markdown);

async function zipOf(files: Record<string, string>) {
  const project = await analyze(files);
  return { project, files: pages(project) };
}

async function pageOf(path: string, lines: string[]) {
  const { files } = await zipOf({ [path]: lines.join("\n") });
  return files.get(`modulos/${path}.md`) ?? "";
}

/** La sección de un título, hasta el siguiente. */
function section(page: string, title: string): string {
  const parts = page.split(/\n(?=#{3,6} )/);
  return parts.find((part) => part.split("\n")[0]?.replace(/^#+ /, "") === title) ?? "";
}

const count = (text: string, piece: string) => text.split(piece).length - 1;

describe("fallo 127: mismo nombre y distinto número de genéricos", () => {
  const source = [
    "namespace App;",
    "public class Result<T> : Result",
    "{",
    "    public T Value { get; }",
    "    public void OnlyGeneric() { }",
    "}",
    "/// <summary>El simple.</summary>",
    "public class Result",
    "{",
    "    public bool Value { get; }",
    "    public void OnlyPlain() { }",
    "}",
    "public interface ICommandHandler<TCommand> { void HandleOne(TCommand command); }",
    "public interface ICommandHandler<TCommand, TResult> { TResult HandleTwo(TCommand command); }",
    "public delegate void Changed();",
    "public delegate void Changed<T>(T value);",
  ];

  it("dos secciones, cada una con lo suyo, y `Result` conserva su ancla", async () => {
    const page = await pageOf("a.cs", source);
    const plain = section(page, "`Result`");
    const generic = section(page, "`Result<T>`");
    expect(plain).toContain("El simple.");
    expect(plain).not.toContain("Hereda de");
    expect(plain).toContain("**Heredan de aquí:** [`Result<T>`](#resultt)");
    expect(generic).toContain("Sin documentar");
    expect(generic).toContain("**Hereda de:** [`Result`](#result)");
    expect(section(page, "`Result.OnlyPlain`")).not.toBe("");
    expect(section(page, "`Result<T>.OnlyGeneric`")).not.toBe("");
    // Las dos `Value`, cada una en la suya.
    expect(section(page, "`Result.Value`")).toContain("bool");
    expect(section(page, "`Result<T>.Value`")).toContain("public T Value");
    expect(section(page, "`Result.Value`")).not.toContain("public T Value");
  });

  it("interfaces y delegados, también", async () => {
    const page = await pageOf("a.cs", source);
    expect(section(page, "`ICommandHandler`")).not.toContain("HandleTwo");
    expect(section(page, "`ICommandHandler<TCommand, TResult>`")).not.toBe("");
    expect(section(page, "`Changed`")).not.toContain("Changed<T>");
    expect(section(page, "`Changed<T>`")).toContain("delegate void Changed<T>(T value)");
  });

  it("la cobertura no da por documentado `Result<T>` porque lo esté `Result`", async () => {
    const { project, files } = await zipOf({ "a.cs": source.join("\n") });
    const missing = measureCoverage(project.model).missing.map(({ symbolId }) =>
      project.model.symbols.find(({ id }) => id === symbolId),
    );
    const results = missing.filter((found) => found?.name === "Result" && found.kind === "class");
    expect(results.map((found) => found?.typeParameters)).toEqual([["T"]]);
    expect(files.get("cobertura.md")).toContain("[`Result<T>`](modulos/a.cs.md#resultt)");
    expect(brokenLinks(files)).toEqual([]);
  });

  it("lo que se copia dice lo mismo que el zip", async () => {
    const { project, files } = await zipOf({ "a.cs": source.join("\n") });
    const id = project.model.symbols.find(({ typeParameters }) => typeParameters.length === 1)?.id;
    const copied = createSectionRenderer(project.model)({ symbol: id ?? "" }) ?? "";
    expect(files.get("modulos/a.cs.md")).toContain(copied);
    expect(copied).toContain("### `Result<T>`");
  });

  it("un genérico que no choca con nadie conserva su título y su ancla", async () => {
    const page = await pageOf("a.cs", ["public class Box<T> { public void Open() { } }"]);
    expect(page).toContain("### `Box`\n");
    expect(page).toContain("#### `Box.Open`");
  });

  it("las funciones `_` de un despacho por tipo son cada una la suya", async () => {
    const page = await pageOf("a.py", [
      "from functools import singledispatch",
      "",
      "@singledispatch",
      "def show(value):",
      '    """Base."""',
      "",
      "@show.register",
      "def _(value: int):",
      '    """De enteros."""',
      "",
      "@show.register",
      "def _(value: str):",
      "    pass",
    ]);
    expect(count(page, "### `_`")).toBe(2);
    expect(count(page, "De enteros.")).toBe(1);
  });

  it("las sobrecargas y la fusión de interfaces siguen juntas", async () => {
    const page = await pageOf("a.ts", [
      "export function f<T>(a: T): void;",
      "export function f<T, U>(a: T, b: U): void;",
      "export function f(a: unknown) {}",
      "export interface Opts<T> { a: T }",
      "export interface Opts<T> { b: T }",
    ]);
    expect(count(page, "### `f`")).toBe(1);
    expect(count(page, "### `Opts`")).toBe(1);
    const reference = buildReference(
      (await analyze({ "a.ts": "export class A { m() {} }" })).model,
    );
    expect(reference.modules[0]?.symbols[0]?.title).toBeUndefined();
  });
});

describe("fallo 129: los parámetros y el retorno de cada sobrecarga", () => {
  const rows = (page: string, name: string) => count(page, `| \`${name}\` |`);

  it("sin ningún comentario", async () => {
    const page = await pageOf("a.cs", [
      "public class Repo",
      "{",
      "    public string Get(int id) => null;",
      "    public int Get(string key, bool all) => 0;",
      "}",
    ]);
    const get = section(page, "`Repo.Get`");
    expect([rows(get, "id"), rows(get, "key"), rows(get, "all")]).toEqual([1, 1, 1]);
    expect(get).toContain("**Devuelve:** `string`");
    expect(get).toContain("**Devuelve:** `int`");
    expect(get).toContain("**`public string Get(int id)`**");
  });

  it("con una sola comentada", async () => {
    const page = await pageOf("a.cs", [
      "public class Repo",
      "{",
      "    /// <summary>Por número.</summary>",
      '    /// <param name="id">El número.</param>',
      "    public string Get(int id) => null;",
      "    public int Get(string key, bool all) => 0;",
      "}",
    ]);
    const get = section(page, "`Repo.Get`");
    expect([rows(get, "id"), rows(get, "key"), rows(get, "all")]).toEqual([1, 1, 1]);
    expect(count(get, "Por número.")).toBe(1);
    expect(count(get, "El número.")).toBe(1);
    expect(get).toContain("**Devuelve:** `int`");
    expect(get).not.toContain("Sin documentar");
  });

  it("con `@overload` de Python", async () => {
    const page = await pageOf("a.py", [
      "from typing import overload",
      "",
      "@overload",
      "def get(id: int) -> str: ...",
      "@overload",
      "def get(key: str, all: bool) -> int: ...",
      "def get(*args, **kwargs):",
      '    """Busca."""',
    ]);
    const get = section(page, "`get`");
    for (const name of ["id", "key", "all"]) expect(rows(get, name)).toBe(1);
    expect(get).toContain("**Devuelve:** `str`");
    expect(get).toContain("**Devuelve:** `int`");
    expect(count(get, "Busca.")).toBe(1);
  });

  it("con comentarios distintos, cada uno junto a su firma", async () => {
    const page = await pageOf("a.cs", [
      "public class Repo",
      "{",
      "    /// <summary>Por número.</summary>",
      "    public string Get(int id) => null;",
      "    /// <summary>Por clave.</summary>",
      "    public int Get(string key) => 0;",
      "}",
    ]);
    const get = section(page, "`Repo.Get`");
    const second = get.indexOf("**`public int Get(string key)`**");
    expect(get.indexOf("Por número.")).toBeGreaterThan(
      get.indexOf("**`public string Get(int id)`**"),
    );
    expect(get.indexOf("Por número.")).toBeLessThan(second);
    expect(get.indexOf("Por clave.")).toBeGreaterThan(second);
  });

  it("un comentario repetido sale una vez, y los parámetros iguales, también", async () => {
    const page = await pageOf("a.ts", [
      "/** Junta. */",
      "export function j(a: string): void;",
      "/** Junta. */",
      "export function j(a: string): void {}",
    ]);
    expect(count(page, "Junta.")).toBe(1);
    expect(rows(page, "a")).toBe(1);
    expect(page).not.toContain("**`export function");
  });
});

describe("fallo 130: una sobrecarga privada no decide nada", () => {
  const source = [
    "public class A",
    "{",
    "    private A() { throw new InvalidOperationException(); }",
    "    public A(string street) { }",
    "}",
  ];

  it("no sale, ni su línea, y sí `street`", async () => {
    const page = await pageOf("a.cs", source);
    const ctor = section(page, "`A.A`");
    expect(ctor).toContain("`street`");
    expect(ctor).toContain("línea 4");
    expect(ctor).not.toContain("private");
    expect(ctor).not.toContain("InvalidOperationException");
    expect(ctor).not.toContain("línea 3");
  });

  it("un comentario solo en la privada no documenta", async () => {
    const project = await analyze({
      "a.cs": [
        "public class A",
        "{",
        "    /// <summary>Interno.</summary>",
        "    private void Go() { }",
        "    public void Go(int n) { }",
        "    public void Handle() { }",
        "}",
      ].join("\n"),
    });
    expect(pages(project).get("modulos/a.cs.md")).not.toContain("Interno.");
  });
});

describe("fallo 133: un comentario sin texto es «Sin documentar»", () => {
  it.each([
    "/** @param x */",
    "/** @param {number} x */",
    "/** @returns */",
    "/** @throws */",
    "/** @example */",
    "/**\n * @param x\n * @returns\n */",
  ])("%j", async (comment) => {
    const page = await pageOf("a.ts", [comment, "export function f(x: number) {}"]);
    expect(section(page, "`f`")).toContain("Sin documentar");
  });

  it.each([
    "/** @param x - El número. */",
    "/** @returns Nada. */",
    "/** @throws {RangeError} */",
    "/** @deprecated */",
  ])("con algo que decir, no: %j", async (comment) => {
    const page = await pageOf("a.ts", [comment, "export function f(x: number) {}"]);
    expect(section(page, "`f`")).not.toContain("Sin documentar");
  });
});

describe("fallo 135: una línea", () => {
  it("se dice en singular", async () => {
    expect(await pageOf("a.ts", ["export const a = 1;"])).toContain("1 línea\n");
    expect(await pageOf("a.ts", ["export const a = 1;", "export const b = 2;"])).toContain(
      "2 líneas\n",
    );
  });
});

describe("fallo 137: los errores sin tipo", () => {
  it.each([
    ["a.ts", ["export function f() {", "  try {} catch (e) { throw e; }", "}"]],
    ["a.py", ["def f():", "    raise"]],
  ])("%s los dice", async (path, lines) => {
    const page = await pageOf(path, lines);
    expect(page).toContain("**Errores:**\n\n- Un error sin tipo escrito (línea 2)");
  });
});

describe("fallo 138: `@throws` sin llaves no se repite", () => {
  it.each([
    "RangeError si es cero.",
    "RangeError: si es cero.",
    "{@link RangeError} si es cero.",
    "{@link RangeError|el rango} si es cero.",
  ])("%s", async (tag) => {
    const page = await pageOf("a.ts", [
      `/** @throws ${tag} */`,
      "export function f(n: number) {",
      '  if (n === 0) throw new RangeError("0");',
      "}",
    ]);
    const list = page.slice(page.indexOf("**Errores:**"));
    expect(list.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(1);
  });
});

describe("fallo 161: lo que va tras una etiqueta conserva sus bloques", () => {
  const body = [" * Texto.", " * - uno", " * - dos", " *", " * ```", " * a ** b", " * ```"];

  it.each(["@returns", "@throws {Error}", "@throws", "@deprecated"])("%s", async (tag) => {
    const page = await pageOf("a.ts", [
      "/**",
      ` * ${tag}`,
      ...body,
      " */",
      "export function f(): number { return 1; }",
    ]);
    const html = paint(section(page, "`f`"));
    expect(html).toContain("<ul>");
    expect(html).toContain("<li>uno</li>");
    expect(html).toContain("a ** b\n</code></pre>");
    expect(html).not.toContain("<strong>b");
  });

  it("un párrafo sigue en la línea de su etiqueta", async () => {
    const page = await pageOf("a.ts", [
      "/**",
      " * @returns El total",
      " * de líneas.",
      " */",
      "export function f(): number { return 1; }",
    ]);
    expect(page).toContain("**Devuelve:** `number` — El total de líneas.");
  });
});

describe("fallo 164: un ejemplo con título y valla", () => {
  const painted = async (example: string[]) => {
    const page = await pageOf("a.ts", [
      "/**",
      " * @example",
      ...example.map((line) => ` * ${line}`),
      " */",
      "export function f() {}",
    ]);
    return paint(page.slice(page.indexOf("**Ejemplo:**")));
  };

  it("título y valla", async () => {
    const html = await painted(["Con un número:", "```ts", "f(1);", "```"]);
    expect(html).toContain("<p>Con un número:</p>");
    expect(html).toContain('<pre><code class="language-ts">f(1);\n</code></pre>');
    expect(html).not.toContain("```");
  });

  it("dos vallas", async () => {
    const html = await painted(["```", "f(1);", "```", "o bien", "```js", "f(2);", "```"]);
    expect(html).toContain('<pre><code class="language-typescript">f(1);\n</code></pre>');
    expect(html).toContain("<p>o bien</p>");
    expect(html).toContain('<pre><code class="language-js">f(2);\n</code></pre>');
    expect(html).not.toContain("```");
  });

  it("con `~~~`", async () => {
    const html = await painted(["~~~", "f(1);", "~~~"]);
    expect(html).toContain('<pre><code class="language-typescript">f(1);\n</code></pre>');
    expect(html).not.toContain("~~~");
  });
});

describe("fallos 131, 151, 155 y 156 de principio a fin", () => {
  it("un docstring con directivas y ejemplos de Sphinx", async () => {
    const page = await pageOf("a.py", [
      "def f():",
      '    """Calcula (x+y*i) con __init__::',
      "",
      "      x**2 + x**3",
      "",
      "    .. warning::",
      "",
      "        Es **slow**.",
      "",
      "    Notes:",
      "        Uno.",
      "",
      "        Dos, *bien*.",
      '    """',
    ]);
    const html = paint(page);
    expect(html).toContain("Calcula (x+y*i) con __init__::");
    expect(html).toContain("<pre><code>x**2 + x**3\n</code></pre>");
    expect(html).toContain("<strong>slow</strong>");
    expect(html).toContain("<em>bien</em>");
    expect(count(html, "<pre>")).toBe(2);
  });

  it("el resumen de un módulo en el índice no convierte su código en prosa", async () => {
    const { files } = await zipOf({
      "a.ts": "/**\n * ```\n * npm i\n * ```\n *\n * @fileoverview\n */\nexport const a = 1;",
      "b.ts": "/**\n * Usa **esto** y `a\n * b`.\n *\n * @module\n */\nexport const b = 1;",
    });
    const index = files.get("indice.md") ?? "";
    expect(index).toContain("- [`a.ts`](modulos/a.ts.md)\n");
    expect(paint(index)).toContain("Usa <strong>esto</strong> y <code>a b</code>.");
  });
});

describe("fallo 142: `static` distingue miembros, no tipos", () => {
  it("fallo 142: las dos partes de una `partial class` son una entrada, con los dos miembros", async () => {
    const { project, files } = await zipOf({
      "S.cs":
        "static partial class S { public static void A() {} }\npartial class S { public static void B() {} }\n",
    });
    const reference = buildReference(project.model);
    const names = reference.modules.flatMap((module) =>
      module.symbols.map(({ declarations }) => declarations[0]?.qualifiedName),
    );
    expect(names.filter((name) => name === "S")).toEqual(["S"]);
    const page = files.get("modulos/S.cs.md") ?? "";
    expect(count(page, "\n### `S`\n")).toBe(1);
    expect(page).toContain("S.A");
    expect(page).toContain("S.B");
  });
});

describe("fallo 130: las declaraciones de un tipo son sus partes", () => {
  it.each(["class", "struct", "record", "interface"])(
    "fallo 130: de un `%s` anidado se enseñan todas",
    async (kind) => {
      const page = await pageOf("a.cs", [
        "public class Outer",
        "{",
        `    public partial ${kind} Inner { }`,
        "    /// <summary>De la segunda.</summary>",
        `    partial ${kind} Inner : System.IDisposable { }`,
        "}",
      ]);
      expect(page).toContain("De la segunda.");
      expect(page).toContain("Inner : System.IDisposable");
    },
  );

  it("fallo 130: un tipo anidado privado en todas sus partes sigue sin salir", async () => {
    const page = await pageOf("a.cs", [
      "public class Outer",
      "{",
      "    private partial class Hidden { }",
      "    partial class Hidden { }",
      "}",
    ]);
    expect(page).not.toContain("Hidden`");
  });
});

describe("fallo 127: la identidad de nombre de un tipo no mira su clase", () => {
  it.each([
    ["public class Result { }", "public record Result<T>(T Value);"],
    ["public class Result { }", "public struct Result<T> { }"],
    ["public interface Result { }", "public delegate void Result<T>(T value);"],
    ["public static class Result { }", "public sealed record Result<T>(T Value);"],
  ])("fallo 127: `%s` y `%s`", async (plain, generic) => {
    const page = await pageOf("a.cs", ["namespace App;", plain, generic]);
    expect(page).toContain("\n### `Result`\n");
    expect(page).toContain("\n### `Result<T>`\n");
  });

  it("fallo 127: miembros estáticos y de instancia no ganan `<>`", async () => {
    const page = await pageOf("a.cs", [
      "public class A { public static void F<T>() { } public void F() { } }",
    ]);
    expect(page).not.toContain("F<T>`");
  });
});

describe("fallo 137: `@throws` sin llaves", () => {
  const thrower = (comment: string) =>
    pageOf("a.ts", [
      `/** @throws ${comment} */`,
      "export function f(x: number) {",
      "  try { if (x < 0) throw new RangeError(); } catch (e) { throw e; }",
      "}",
    ]);

  it("fallo 137: una condición sin tipo sigue contando como el error sin tipo", async () => {
    const page = await thrower("si falla la red");
    expect(page).toContain("si falla la red");
    expect(page).not.toContain("Un error sin tipo escrito");
  });

  it("fallo 209: un `@throws` vacío no calla el error sin tipo", async () => {
    const page = await thrower("");
    // El `RangeError` se captura dentro: hacia fuera solo sale el relanzado.
    expect(page).toContain("- Un error sin tipo escrito (línea 3)");
  });

  it("fallo 137: un tipo lanzado sin nombre de error tampoco tapa el relanzado", async () => {
    const page = await pageOf("a.ts", [
      "/** @throws Fallo si x es negativo */",
      "export function f(x: number) {",
      "  if (x < 0) throw new Fallo();",
      "  try { g(); } catch (e) { throw e; }",
      "}",
    ]);
    expect(page).toContain("Un error sin tipo escrito");
    expect(page).not.toContain("- `Fallo`");
  });

  it("fallo 137: el tipo nombrado sigue en una sola línea", async () => {
    const page = await thrower("RangeError si x es negativo");
    expect(count(page, "RangeError si x")).toBe(1);
    expect(page).not.toContain("- `RangeError`");
  });
});

describe("fallo 164: fuera de las vallas, el ejemplo es texto literal", () => {
  it("fallo 164: sin cursiva ni negrita, y sin las vallas a la vista", async () => {
    const page = await pageOf("a.ts", [
      "/**",
      " * Con _énfasis_.",
      " *",
      " * @example",
      " * Uso _real_ y **doble**:",
      " * ```ts",
      " * f();",
      " * ```",
      " */",
      "export function f() {}",
    ]);
    const html = paint(page);
    expect(html).toContain("Uso _real_ y **doble**:");
    expect(html).toContain("<em>énfasis</em>");
    expect(html).toContain('<code class="language-ts">f();');
    expect(html).not.toContain("```");
  });
});
