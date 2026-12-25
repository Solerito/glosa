// C# (3.3): comentarios XML y `[Obsolete]` (R13 a R15 y R17).
import * as fc from "fast-check";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { exportProject } from "../src";
import { extract, find, textAt } from "./adapter-helpers";
import { analyze } from "./analyze-helpers";

const cs = (source: string) => extract(source, "a.cs");

/** El comentario de `class C`, escrito con `///` delante. */
async function docOf(...lines: string[]) {
  const result = await cs(`${lines.map((line) => `/// ${line}`).join("\n")}\nclass C { }`);
  const { doc } = find(result, "C");
  if (!doc) throw new Error("sin comentario");
  return doc;
}

describe("R13: qué comentario es de cada símbolo", () => {
  it("las líneas `///` seguidas justo delante, o delante de sus atributos", async () => {
    const source = `class C {
  /// uno
  /// dos
  [A]
  [B]
  public int X;
}`;
    const { doc } = find(await cs(source), "C.X");
    expect([doc?.format, doc?.summary]).toEqual(["xml", "uno\ndos"]);
    expect(textAt(source, doc?.span as never)).toBe("/// uno\n  /// dos");
  });

  it("un `/** */`", async () => {
    const result = await cs(`/**
 * <summary>
 * Hola.
 * </summary>
 */
class C { /** Corto. */ int x; }`);
    expect(find(result, "C").doc?.summary).toBe("Hola.");
    expect(find(result, "C.x").doc?.summary).toBe("Corto.");
  });

  it.each([
    ["un `//`", "// no\nclass C { }"],
    ["un `////`", "//// no\nclass C { }"],
    ["un `/* */`", "/* no */\nclass C { }"],
    ["un `/* */` en medio", "/// no\n/* x */\nclass C { }"],
    ["uno al final de una línea de código", "int x; /// no\nclass C { }"],
    ["uno detrás de los atributos", "[A]\n/// no\nclass C { }"],
    ["uno de detrás", "class C { } /// no"],
  ])("%s no documenta", async (_, source) => {
    expect(find(await cs(source), "C").doc).toBeNull();
  });

  it("entre el comentario y el símbolo caben líneas en blanco, `//` y directivas", async () => {
    const result = await cs(
      "/// sí\n\n// nota\n#if X\n#endif\n#pragma warning disable\nclass C { }",
    );
    expect(find(result, "C").doc?.summary).toBe("sí");
    expect(result.diagnostics).toEqual([]);
  });

  it("separados por una línea en blanco, solo vale el último bloque", async () => {
    expect(find(await cs("/// viejo\n\n/// nuevo\nclass C { }"), "C").doc?.summary).toBe("nuevo");
  });

  it("de varios nombres en una declaración, es de todos; de una propiedad y de un valor", async () => {
    const result = await cs(`class C {
  /// ambos
  int a, b;
  /// prop
  int P { get; }
}
enum E {
  /// uno
  One,
  Two
}`);
    expect([find(result, "C.a").doc?.summary, find(result, "C.b").doc?.summary]).toEqual([
      "ambos",
      "ambos",
    ]);
    expect(find(result, "C.P").doc?.summary).toBe("prop");
    expect(find(result, "E.One").doc?.summary).toBe("uno");
    expect(find(result, "E.Two").doc).toBeNull();
  });
});

describe("R13: secciones", () => {
  it("cada etiqueta va a su sitio", async () => {
    const doc = await docOf(
      "<summary>Resumen.</summary>",
      "<remarks>Detalle.</remarks>",
      '<typeparam name="T">El tipo.</typeparam>',
      '<param name="a">La a.</param>',
      '<param name="@b">La b.</param>',
      "<returns>Algo.</returns>",
      '<exception cref="T:System.ArgumentException">Si falla.</exception>',
      "<example>x = 1</example>",
      '<seealso cref="Otro"/>',
      "<author>Ana</author>",
    );
    expect(doc).toEqual({
      format: "xml",
      summary: "Resumen.",
      description: "Detalle.",
      params: [
        { name: "a", text: "La a." },
        { name: "b", text: "La b." },
      ],
      returns: "Algo.",
      throws: [{ type: "System.ArgumentException", text: "Si falla." }],
      examples: ["x = 1"],
      deprecated: null,
      tags: [
        { name: "typeparam", text: "T: El tipo." },
        { name: "seealso", text: "Otro" },
        { name: "author", text: "Ana" },
      ],
      span: doc.span,
    });
  });

  it("`value` vale como `returns`", async () => {
    expect((await docOf("<value>Cuántos.</value>")).returns).toBe("Cuántos.");
  });

  it("sin etiquetas, todo es el resumen", async () => {
    expect((await docOf("Solo texto", "en dos líneas.")).summary).toBe(
      "Solo texto\nen dos líneas.",
    );
  });

  it("el texto suelto junto a etiquetas no se pierde", async () => {
    const loose = await docOf("Suelto.", '<param name="a">x</param>');
    expect([loose.summary, loose.description]).toEqual(["Suelto.", ""]);
    const both = await docOf("<summary>R.</summary>", "Suelto.");
    expect([both.summary, both.description]).toEqual(["R.", "Suelto."]);
  });
});

describe("R14: dentro del texto", () => {
  it.each([
    ['<see cref="Lista"/>', "`Lista`"],
    ['<see cref="T:A.Lista{T}"/>', "`A.Lista<T>`"],
    ['<see cref="M:A.F(System.Int32)"/>', "`A.F(System.Int32)`"],
    ['<see cref="A">la lista</see>', "la lista"],
    ['<see langword="null"/>', "`null`"],
    ['<see href="https://x.dev"/>', "https://x.dev"],
    ['<see href="https://x.dev">web</see>', "web (https://x.dev)"],
    ['<paramref name="a"/> y <typeparamref name="T"/>', "`a` y `T`"],
    ["<c>x = 1</c>", "`x = 1`"],
    ["<c>a`b</c>", "``a`b``"],
    ["&lt;a&gt; &amp; &quot;b&quot; &apos;c&apos; &#65;&#x42;", "<a> & \"b\" 'c' AB"],
    ["&nada; & &#x110000; &", "&nada; & &#x110000; &"],
    ["a < b y b > a", "a < b y b > a"],
    ["una List<T> genérica", "una List<T> genérica"],
    ["<b>negrita</b><br/>abajo", "negrita\nabajo"],
    ["<![CDATA[<x> &amp;]]>", "<x> &amp;"],
  ])("%s", async (written, read) => {
    expect((await docOf(`<summary>${written}</summary>`)).summary).toBe(read);
  });

  it("párrafos, listas y código", async () => {
    const doc = await docOf(
      "<summary>",
      "Uno.",
      "<para>Dos.</para>",
      '<list type="bullet">',
      "  <listheader><term>T</term><description>D</description></listheader>",
      "  <item><term>a</term><description>primero</description></item>",
      "  <item><description>segundo</description></item>",
      "  <item>tercero</item>",
      "</list>",
      "<code>",
      "  if (a)",
      "    b();",
      "</code>",
      "</summary>",
    );
    expect(doc.summary).toBe(
      "Uno.\n\nDos.\n\n- T: D\n- a: primero\n- segundo\n- tercero\n\n```\nif (a)\n  b();\n```",
    );
  });

  it("un ejemplo que es solo código va sin vallas; con texto, el texto va a la descripción", async () => {
    const only = await docOf("<example>", "<code>", "var a = 1;", "</code>", "</example>");
    expect([only.examples, only.description]).toEqual([["var a = 1;"], ""]);
    const mixed = await docOf("<example>Así:<code>f();</code></example>");
    expect([mixed.examples, mixed.description]).toEqual([["f();"], "Así:"]);
  });
});

describe("R15: mal formado e `inheritdoc`", () => {
  it.each([
    ["<summary>sin cerrar", "sin cerrar"],
    ["<summary>a<c>b</summary>", "a<c>b"],
    ["texto</summary> suelto", "texto suelto"],
    ['<summary>x</summary> <param name="a">y', 'x <param name="a">y'],
    ["<summary>a < b</summary>", "a < b"],
  ])("%s", async (written, summary) => {
    expect((await docOf(written)).summary).toBe(summary);
  });

  it("`<inheritdoc/>` queda en las etiquetas, que es como cuenta como documentado", async () => {
    expect((await docOf("<inheritdoc/>")).tags).toEqual([{ name: "inheritdoc", text: "" }]);
    expect((await docOf('<inheritdoc cref="Base.F"/>')).tags).toEqual([
      { name: "inheritdoc", text: "Base.F" },
    ]);
    expect((await docOf("<summary><inheritdoc/></summary>")).tags).toEqual([
      { name: "inheritdoc", text: "" },
    ]);
  });

  const WORDS = fc.stringMatching(/^w[a-z]{3,6}$/);
  const PIECES = [
    "<summary>",
    "</summary>",
    "<remarks>",
    "</remarks>",
    "<returns>",
    "</returns>",
    '<param name="a">',
    "</param>",
    "<typeparam name='T'>",
    "</typeparam>",
    '<exception cref="E">',
    "</exception>",
    "<example>",
    "</example>",
    "<code>",
    "</code>",
    "<c>",
    "</c>",
    "<para>",
    "</para>",
    "<list>",
    "</list>",
    "<item>",
    "</item>",
    "<term>",
    "</term>",
    "<description>",
    "</description>",
    "<value>",
    "</value>",
    "<inheritdoc/>",
    "<inheritdoc>",
    "</inheritdoc>",
    "<see cref='R'>",
    "</see>",
    "<see cref='R'/>",
    "<paramref name='a'>",
    "</paramref>",
    "<seealso cref='R'>",
    "</seealso>",
    "<otra>",
    "</otra>",
    "<br/>",
    "<",
    ">",
    "</",
    "&",
    "&lt;",
    '"',
    "`",
    "<![CDATA[",
    "]]>",
    "<!--",
    "-->",
    "\n",
  ];

  /** Todas las palabras del comentario están en lo que se ha leído. */
  async function keepsWords(parts: (string | { word: string })[], member: boolean) {
    let text = "";
    for (const part of parts) text += typeof part === "string" ? part : ` ${part.word} `;
    const comment = text
      .split("\n")
      .map((line) => `/// ${line}`)
      .join("\n");
    const source = member ? `class C {\n${comment}\nint P { get; }\n}` : `${comment}\nclass C { }`;
    const { doc } = find(await cs(source), member ? "C.P" : "C");
    const read = JSON.stringify(doc);
    for (const part of parts) if (typeof part !== "string") expect(read).toContain(part.word);
  }

  it("ninguna palabra desaparece, en un tipo o en una propiedad", async () => {
    const part = fc.oneof(
      fc.constantFrom(...PIECES),
      WORDS.map((word) => ({ word })),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(part, { minLength: 1, maxLength: 14 }), fc.boolean(), keepsWords),
      { numRuns: 1500 },
    );
  }, 60_000);
});

