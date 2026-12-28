// Fallos del repaso (3.9) al leer los comentarios de documentación y las firmas. El número es el de
// la fila.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { extract, find } from "./adapter-helpers";

/** El comentario de `function f() {}` con `lines` dentro de un `/** *\/`. */
async function js(...lines: string[]) {
  const comment = ["/**", ...lines.map((line) => (line === "" ? " *" : ` * ${line}`)), " */"];
  const { doc } = find(await extract(`${comment.join("\n")}\nexport function f() {}`), "f");
  if (!doc) throw new Error("sin comentario");
  return doc;
}

/** El docstring de `def f(…)` con esas líneas, sangradas como se escribirían. */
async function py(lines: string[], header = "def f(a, b)") {
  const body = lines.map((line) => (line === "" ? "" : `    ${line}`)).join("\n");
  const source = `${header}:\n    r"""\n${body}\n    """\n`;
  const { doc } = find(await extract(source, "a.py"), "f");
  if (!doc) throw new Error("sin comentario");
  return doc;
}

async function cs(...lines: string[]) {
  const source = `${lines.map((line) => `/// ${line}`).join("\n")}\nclass C { }`;
  const { doc } = find(await extract(source, "a.cs"), "C");
  if (!doc) throw new Error("sin comentario");
  return doc;
}

const rows = (params: { name: string; text: string }[]) =>
  params.map(({ name, text }) => `${name}: ${text}`);

describe("fallo 44: nombres de parámetro escapados", () => {
  const header = "def f(*args, **kwargs)";

  it.each([
    ["Sphinx", [":param \\*args: unos", ":param \\*\\*kwargs: otros"]],
    ["Sphinx sin barra", [":param *args: unos", ":param **kwargs: otros"]],
    ["Google", ["Args:", "    \\*args: unos", "    \\*\\*kwargs: otros"]],
    ["NumPy", ["Parameters", "----------", "\\*args", "    unos", "\\*\\*kwargs", "    otros"]],
    ["Epytext", ["@param \\*args: unos", "@param \\*\\*kwargs: otros"]],
  ])("%s: una fila por parámetro, con su texto", async (_, lines) => {
    const doc = await py(["Resumen.", "", ...lines], header);
    expect(rows(doc.params)).toEqual(["args: unos", "kwargs: otros"]);
  });

  it.each([
    ["Sphinx", [":param type\\_: la clase", ":type type\\_: str"]],
    ["Google", ["Args:", "    type\\_ (str): la clase"]],
    ["NumPy", ["Parameters", "----------", "type\\_ : str", "    la clase"]],
  ])("%s: `type\\_` es `type_`", async (_, lines) => {
    const result = await extract(
      `def f(type_):\n    r"""R.\n\n${lines.map((line) => `    ${line}`).join("\n")}\n    """\n`,
      "a.py",
    );
    const { doc, callable } = find(result, "f");
    expect(rows(doc?.params ?? [])).toEqual(["type_: la clase"]);
    expect(callable?.parameters[0]?.type?.text).toBe("str");
  });

  it("sin `r`, con la barra doble del código, igual", async () => {
    const source = 'def f(*args):\n    """R.\n\n    :param \\\\*args: unos\n    """\n';
    const { doc } = find(await extract(source, "a.py"), "f");
    expect(rows(doc?.params ?? [])).toEqual(["args: unos"]);
  });
});

describe("fallo 86: varios nombres en una cabecera", () => {
  it.each([
    ["NumPy", ["Parameters", "----------", "x1, x2 : array_like", "    los datos"]],
    ["Google", ["Args:", "    x1, x2 (array_like): los datos"]],
    ["Sphinx", [":param x1, x2: los datos", ":type x1, x2: array_like"]],
  ])("%s: dos filas, cada una con el texto y el tipo", async (_, lines) => {
    const result = await extract(
      `def f(x1, x2):\n    """R.\n\n${lines.map((line) => `    ${line}`).join("\n")}\n    """\n`,
      "a.py",
    );
    const { doc, callable } = find(result, "f");
    expect(rows(doc?.params ?? [])).toEqual(["x1: los datos", "x2: los datos"]);
    expect(callable?.parameters.map(({ type }) => type?.text)).toEqual([
      "array_like",
      "array_like",
    ]);
  });

  it("una frase con una coma no son nombres, y no se pierde", async () => {
    const doc = await py(["Resumen.", "", "Args:", "    Ver esto, y aquello: nada"]);
    expect(doc.params).toEqual([]);
    expect(doc.description).toContain("Ver esto, y aquello: nada");
  });
});

