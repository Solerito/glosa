// Comentarios y firmas (3.10, R13). Los resultados están escritos a mano.
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { exportProject } from "../src";
import { extract, find } from "./adapter-helpers";
import { analyze } from "./analyze-helpers";

/** El comentario de `f`, con un `import` delante para que no sea el del archivo. */
async function jsdoc(...lines: string[]) {
  const comment = `/**\n${lines.map((line) => ` * ${line}`.trimEnd()).join("\n")}\n */`;
  const result = await extract(`const z = 1;\n${comment}\nfunction f() {}`, "a.ts");
  const { doc } = find(result, "f");
  if (!doc) throw new Error("sin comentario");
  return doc;
}

const prose = async (...lines: string[]) => {
  const { summary, description, tags } = await jsdoc(...lines);
  return { summary, description, tags };
};

describe("JSDoc: la descripción escrita con etiqueta", () => {
  it.each(["description", "desc", "summary", "classdesc"])("`@%s` es el resumen", async (tag) => {
    expect(await prose(`@${tag} Lee un archivo.`)).toEqual({
      summary: "Lee un archivo.",
      description: "",
      tags: [],
    });
  });

  it("el primer párrafo es el resumen y los demás, la descripción", async () => {
    expect(await prose("@description", "Uno.", "", "Dos.")).toEqual({
      summary: "Uno.",
      description: "Dos.",
      tags: [],
    });
  });

  it("el texto sin etiqueta va delante", async () => {
    expect(await prose("Suelto.", "@description Con etiqueta.")).toEqual({
      summary: "Suelto.",
      description: "Con etiqueta.",
      tags: [],
    });
  });

  it("`@summary` es el resumen aunque haya texto delante", async () => {
    expect(await prose("Suelto.", "@description Larga.", "@summary Corta.")).toEqual({
      summary: "Corta.",
      description: "Suelto.\n\nLarga.",
      tags: [],
    });
  });

  it("varias, en el orden en que están y sin perder ninguna", async () => {
    expect(await prose("@classdesc Uno.", "@desc Dos.", "@description Tres.")).toEqual({
      summary: "Uno.",
      description: "Dos.\n\nTres.",
      tags: [],
    });
    expect(await prose("@summary A.", "@summary B.")).toEqual({
      summary: "A.",
      description: "B.",
      tags: [],
    });
  });

  it("lo alineado bajo la etiqueta no es código", async () => {
    const aligned = ["@description Uno,", "             y sigue.", "", "             Dos."];
    expect(await prose(...aligned)).toEqual({
      summary: "Uno,\ny sigue.",
      description: "Dos.",
      tags: [],
    });
    expect((await prose("@description", "    Sangrado.")).summary).toBe("Sangrado.");
  });

  it("el código de debajo de la descripción conserva su sangría", async () => {
    const doc = await prose("@description Así:", "", "    f();");
    expect([doc.summary, doc.description]).toEqual(["Así:", "    f();"]);
  });

  it("cuenta como documentado", async () => {
    const stored = await analyze({ "a.ts": "/** @description Algo. */\nexport function f() {}\n" });
    expect(stored.model.coverage).toMatchObject({ documented: 1, total: 1 });
  });

  it("no tapa lo que dice del archivo un `@fileoverview`", async () => {
    const source = "/**\n * @fileoverview Utilidades.\n * @description Más.\n */\nimport 'x';\n";
    const stored = await analyze({ "a.ts": `${source}export const a = 1;\n` });
    expect(stored.model.modules[0]?.doc).toMatchObject({
      summary: "Utilidades.",
      description: "Más.",
    });
  });

  it("las demás etiquetas siguen aparte", async () => {
    expect(await prose("Texto.", "@remarks Nota.", "@descriptor x", "@since 1")).toEqual({
      summary: "Texto.",
      description: "",
      tags: [
        { name: "remarks", text: "Nota." },
        { name: "descriptor", text: "x" },
        { name: "since", text: "1" },
      ],
    });
  });

  it("un nombre de paquete no es la etiqueta", async () => {
    expect(await prose("Texto.", "@desc/paquete")).toMatchObject({
      summary: "Texto.",
      tags: [{ name: "desc", text: "/paquete" }],
    });
  });
});

