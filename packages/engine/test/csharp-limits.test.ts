// C# (3.3): topes y tiempo (R21 y R22 de la 1.3).
import { describe, expect, it } from "vitest";
import { analyzeProject, type FileExtraction } from "../src";
import { extract } from "./adapter-helpers";
import { open, projectOf, request } from "./analyze-helpers";

const MB = 1_048_576;
const cs = (source: string) => extract(source, "a.cs");
/** Los de la especificación en local y el triple en CI. */
const limit = (milliseconds: number) => (process.env.CI ? 3 : 1) * milliseconds;

const limits = (result: FileExtraction) =>
  result.diagnostics
    .filter(({ code }) => code === "limit-reached")
    .map(({ params }) => params.limit);

const fields = (count: number) =>
  `class C {\n${Array.from({ length: count }, (_, i) => `int a${i};`).join("\n")}\n}`;

const nested = (levels: number, inner = "") =>
  `${Array.from({ length: levels }, (_, i) => `class C${i} {`).join("")}${inner}${"}".repeat(levels)}`;

describe("topes", () => {
  it("10.000 símbolos caben y uno más no", async () => {
    const fits = await cs(fields(9_999));
    expect(fits.symbols).toHaveLength(10_000);
    expect(fits.diagnostics).toEqual([]);

    const over = await cs(fields(10_000));
    expect(over.symbols).toHaveLength(10_000);
    expect(limits(over)).toEqual(["symbols"]);
  });

  it("32 niveles caben y el 33 no", async () => {
    const fits = await cs(nested(32));
    expect(fits.symbols).toHaveLength(32);
    expect(limits(fits)).toEqual([]);

    const over = await cs(nested(33));
    expect(over.symbols).toHaveLength(32);
    expect(limits(over)).toEqual(["depth"]);
  });

  it("un miembro y un parámetro de `record` cuentan como un nivel", async () => {
    expect(limits(await cs(nested(32, "int x;")))).toEqual(["depth"]);
    expect(limits(await cs(nested(31, "record R(int A);")))).toEqual(["depth"]);
    expect(limits(await cs(nested(31, "class D(int a) {}")))).toEqual(["depth"]);
  });

  it("los `namespace` no cuentan como niveles", async () => {
    const source = `${"namespace n {".repeat(40)}${nested(32)}${"}".repeat(40)}`;
    const result = await cs(source);
    expect(result.symbols).toHaveLength(32);
    expect(limits(result)).toEqual([]);
  });

  it("la firma se recorta a 1.000 caracteres, también la de un campo y la de una propiedad", async () => {
    const name = "a".repeat(2_000);
    const result = await cs(`class C { int ${name}; int P${name} { get; set; } }`);
    expect(result.symbols.slice(1).map(({ signature }) => signature.length)).toEqual([1000, 1000]);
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

/** Un comentario de 1 MB hecho de `unit`, delante de un método. */
const documented = (unit: string) => around("class C {\n/// ", () => unit, "\nvoid F() {}\n}\n");

/** Lo que la especificación pide en 2 s: los comentarios, las directivas y los atributos. */
const TWO_SECONDS: [string, string][] = [
  ["miles de líneas `///`", around("class C {\n", () => "/// a\n", "void F() {}\n}")],
  ["miles de `<param>`", around("class C {\n", () => '/// <param name="a">b</param>\n', "int x;}")],
  ["miles de etiquetas sin cerrar", documented("<c>")],
  ["miles de etiquetas de cierre sueltas", documented("</c>")],
  ["miles de etiquetas anidadas", documented("<c>x<b>")],
  ["anidadas y cerradas", `/// ${"<c>".repeat(50_000)}x${"</c>".repeat(50_000)}\nclass C {}`],
  ["miles de `<`", documented("<")],
  ["miles de etiquetas a medias", documented("<a ")],
  ["miles de atributos a medias", documented("<a b=")],
  ["miles de comillas sin cerrar", documented('<a b="')],
  ["un blanco enorme en una etiqueta", documented(" ")],
  ["miles de `CDATA` sin cerrar", documented("<![CDATA[")],
  ["miles de `&`", documented("&amp")],
  ["miles de `code`", documented("<code>a</code>")],
  ["miles de comillas invertidas", documented("<c>`</c>")],
  ["miles de líneas `/** *`", around("/**\n", () => " *\n", " */\nclass C {}")],
  ["miles de líneas en blanco", around("/// a", () => "\n", "class C {}")],
  ["miles de `#if`", around("", () => "#if A\n", "class C {}")],
  ["miles de `#if` con `#else`", around("", () => "#if A\n#else\n#endif\n", "class C {}")],
  ["`#if` anidados", `${"#if A\n".repeat(50_000)}${"#else\n#endif\n".repeat(50_000)}`],
  ["una línea de `#if` enorme", `#if ${" ".repeat(MB / 2)}"\nclass C {}`],
  ["10.000 atributos", `${"[A(1)]\n".repeat(10_000)}class C {}`],
  ["cadena en bruto sin cerrar", around('class C { string s = """\n', () => "a\n", "")],
  ["cadena en bruto con llaves", around('class C { string s = $$"""\n', () => "{{a}}\n", "")],
  ["genéricos anidados sin cerrar", around("class C { ", () => "A<", " x; }")],
  ["genéricos anidados", `class C { ${"A<".repeat(100_000)}B${">".repeat(100_000)} x; }`],
];

describe("1 MB de comentarios, directivas y atributos: 2 s", () => {
  it.each(TWO_SECONDS)(
    "%s",
    async (_, source) => {
      expect(source.length).toBeLessThanOrEqual(MB);
      const start = performance.now();
      const result = await cs(source);
      expect(performance.now() - start).toBeLessThan(limit(2_000));
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(50 * MB);
    },
    60_000,
  );
});

const HOSTILE: [string, string][] = [
  ["llaves", "{".repeat(MB)],
  // La gramática sola ya tarda más de un segundo.
  ["1 MB de atributos", around("", () => "[A]\n", "class C {}")],
  // Con 1 MB entero en un solo atributo, la gramática aborta el wasm: aquí, algo menos.
  ["un atributo enorme", `[A(${"1,".repeat(350_000)}1)] class C {}`],
  ["paréntesis", `class C { int x = ${"(".repeat(MB / 4)}1${")".repeat(MB / 4)}; }`],
  ["miles de métodos", around("class C {", (i) => `void m${i}(){}`, "}")],
  ["miles de campos en una declaración", around("class C { int ", (i) => `a${i},`, "z; }")],
  [
    "miles de campos con un comentario y un atributo enormes",
    around(
      `class C {\n/// ${"x".repeat(MB / 2)}\n[A("${"y".repeat(MB / 4)}")] int `,
      (i) => `a${i},`,
      "z; }",
    ),
  ],
  ["miles de valores de enum", around("enum E {", (i) => `a${i},`, "}")],
  ["miles de parámetros de `record`", around("record R(", (i) => `int a${i},`, "int z);")],
  [
    "miles de parámetros repetidos en el cuerpo",
    `record R(${fill((i) => `int a${i},`, MB / 2)}int z) { ${fill((i) => `int a${i};`, MB / 3)} }`,
  ],
  ["miles de `throw`", around("class C { void F() {", () => "throw new A();", "} }")],
  ["miles de `if`", around("class C { void F() {", () => "if(a);", "} }")],
  ["miles de sobrecargas", around("class C {", () => "void F(){}", "}")],
  ["miles de tipos", around("", (i) => `public class C${i}{}`, "")],
  ["miles de `namespace`", around("", (i) => `namespace n${i}{class C{}}`, "")],
  ["`namespace` anidados", `${"namespace n{".repeat(40_000)}class C{}${"}".repeat(40_000)}`],
  ["miles de errores", around("class C {", () => "int = ;\n", "}")],
  ["funciones locales", fill((i) => `void f${i}(){}\n`)],
  ["nombres larguísimos", around("class C {", (i) => `int ${"a".repeat(20_000)}${i};`, "}")],
  [
    "una clase de nombre enorme con miles de métodos",
    around(`class ${"A".repeat(MB / 2)} {`, (i) => `void m${i}(){}`, "}"),
  ],
  [
    "un `namespace` de nombre enorme y otro",
    around(
      `namespace ${"a".repeat(MB / 2)} { class X{} } namespace b {`,
      (i) => `class C${i}{}`,
      "}",
    ),
  ],
  ["marcas de conflicto", fill(() => "<<<<<<< a\n=======\n>>>>>>> b\n")],
  // Con 1 MB, la gramática aborta el wasm, como con el atributo.
  ['miles de `$"{`', '$"{'.repeat(200_000)],
  ["ternarios sin cerrar", `class C { object f = ${fill(() => "a?", MB - 40)}a; }`],
];

describe("1 MB hostil", () => {
  it.each(HOSTILE)(
    "%s: termina, no desborda y no pasa de 50 MB",
    async (_, source) => {
      expect(source.length).toBeLessThanOrEqual(MB);
      const start = performance.now();
      const result = await cs(source);
      expect(performance.now() - start).toBeLessThan(limit(10_000));
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(50 * MB);
    },
    60_000,
  );
});

// Por el recorrido entero y con reloj: el ayudante de arriba lo tiene parado, y ahí no corta nada.
describe("con el reloj real", () => {
  const analyze = async (source: string) => {
    const input = await open({ "a.cs": source });
    const start = performance.now();
    const { model } = projectOf(
      await analyzeProject(request(input, { now: () => performance.now() })),
    );
    return { model, took: performance.now() - start };
  };

  // La gramática tarda mucho en rendirse con ellas.
  it.each([['cadenas `@"` sin cerrar', fill(() => '@"""')]])(
    "%s: el límite por archivo las corta",
    async (_, source) => {
      const { model, took } = await analyze(source);
      expect(model.files[0]?.status).toEqual({ kind: "failed", reason: "timeout" });
      expect(took).toBeLessThan(limit(10_000));
    },
    60_000,
  );

  it("10.000 miembros documentados caben en el límite por archivo", async () => {
    const source = `class C {\n${Array.from(
      { length: 9_999 },
      (_, i) => `/// <summary>Método ${i}.</summary>\n[A] public void M${i}(int a) {}\n`,
    ).join("")}}`;
    const { model } = await analyze(source);
    expect(model.symbols).toHaveLength(10_000);
  }, 60_000);
});

// Lo que hace el worker tras una caída: otro proceso, y el archivo saltado.
it.each([
  ["un atributo de 1 MB", `[A(${"1,".repeat(524_000)}1)] class C {}`],
  ['`$"{` repetido', '$"{'.repeat(349_000)],
])("R18: saltando %s, los demás archivos salen", async (_, bad) => {
  const input = await open({ "a.cs": bad, "b.cs": "class B { }", "c.ts": "export const c = 1;" });
  const avoid = { files: [{ path: "a.cs", reason: "crashed" as const }], grammars: [] };
  const { model } = projectOf(await analyzeProject(request(input, { avoid })));
  expect(model.files[0]?.status).toEqual({ kind: "failed", reason: "crashed" });
  expect(model.symbols.map(({ name }) => name)).toEqual(["B", "c"]);
});