describe("fallo 132: una etiqueta que no está en la lista detrás de un `@example`", () => {
  it.each([
    ["con valla", ["```ts", "@Injectable()", "class A {}", "```"]],
    ["sin valla", ["@Injectable()", "class A {}"]],
  ])("%s: el ejemplo sale limpio y la etiqueta va a `tags`", async (_, code) => {
    const doc = await js("R.", "", "@example", ...code, "", "@publicApi");
    expect(doc.examples).toEqual([code.join("\n")]);
    expect(doc.tags).toEqual([{ name: "publicApi", text: "" }]);
  });

  it("con texto y detrás de una valla, y varias seguidas", async () => {
    const doc = await js("@example", "```", "a();", "```", "@usageNotes Así.", "@publicApi");
    expect(doc.examples).toEqual(["```\na();\n```"]);
    expect(doc.tags.map(({ name }) => name)).toEqual(["usageNotes", "publicApi"]);
  });

  it("sin valla, delante de otra conocida", async () => {
    const doc = await js("@example", "a();", "@publicApi", "@returns nada");
    expect([doc.examples, doc.returns]).toEqual([["a();"], "nada"]);
    expect(doc.tags.map(({ name }) => name)).toEqual(["publicApi"]);
  });

  it.each([
    ["sin paréntesis y con su clase debajo", ["@frozen", "class A {}"]],
    ["en la línea de lo que decora", ["@observable count = 0;"]],
    ["dos seguidos", ["@frozen", "@Component({", "})", "class A {}"]],
  ])("un decorador %s se queda en el ejemplo", async (_, code) => {
    const doc = await js("@example", ...code);
    expect([doc.examples, doc.tags]).toEqual([[code.join("\n")], []]);
  });
});

describe("fallo 163: un decorador no es una etiqueta", () => {
  it("dentro de una valla, fuera de `@example`: el comentario sale entero", async () => {
    const code = ["```ts", "@Module({", "  imports: [],", "})", "class A {}", "```"];
    const doc = await js("Resumen.", "", "Uso:", ...code, "", "Y más.");
    expect(doc.description).toBe(["Uso:", ...code, "", "Y más."].join("\n"));
    expect(doc.tags).toEqual([]);
  });

  it("`@property()` dentro de un `@example`, con valla y sin ella", async () => {
    for (const code of [
      ["```ts", "@property()", "name: string;", "```"],
      ["@property()", "name: string;"],
    ]) {
      const doc = await js("@example", ...code);
      expect([doc.examples, doc.tags]).toEqual([[code.join("\n")], []]);
    }
  });

  it.each(["@Module({ imports: [] })", "@app.get('/x')", "@nestjs/common hace falta."])(
    "`%s` en la descripción, sin valla, no desaparece",
    async (line) => {
      const doc = await js("Resumen.", "", "Uso:", line);
      expect(doc.description).toBe(`Uso:\n${line}`);
      expect(doc.tags).toEqual([]);
    },
  );

  it("las etiquetas de siempre siguen siéndolo", async () => {
    const doc = await js("R.", "@deprecated.", "@param{string} a - x", "@returns{number}");
    expect([doc.deprecated, doc.params, doc.returns]).toEqual([
      ".",
      [{ name: "a", text: "x" }],
      "",
    ]);
  });

  it("una valla sin cerrar no se come las etiquetas", async () => {
    const doc = await js("R.", "```", "a();", "@param a x", "@returns y");
    expect([doc.params, doc.returns]).toEqual([[{ name: "a", text: "x" }], "y"]);
  });
});

describe("fallo 144: código sangrado justo detrás del resumen", () => {
  it("en TypeScript conserva la sangría de la primera línea", async () => {
    const doc = await js("Resumen.", "", "    a = **x**", "    b = 2", "", "Fin.");
    expect(doc.description).toBe("    a = **x**\n    b = 2\n\nFin.");
  });

  it("en Python también", async () => {
    const doc = await py(["Resumen.", "", "    a = **x**", "    b = 2", "", "Fin."]);
    expect(doc.description).toBe("    a = **x**\n    b = 2\n\nFin.");
  });

  it("y en el docstring del módulo, que no tiene secciones", async () => {
    const result = await extract('"""Resumen.\n\n    a = 1\n\nFin.\n"""\n', "a.py");
    expect(result.module.doc?.description).toBe("    a = 1\n\nFin.");
  });

  it("menos de cuatro espacios no son código, y se quitan como antes", async () => {
    const doc = await js("Resumen.", "", "  texto");
    expect(doc.description).toBe("texto");
  });
});