describe("JSDoc: la sangría de un `@example`", () => {
  const code = ["@example", "  if (x) {", "    y();", "  }"];

  it("no la quita el primer texto, aunque esté más sangrado", async () => {
    const doc = await jsdoc("    Sangrado.", ...code);
    expect([doc.summary, doc.examples]).toEqual(["Sangrado.", ["if (x) {\n  y();\n}"]]);
  });

  it("con el código en la línea de la etiqueta", async () => {
    const doc = await jsdoc("    Sangrado.", "@example if (x) {", "  y();", "}");
    expect(doc.examples).toEqual(["if (x) {\n  y();\n}"]);
  });

  it("cada ejemplo, con la suya, y lo que va detrás se lee igual", async () => {
    const doc = await jsdoc("    Sangrado.", ...code, "@example", "      z();", "@returns Algo.");
    expect(doc.examples).toEqual(["if (x) {\n  y();\n}", "  z();"]);
    expect(doc.returns).toBe("Algo.");
  });

  it("sin texto sangrado, como estaba", async () => {
    expect((await jsdoc("Normal.", ...code)).examples).toEqual(["  if (x) {\n    y();\n  }"]);
    expect((await jsdoc(...code)).examples).toEqual(["  if (x) {\n    y();\n  }"]);
  });
});

describe("firmas: una comilla dentro de una expresión regular", () => {
  const signature = async (source: string, path = "a.ts") =>
    find(await extract(source, path), "f").signature;

  it("no abre un texto", async () => {
    expect(await signature("function f(a = /'/,   b = 'x') {}")).toBe(
      "function f(a = /'/, b = 'x')",
    );
    expect(await signature('function f(a = /"/g,\n    b = 1) {}', "a.js")).toBe(
      'function f(a = /"/g, b = 1)',
    );
    expect(await signature("const f = (a = /[`]/,\n  b = 2) => a;")).toBe(
      "const f = (a = /[`]/, b = 2)",
    );
  });

  it("y los textos de después siguen enteros", async () => {
    expect(await signature("function f(a = /'/, b = ' x  y ') {}")).toBe(
      "function f(a = /'/, b = ' x  y ')",
    );
  });

  it("en un método y en una línea con un comentario", async () => {
    const source = "class A { f(a = /'/ /* n */,   b = 'x  y') {} }";
    const found = find(await extract(source, "a.ts"), "A.f");
    expect(found.signature).toBe("f(a = /'/ , b = 'x  y')");
  });

  it("una división y un texto con barras, como estaban", async () => {
    expect(await signature("function f(a = 1 /  2,   b = '/  /', c = 4 / 2) {}")).toBe(
      "function f(a = 1 / 2, b = '/  /', c = 4 / 2)",
    );
  });
});

/** La página de `a.cs` tal como sale en el zip. */
async function page(source: string, path = "a.cs") {
  const stored = await analyze({ [path]: source });
  const out = exportProject(stored, {
    format: "markdown",
    include: { reference: true, diagrams: false },
    readme: null,
  });
  if (!out.ok) throw new Error(out.reason);
  return strFromU8(unzipSync(out.bytes)[`modulos/${path}.md`] as Uint8Array);
}

const commented = (...lines: string[]) =>
  `${lines.map((line) => `/// ${line}`).join("\n")}\npublic class C { }\n`;

