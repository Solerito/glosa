// C# (3.3): casos que buscan romper el blanqueo previo, los comentarios XML, los nombres y el hash.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseXmlDoc } from "../src/adapters/csharp/xml-doc";
import { extract, find, names, textAt } from "./adapter-helpers";

const cs = (source: string) => extract(source, "a.cs");
const BRANCHES = "#if X\n  void A() { }\n#else\n  void B() { }\n#endif\n";

describe("R5: las dos ramas después de una cadena o de un comentario", () => {
  // `@""""` es una comilla sola: se toma por una cadena en bruto que no se cierra nunca.
  it.each([
    ['`@""""`, una comilla', 'string q = @"""";'],
    ['`@""""""`, dos comillas', 'string q = @"""""";'],
    ['`@"""` que sigue en otra línea', 'string q = @"""a\nb";'],
  ])("R5: después de %s salen las dos ramas", async (_, field) => {
    const result = await cs(`class C {\n  ${field}\n${BRANCHES}}`);
    expect(names(result)).toEqual(["C", "C.q", "C.A", "C.B"]);
  });

  it("R5: un apóstrofo en el comentario de `#if` no esconde la rama `#else`", async () => {
    const result = await cs(`class C {\n${BRANCHES.replace("#if X", "#if X // don't")}}`);
    expect(names(result)).toEqual(["C", "C.A", "C.B"]);
  });

  it.each([
    [
      "en cadenas y comentarios",
      'string a = "#if"; string b = @"\n#else\n#endif\n"; /*\n#endif\n*/',
    ],
    ["en una cadena en bruto y un carácter", 'string c = """\n#if Y\n#else\n"""; char d = \'"\';'],
    ["tras una interpolada con comillas", 'string q = $"{(true ? "\\"" : "")}";'],
  ])("R5: las directivas falsas %s no confunden", async (_, fields) => {
    const result = await cs(`class C {\n${fields}\n${BRANCHES}}`);
    expect(names(result).slice(-2)).toEqual(["C.A", "C.B"]);
  });
});

describe("R5: ramas que no se pueden leer juntas pero acaban en `}` o `;`", () => {
  it("R5: dos cuerpos para un método no se llevan la clase entera", async () => {
    const result = await cs(
      "class C {\n void F()\n#if X\n { }\n#else\n { }\n#endif\n void G() { }\n}",
    );
    expect(names(result)).toEqual(["C", "C.F", "C.G"]);
  });

  it("R5: dos valores para un campo no se llevan el campo", async () => {
    const result = await cs(
      "class C {\n int[] a =\n#if X\n new[] { 1 }\n#else\n new[] { 2 }\n#endif\n ;\n void G() { }\n}",
    );
    expect(names(result)).toEqual(["C", "C.a", "C.G"]);
  });

  it("R5: dos `namespace` de archivo no dejan el archivo sin símbolos", async () => {
    const result = await cs(
      "#if X\nnamespace A;\n#else\nnamespace B;\n#endif\nclass C { void G() { } }",
    );
    expect(names(result)).toEqual(["C", "C.G"]);
  });
});

describe("posiciones: las del archivo original", () => {
  it("R5: con BOM, CRLF, emojis y directivas, `nameSpan` y la línea coinciden", async () => {
    const name = fc.constantFrom("Alfa", "Año", "Ñu", "𝑥y", "_b2");
    const filler = fc.constantFrom(
      "",
      "// 😀 #if\n",
      '  string s = "😀#else";\n',
      "#region 𝔘\n#endregion\n",
      "#if Z // nota\n#else\n#endif\n",
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(filler, name), { minLength: 1, maxLength: 5 }),
        fc.boolean(),
        fc.boolean(),
        async (parts, crlf, bom) => {
          const body = parts
            .map(
              ([before, id], i) =>
                `${before}#if A\n  void ${id}${i}() { }\n#else\n  int ${id}x${i};\n#endif\n`,
            )
            .join("");
          let source = `class C {\n${body}}\n`;
          if (crlf) source = source.replaceAll("\n", "\r\n");
          if (bom) source = `\uFEFF${source}`;
          const result = await cs(source);
          const members = result.symbols.slice(1).filter(({ name: n }) => n !== "s");
          expect(members).toHaveLength(parts.length * 2);
          for (const symbol of result.symbols) {
            expect(textAt(source, symbol.nameSpan)).toBe(symbol.name);
            const before = source.slice(0, symbol.nameSpan.startOffset);
            expect(symbol.nameSpan.startLine).toBe(before.split("\n").length);
          }
          expect(new Set(result.symbols.map(({ id }) => id)).size).toBe(result.symbols.length);
        },
      ),
      { numRuns: 60 },
    );
  }, 60_000);
});