describe("fallo 154: un bloque entre vallas con una línea en blanco no se parte", () => {
  const code = ["```", "a();", "", "b();", "```"];

  it.each([
    ["al principio", code],
    ["con `Uso:` delante", ["Uso:", ...code]],
    ["con `~~~`", ["~~~", "a();", "", "b();", "~~~"]],
  ])("en TypeScript, %s", async (_, block) => {
    const doc = await js(...block, "", "Después.");
    expect([doc.summary, doc.description]).toEqual([block.join("\n"), "Después."]);
  });

  it.each([
    ["al principio", code],
    ["con `Uso:` delante", ["Uso:", ...code]],
  ])("en Python, %s", async (_, block) => {
    const doc = await py([...block, "", "Después."]);
    expect([doc.summary, doc.description]).toEqual([block.join("\n"), "Después."]);
  });

  it("en el docstring del módulo", async () => {
    const result = await extract(`"""${code.join("\n")}\n\nDespués.\n"""\n`, "a.py");
    expect(result.module.doc?.summary).toBe(code.join("\n"));
  });
});

describe("fallo 165: qué es una valla", () => {
  it.each([
    ["código cerrado en su línea", ["```codigo``` y más."]],
    ["cuatro acentos con otra dentro", ["````", "```", "x", "````"]],
    ["`~~~`", ["~~~", "```", "~~~"]],
    ["sin cerrar", ["```", "x"]],
  ])("en Python, %s: `Args:` se sigue leyendo", async (_, lines) => {
    const doc = await py(["Resumen.", "", ...lines, "", "Args:", "    a: uno"]);
    expect(rows(doc.params)).toEqual(["a: uno"]);
    expect(doc.description).toBe(lines.join("\n"));
  });

  it.each([
    ["```", "```"],
    ["````", "````"],
    ["~~~", "~~~"],
  ])("lo de dentro de `%s` no es una sección", async (open, close) => {
    const lines = [open, "Args:", "    a: no", close];
    const doc = await py(["Resumen.", "", ...lines]);
    expect([doc.params, doc.description]).toEqual([[], lines.join("\n")]);
  });

  it("ni corta una sección subrayada de NumPy", async () => {
    const doc = await py(["R.", "", "Notes", "-----", "```", "Returns", "-------", "```"]);
    expect([doc.returns, doc.description]).toEqual([
      null,
      "-----\n```\nReturns\n-------\n```".replace("-----", "Notes\n-----"),
    ]);
  });

  it("una línea con acentos cerrados no protege un rol de Sphinx", async () => {
    const doc = await py(["R.", "", "```a``` b", "", "Usa :func:`f`."]);
    expect(doc.description).toBe("```a``` b\n\nUsa `f`.");
  });
});

describe("fallo 166: los asteriscos del principio de un comentario de una línea", () => {
  it.each(["**Nota:** no tocar.", "*.json: los que lee.", "*a* y b"])("`%s`", async (text) => {
    const inTs = find(await extract(`/** ${text} */\nexport function f() {}`), "f");
    const inCs = find(await extract(`/** ${text} */\nclass C { }`, "a.cs"), "C");
    expect([inTs.doc?.summary, inCs.doc?.summary]).toEqual([text, text]);
  });

  it("los pegados a `/**` son adorno, como antes", async () => {
    const result = await extract("/*** Título ***/\nexport function f() {}");
    expect(find(result, "f").doc?.summary).toBe("Título");
  });
});

describe("fallo 167: el guion de un `@param`", () => {
  it.each([
    ["@param limite -1 quita el tope", "-1 quita el tope"],
    ["@param limite - texto", "texto"],
    ["@param limite -\n texto", "texto"],
    ["@param limite --force lo salta", "--force lo salta"],
    ["@param limite\n- uno\n- dos", "- uno\n- dos"],
    ["@param limite - \n- uno", "- uno"],
    ["@param [limite=1] -2 no", "-2 no"],
  ])("`%s`", async (written, text) => {
    const doc = await js(...written.split("\n"));
    expect(doc.params).toEqual([{ name: "limite", text }]);
  });
});

describe("fallo 168: un `<code>` dentro de un elemento de lista", () => {
  const code = "var a = 1;\n\n- b";
  const written = ["<code>", "var a = 1;", "", "- b", "</code>"];
  const block = `\`\`\`\n${code}\n\`\`\``;

  it.each([
    ["en `description`", ["<item><description>Así:", ...written, "Fin.</description></item>"]],
    ["en el `item`", ["<item>Así:", ...written, "Fin.</item>"]],
  ])("%s conserva sus líneas", async (_, item) => {
    const doc = await cs("<summary>", "<list>", ...item, "</list>", "</summary>");
    expect(doc.summary).toBe(`- Así:\n${block}\nFin.`);
  });

  it("con término, y con solo código", async () => {
    const doc = await cs(
      "<summary><list>",
      "<item><term>Uno</term><description>",
      ...written,
      "</description></item>",
      "<item>",
      ...written,
      "</item>",
      "</list></summary>",
    );
    expect(doc.summary).toBe(`- Uno:\n${block}\n\n${block}`);
  });

  it("el texto sin código sigue en una línea", async () => {
    const doc = await cs("<summary><list>", "<item>uno", "dos</item>", "</list></summary>");
    expect(doc.summary).toBe("- uno dos");
  });
});