describe("XML: pintado, el código de un elemento de lista queda dentro de él", () => {
  const item = ["<item>Uno <code>", "if (a)", "  b();", "</code></item>"];

  it("y la lista no se parte", async () => {
    const lines = ["<summary><list>", ...item, "<item>Dos</item></list></summary>"];
    expect(await page(commented(...lines))).toContain(
      "- Uno\n\n  ```\n  if (a)\n    b();\n  ```\n\n- Dos",
    );
  });

  it("el texto y la sublista que siguen no suben de nivel", async () => {
    const lines = [
      "<summary><list>",
      "<item>Uno <code>x();</code> después",
      "<list><item>Sub</item></list></item>",
      "</list></summary>",
    ];
    expect(await page(commented(...lines))).toContain(
      "- Uno\n\n  ```\n  x();\n  ```\n\n  después\n  - Sub",
    );
  });

  it("también en una sublista y en `returns`", async () => {
    const lines = [
      "<returns><list><item>Fuera<list>",
      "<item>Dentro <code>x();</code></item>",
      "</list></item></list></returns>",
    ];
    expect(await page(commented(...lines))).toContain(
      "- Fuera\n  - Dentro\n\n    ```\n    x();\n    ```",
    );
  });

  it("un elemento que es solo código y el texto de detrás de la lista, como estaban", async () => {
    const lines = [
      "<summary><list><item>A</item><item><code>x();</code></item></list>",
      "Fin.</summary>",
    ];
    expect(await page(commented(...lines))).toContain("- A\n\n```\nx();\n```\n\nFin.");
  });

  it("en un comentario que no es XML, una valla en la columna 0 sigue fuera de la lista", async () => {
    const source = "/**\n * - uno\n * ```\n * x\n * ```\n */\nexport function f() {}\n";
    expect(await page(source, "a.ts")).toContain("- uno\n\n```\nx\n```");
  });
});

/** De cada parámetro o fila de un docstring de Google, su nombre y su texto. */
async function google(...args: string[]) {
  const body = args.map((line) => `        ${line}`).join("\n");
  const source = `def f(a):\n    """Resumen.\n\n    Args:\n${body}\n    """\n`;
  const { doc } = find(await extract(source, "a.py"), "f");
  return doc?.params.map(({ name, text }) => [name, text]);
}

describe("Google: una entrada que no es una lista de nombres", () => {
  it("es una fila propia y no cambia el texto de la anterior", async () => {
    expect(await google("a: primero", "width, height in pixels: el tamaño", "    en dos")).toEqual([
      ["a", "primero"],
      ["width, height in pixels", "el tamaño\nen dos"],
    ]);
  });

  it("de primera, sin parámetros antes, el bloque se queda en la descripción", async () => {
    expect(await google("width, height in pixels: el tamaño", "a: otro")).toEqual([]);
  });

  it("lo que sigue al texto de un parámetro, como estaba", async () => {
    expect(await google("a: primero", "Note that: sigue", "y esto, también")).toEqual([
      ["a", "primero\nNote that: sigue\ny esto, también"],
    ]);
    expect(await google("x, y: los dos")).toEqual([
      ["x", "los dos"],
      ["y", "los dos"],
    ]);
  });
});

describe("C#: los `<param>` de un `record`", () => {
  const cs = (source: string) => extract(source, "a.cs");
  const said = async (source: string, name: string) => {
    const { doc } = find(await cs(source), name);
    return doc && [doc.summary, doc.params.map((param) => param.name)];
  };

  it("llegan a las propiedades que crea, y el tipo los conserva", async () => {
    const source = `/// <summary>Un punto.</summary>
/// <param name="X">La x.</param>
/// <param name="@Y">La <c>y</c>.</param>
public record Point(int X, int Y, int Z);`;
    expect(await said(source, "Point")).toEqual(["Un punto.", ["X", "Y"]]);
    expect(await said(source, "Point.X")).toEqual(["La x.", []]);
    expect(await said(source, "Point.Y")).toEqual(["La `y`.", []]);
    expect(await said(source, "Point.Z")).toBeNull();
    const { doc } = find(await cs(source), "Point.X");
    expect([doc?.format, doc?.span.startLine]).toEqual(["xml", 1]);
  });

  it("un `record struct` también", async () => {
    const source = '/// <param name="X">La x.</param>\nrecord struct P(int X);';
    expect(await said(source, "P.X")).toEqual(["La x.", []]);
  });

  it("la propiedad escrita aparte, con su comentario, manda", async () => {
    const source = `/// <param name="X">Del record.</param>
record R(int X) {
  /// <summary>La suya.</summary>
  public int X { get; } = X;
}`;
    expect(await said(source, "R.X")).toEqual(["La suya.", []]);
    expect(await said(source, "R")).toEqual(["", ["X"]]);
  });

  it("y sin comentario, lo recibe, también si es obsoleta", async () => {
    const source = `/// <param name="X">Del record.</param>
/// <param name="Y">La y.</param>
record R(int X, int Y) {
  public int X { get; } = X;
  [System.Obsolete("vieja")]
  public int Y { get; } = Y;
}`;
    expect(await said(source, "R.X")).toEqual(["Del record.", []]);
    const { doc } = find(await cs(source), "R.Y");
    expect([doc?.summary, doc?.deprecated]).toEqual(["La y.", "vieja"]);
    expect(await said(source, "R")).toEqual(["", ["X", "Y"]]);
  });

  it("a una propiedad privada o a un campo escritos aparte no se les pone", async () => {
    const source = `/// <param name="X">La x.</param>
/// <param name="Y">La y.</param>
/// <param name="nada">Otra.</param>
record R(int X, int Y) {
  private int X { get; } = X;
  public int Y = Y;
}`;
    expect(await said(source, "R.X")).toBeNull();
    expect(await said(source, "R.Y")).toBeNull();
  });

  it("repetidos, se juntan y se copian una sola vez", async () => {
    const source = `/// <param name="X">Uno.</param>
/// <param name="X">Dos.</param>
record R(int X, int X);`;
    const result = await cs(source);
    const texts = result.symbols.flatMap(({ name, doc }) => (name === "X" ? [doc?.summary] : []));
    expect(texts).toEqual(["Uno.\n\nDos.", undefined]);
  });

  it("una clase con constructor principal, como estaba", async () => {
    const source = '/// <param name="x">La x.</param>\nclass A(int x) { public int x = x; }';
    expect(find(await cs(source), "A.A").doc?.params).toEqual([{ name: "x", text: "La x." }]);
    expect(find(await cs(source), "A.x").doc).toBeNull();
  });
});