describe("R13 a R15: nada se pierde del comentario", () => {
  it("R14: el código de un `<example>` dentro de `<remarks>` no desaparece", () => {
    const doc = parseXmlDoc("<remarks>Uso: <example><code>var x = 1;</code></example></remarks>");
    expect(JSON.stringify(doc)).toContain("var x = 1;");
  });

  it("R14: el código de un `<example>` dentro de `<summary>` no desaparece", () => {
    const doc = parseXmlDoc("<summary>S <example><code>var x = 1;</code></example></summary>");
    expect(JSON.stringify(doc)).toContain("var x = 1;");
  });

  it("R14: una `<list>` dentro de otra conserva sus saltos", () => {
    const doc = parseXmlDoc(
      "<summary><list><item><description>uno<list><item>dos</item></list></description></item></list></summary>",
    );
    expect(doc.summary).toMatch(/uno\s*\n\s*- dos/);
  });

  it("R14: dos `<term>` de un elemento no se pegan", () => {
    const doc = parseXmlDoc(
      "<summary><list><item><term>a</term><term>b</term></item></list></summary>",
    );
    expect(doc.summary).not.toContain("ab");
  });

  // Sin `<example>`, que es el fallo de arriba.
  it("R15: propiedad: ninguna palabra se pierde, con etiquetas sueltas o sin cerrar", async () => {
    const tags = [
      "summary",
      "remarks",
      "param",
      "returns",
      "exception",
      "c",
      "para",
      "list",
      "item",
      "term",
      "see",
      "value",
      "typeparam",
      "otra",
    ];
    const piece = fc.oneof(
      { weight: 3, arbitrary: fc.constant({ word: true, text: "" }) },
      {
        weight: 4,
        arbitrary: fc
          .tuple(
            fc.constantFrom(...tags),
            fc.constantFrom("<", "</"),
            fc.constantFrom(">", "/>", ""),
          )
          .map(([tag, open, close]) => ({ word: false, text: `${open}${tag}${close}` })),
      },
    );
    await fc.assert(
      fc.asyncProperty(fc.array(piece, { maxLength: 16 }), async (pieces) => {
        const words: string[] = [];
        const written = pieces.map(({ word, text }, i) => {
          if (!word) return text;
          words.push(`w${i}w`);
          return ` w${i}w `;
        });
        const doc = JSON.stringify(parseXmlDoc(written.join("")));
        for (const word of words) expect(doc).toContain(word);
      }),
      { numRuns: 1000 },
    );
  });
});

describe("implementación explícita", () => {
  it("R3: el nombre va en una línea aunque la interfaz no quepa en una", async () => {
    const result = await cs("class C {\n void IDictionary<string,\n     int>.Add() { }\n}");
    expect(result.symbols[1]?.name).not.toContain("\n");
  });

  it("R3: los espacios alrededor del punto no son parte del nombre", async () => {
    const result = await cs("class C { int I . P => 1; }");
    expect(names(result)).toEqual(["C", "C.I.P"]);
  });
});

describe("R16: el hash y los comentarios XML", () => {
  it("R16: un `///` en una rama que la gramática no lee no cambia `hashText`", async () => {
    const source =
      "class C {\n#if X\n void F() { if (a) {\n#else\n void F() { if (b) {\n#endif\n } }\n}\n";
    const documented = source.replace("#else\n", "#else\n /// doc\n");
    const [before, after] = [await cs(source), await cs(documented)];
    expect(find(after, "C.F").hashText).toBe(find(before, "C.F").hashText);
  });

  it("R16: cambiar el código de cualquiera de las dos ramas cambia `hashText`", async () => {
    const source = (a: number, b: number) =>
      `class C {\n void F() {\n#if X\n G(${a});\n#else\n G(${b});\n#endif\n }\n}`;
    const hash = async (a: number, b: number) => find(await cs(source(a, b)), "C.F").hashText;
    expect(await hash(3, 2)).not.toBe(await hash(1, 2));
    expect(await hash(1, 3)).not.toBe(await hash(1, 2));
  });
});