describe("fallo 128: los espacios de dentro de los textos de una firma", () => {
  const text = '"a    b\tc"';

  it.each([
    ["a.py", `def f(indent=${text}):\n    pass\n`, `def f(indent=${text})`],
    ["a.py", "def f(indent='    '):\n    pass\n", "def f(indent='    ')"],
    ["a.ts", `function f(indent = ${text}) {}`, `function f(indent = ${text})`],
    ["a.ts", "function f(indent = `x    y`) {}", "function f(indent = `x    y`)"],
    ["a.cs", `class C { void f(string indent = ${text}) { } }`, `void f(string indent = ${text})`],
    ["a.cs", 'class C { void f(string s = @"a\\    ") { } }', 'void f(string s = @"a\\    ")'],
  ])("%s: `%s`", async (path, source, signature) => {
    const result = await extract(source, path);
    const found = result.symbols.find((symbol) => symbol.name === "f");
    expect(found?.signature).toBe(signature);
  });

  it("fuera de ellos se juntan como antes, y una comilla sin pareja no junta líneas", async () => {
    const result = await extract("def f(a=\"  \",\n      b=1,    c='\\'  x'):\n    pass\n", "a.py");
    expect(find(result, "f").signature).toBe("def f(a=\"  \", b=1, c='\\'  x')");
    const regex = await extract('function f(a = /"/,\n    b = 1) {}');
    expect(find(regex, "f").signature).toBe('function f(a = /"/, b = 1)');
  });
});

describe("los comentarios grandes y raros: ni se pierde texto ni crece el tiempo con el cuadrado", () => {
  const PIECES = ["```", "````", "~~~", "```a``` b", "x", "    y", "", "Args:", "a: z", ">>> f()"];
  const TAGS = ["@example", "@publicApi", "@param a b", "@Module({", "@returns r", "@sealed"];

  it("en Python, toda línea con texto acaba en algún sitio", async () => {
    const lines = fc.array(fc.constantFrom(...PIECES, "Returns:", "  w1", ".. code::", "Notes"), {
      maxLength: 14,
    });
    await fc.assert(
      fc.asyncProperty(lines, async (body) => {
        const marked = body.map((line, at) => (line === "" ? line : `${line} q${at}q`));
        const doc = await py(["R.", "", ...marked]);
        const all = JSON.stringify(doc);
        for (const [at, line] of body.entries()) {
          if (line !== "") expect(all).toContain(`q${at}q`);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("en TypeScript, toda línea con texto acaba en algún sitio", async () => {
    const lines = fc.array(fc.constantFrom(...PIECES, ...TAGS), { maxLength: 14 });
    await fc.assert(
      fc.asyncProperty(lines, async (body) => {
        const marked = body.map((line, at) => (line === "" ? line : `${line} q${at}q`));
        const all = JSON.stringify(await js("R.", "", ...marked));
        for (const [at, line] of body.entries()) {
          if (line !== "") expect(all).toContain(`q${at}q`);
        }
      }),
      { numRuns: 200 },
    );
  });

  const big = (piece: (at: number) => string) => {
    const out: string[] = [];
    for (let at = 0, size = 0; size < 100_000; at += 1) {
      const line = piece(at);
      out.push(line);
      size += line.length + 1;
    }
    return out;
  };

  it.each<[string, (at: number) => string]>([
    ["vallas sin cerrar de largos distintos", (at) => "`".repeat(3 + (at % 40))],
    ["vallas que se abren y no se cierran", (at) => `\`\`\`ts ${at}`],
    ["muchas vallas", () => "```"],
    ["muchas etiquetas", (at) => (at % 2 ? "@publicApi" : "@example")],
    ["etiquetas desconocidas en un ejemplo", (at) => (at === 0 ? "@example" : "@frozen")],
    ["líneas en blanco en un ejemplo", (at) => (at === 0 ? "@example" : at % 500 ? "" : "@x")],
    ["muchas sangrías", (at) => `${" ".repeat(at % 60)}x`],
  ])("100 KB de %s", async (_, piece) => {
    const lines = big(piece);
    const started = performance.now();
    await js(...lines);
    await py(lines);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("100 KB de elementos de lista con código, en C#", async () => {
    const lines = [
      "<summary><list>",
      ...big(() => "<item><code>a</code></item>"),
      "</list></summary>",
    ];
    const started = performance.now();
    await cs(...lines);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