describe("JSDoc: lo alineado bajo una etiqueta de texto es texto", () => {
  it.each(["description", "desc", "summary", "classdesc"])(
    "el segundo párrafo de `@%s`",
    async (tag) => {
      const pad = " ".repeat(tag.length + 2);
      const said = await prose(`@${tag} Primero.`, "", `${pad}Segundo, alineado.`);
      expect([said.summary, said.description].filter(Boolean).join("\n\n")).toBe(
        "Primero.\n\nSegundo, alineado.",
      );
    },
  );

  const PAD = " ".repeat("@description ".length);
  const written = async (...lines: string[]) => {
    const { summary, description } = await prose(...lines);
    return [summary, description].filter(Boolean).join("\n\n");
  };

  it("una lista alineada", async () => {
    const said = await written(
      "@description Pasos:",
      "",
      `${PAD}- uno`,
      `${PAD}  sigue`,
      `${PAD}- dos`,
    );
    expect(said).toBe("Pasos:\n\n- uno\n  sigue\n- dos");
  });

  it("el código sangrado cuatro más que el texto alineado sigue siendo código", async () => {
    const said = await written("@description Texto.", "", `${PAD}Así:`, "", `${PAD}    a();`);
    expect(said).toBe("Texto.\n\nAsí:\n\n    a();");
  });

  it("el código sangrado sin llegar a la alineación no se toca", async () => {
    expect(await written("@description Texto.", "", "    a();")).toBe("Texto.\n\n    a();");
  });

  it("lo de dentro de una valla sin alinear conserva su sangría", async () => {
    const deep = `${" ".repeat(20)}b();`;
    const said = await written("@description Texto.", "", "```js", deep, "```");
    expect(said).toBe(`Texto.\n\n\`\`\`js\n${deep}\n\`\`\``);
  });

  it("un `@example` se queda como está", async () => {
    const doc = await jsdoc("@example", "if (a) {", "               b();", "}");
    expect(doc.examples).toEqual(["if (a) {\n               b();\n}"]);
  });
});

describe("JSDoc: dos puntos tras una etiqueta de texto", () => {
  it.each(["description", "desc", "summary", "classdesc"])("`@%s:`", async (tag) => {
    expect((await prose(`@${tag}: Lee un archivo.`)).summary).toBe("Lee un archivo.");
  });

  it("con el texto debajo", async () => {
    expect((await prose("@description:", "Lee.")).summary).toBe("Lee.");
  });

  it("pegados a una palabra son parte del texto", async () => {
    expect((await prose("@description :root y sus colores.")).summary).toBe(":root y sus colores.");
  });
});