describe("R17: `[Obsolete]`", () => {
  it.each([
    ['[Obsolete("Usa B.")]', "Usa B."],
    ['[System.ObsoleteAttribute("Usa B.", true)]', "Usa B."],
    ['[Obsolete(message: "Usa B.", error: false)]', "Usa B."],
    ['[Obsolete(@"Con ""comillas"" y \\")]', 'Con "comillas" y \\'],
    ['[Obsolete("a\\n\\"b\\" \\u0041")]', 'a\n"b" A'],
    ['[Obsolete("""Bruta "x".""")]', 'Bruta "x".'],
    ['[Obsolete("Usa " + "B.")]', "Usa B."],
    ["[Obsolete]", ""],
    ["[Obsolete(Mensajes.Viejo)]", ""],
    ['[Obsolete(DiagnosticId = "X1")]', ""],
  ])("%s", async (attribute, deprecated) => {
    const result = await cs(`${attribute}\nclass C { }`);
    const { doc } = find(result, "C");
    expect([doc?.deprecated, doc?.summary, doc?.format]).toEqual([deprecated, "", "xml"]);
    expect(textAt(`${attribute}\nclass C { }`, doc?.span as never)).toContain("Obsolete");
  });

  it("se junta con el comentario que haya", async () => {
    const result = await cs('/// Algo.\n[Obsolete("No.")]\nclass C { }');
    const { doc } = find(result, "C");
    expect([doc?.summary, doc?.deprecated]).toEqual(["Algo.", "No."]);
  });

  it("otro atributo o con destino no marca nada", async () => {
    expect(find(await cs('[NotObsolete("x")] class C { }'), "C").doc).toBeNull();
    expect(find(await cs('[return: Obsolete("x")] class C { }'), "C").doc).toBeNull();
  });
});

it("la exportación dice que hereda la documentación como se escribe en C#", async () => {
  const stored = await analyze({
    "a.cs": "public class C {\n  /// <inheritdoc/>\n  public void F() { }\n}",
  });
  const out = exportProject(stored, {
    format: "markdown",
    include: { reference: true, diagrams: false },
    readme: null,
  });
  if (!out.ok) throw new Error(out.reason);
  const page = strFromU8(unzipSync(out.bytes)["modulos/a.cs.md"] as Uint8Array);
  expect(page).toContain("Hereda la documentación (`<inheritdoc/>`).");
  expect(page).not.toContain("@inheritDoc");
});
