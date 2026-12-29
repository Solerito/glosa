// Fallos del repaso (3.9) al leer los comentarios de documentación y las firmas. El número es el de
// la fila.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { commentKeys } from "../src/security/comments";
import { extract, find } from "./adapter-helpers";
import { analyze } from "./analyze-helpers";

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

// Partidas en dos para que no parezcan claves de verdad.
const FAKE = `Zq8vL3x${"Trw9"}`;
const SIGNED = `Zq8(vL3)${"xTw9"}`;

/** El modelo entero de un archivo, con las claves ya tapadas. */
const model = async (path: string, source: string) =>
  JSON.stringify((await analyze({ [path]: source })).model);

const WRITTEN = {
  "a.ts": (lines: string[]) =>
    `/**\n * R.\n *\n${lines.map((line) => ` * ${line}`).join("\n")}\n */\nexport function f() {}\n`,
  "a.cs": (lines: string[]) =>
    `/// <summary>R.\n///\n${lines.map((line) => `/// ${line}`).join("\n")}\n/// </summary>\nclass C { }\n`,
  "a.py": (lines: string[]) =>
    `def f():\n    """R.\n\n${lines.map((line) => `    ${line}`).join("\n")}\n    """\n`,
};

describe("fallo 180: una marca delante no deja una clave a la vista", () => {
  const marks = [
    ["viñeta `*`", `* password: ${FAKE}`],
    ["viñeta `+`", `+ password: ${FAKE}`],
    ["número", `1. password: ${FAKE}`],
    ["cita", `> password: ${FAKE}`],
    ["título", `## password: ${FAKE}`],
    ["negrita en el nombre", `**password**: ${FAKE}`],
    ["negrita con los dos puntos", `**password:** ${FAKE}`],
    ["asterisco pegado", `*password: ${FAKE}`],
    ["acento grave", `\`password\`: ${FAKE}`],
    ["sangrada", `    password: ${FAKE}`],
    ["sangrada y con signos", `    DB_PASSWORD=${SIGNED}`],
    ["dos marcas", `> * password: ${FAKE}`],
  ] as const;

  for (const [path, write] of Object.entries(WRITTEN)) {
    it.each(marks)(`${path}: %s`, async (_, line) => {
      const found = await model(path, write([line]));
      expect(found).not.toContain("Zq8");
      expect(found).toContain("***");
    });
  }

  it.each([
    ["`@returns` partido", ["@returns password:", `  ${FAKE}`]],
    ["dos `@deprecated`", ["@deprecated a", "@deprecated password:", ` ${FAKE}`]],
    ["en el resumen, con negrita", ["**API_KEY**:", FAKE]],
    ["con `=`", ["@param a token =", `\`${FAKE}\``]],
  ])("el valor en la línea de debajo: %s", async (_, lines) => {
    expect(await model("a.ts", WRITTEN["a.ts"](lines))).not.toContain(FAKE);
  });

  it("la prosa se queda como está", async () => {
    const lines = [
      "* password: the password of the user",
      "> token: see the docs",
      "Enter your password:",
      "then press Enter.",
      "**secret**: string",
    ];
    expect(await model("a.ts", WRITTEN["a.ts"](lines))).not.toContain("***");
  });

  it("el código no se toca: `*` y `>` son operadores", async () => {
    const source = `export function f() { return a\n * password; }\nconst x = y\n > secret;\n`;
    expect(await model("a.ts", source)).not.toContain("***");
  });

  it.each([1, 2, 4])(
    "%s cuartos de MB de comentario con marcas, en tiempo",
    async (size) => {
      const lines = Array.from({ length: size * 8000 }, (_, i) => `* **token**: see ${i}`);
      const started = performance.now();
      await model("a.ts", WRITTEN["a.ts"](lines));
      expect(performance.now() - started).toBeLessThan(10_000);
    },
    30_000,
  );
});

describe("fallo 163: una valla no cruza una etiqueta", () => {
  it.each(["@param b dos", "@returns r", "@throws {E} t", "@deprecated d", "@example"])(
    "`%s` entre los acentos la deja sin cerrar",
    async (tag) => {
      const doc = await js("@param a uno", "```", tag, "```");
      expect(
        JSON.stringify([doc.params, doc.returns, doc.throws, doc.deprecated, doc.examples]),
      ).not.toContain(tag.split(" ")[0]);
    },
  );

  it("con `(` o `/` no es esa etiqueta y la valla vale", async () => {
    const doc = await js("@example", "```ts", "@param(x)", "@returns/x", "```");
    expect(doc.examples).toEqual(["```ts\n@param(x)\n@returns/x\n```"]);
  });

  it("apertura y cierre con más de 3 de sangría de diferencia no son una valla", async () => {
    const lines = ["R.", "", "```", "a", "", "    ```"];
    expect((await js(...lines)).description).toBe("```\na\n\n    ```");
    const doc = await py(["R.", "", "```", "Args:", "    a: uno", "        ```"]);
    expect(rows(doc.params)).toEqual(["a: uno\n```"]);
  });

  it("dentro de una lista sigue valiendo", async () => {
    const doc = await js("R:", "      ```", "a", "", "b", "      ```");
    expect(doc.summary).toContain("b\n      ```");
  });

  it.each(["@deprecated(2.0) usa g", "@returns(x) y", "@see(a) b"])(
    "`%s` fuera de un ejemplo sigue siendo etiqueta",
    async (line) => {
      const doc = await js("R.", line);
      expect(doc.summary).toBe("R.");
    },
  );

  it("dentro de un ejemplo es código", async () => {
    const doc = await js("@example", "class A {", "@override()", "f() {}", "}");
    expect(doc.examples).toEqual(["class A {\n@override()\nf() {}\n}"]);
  });
});

describe("fallo 144: la sangría se cuenta desde el primer texto", () => {
  const read = async (comment: string) => {
    const { doc } = find(await extract(`${comment}\nexport function f() {}\n`), "f");
    return [doc?.summary, doc?.description, doc?.params[0]?.text];
  };

  it("todo sangrado igual no es código, tampoco en una etiqueta", async () => {
    const comment =
      "/**\n *     Resumen.\n *\n *     Más.\n *         a = 1\n * @param a\n *     uno\n */";
    expect(await read(comment)).toEqual(["Resumen.", "Más.\n    a = 1", "uno"]);
  });

  it.each(["\t", "  \t"])("un blanco tras el `*` es margen: %j", async (blank) => {
    const comment = `/**\n *${blank}Suma.\n *\n *${blank}Sin más.\n */`;
    expect(await read(comment)).toEqual(["Suma.", "Sin más.", undefined]);
  });

  it("con texto en la primera línea, lo sangrado detrás sigue siendo código", async () => {
    const comment = "/** Resumen.\n *\n *     a = 1\n */";
    expect(await read(comment)).toEqual(["Resumen.", "    a = 1", undefined]);
  });
});

describe("fallo 132: un decorador sin paréntesis no se lleva código fuera del ejemplo", () => {
  it.each([
    [
      "en mayúscula, tras una valla",
      ["```ts", "f()", "```", "Luego:", "@Controller", "class B {}"],
    ],
    ["en mayúscula, al final", ["class B {}", "@Injectable"]],
    ["solo en el ejemplo", ["@frozen"]],
    ["con texto detrás y sin valla", ["f()", "@custom texto"]],
    ["en minúscula con código detrás", ["f()", "@frozen", "class A {}"]],
    ["seguido de otro en mayúscula", ["f()", "@frozen", "@Controller"]],
  ])("%s", async (_, lines) => {
    const doc = await js("@example", ...lines);
    expect(doc.examples).toEqual([lines.join("\n")]);
    expect(doc.tags).toEqual([]);
  });

  it.each([
    ["sola, tras el código", ["f()", "@publicApi"], ["publicApi"]],
    ["con texto, tras una valla", ["```", "f()", "```", "@custom texto"], ["custom"]],
  ])("%s, sí lo cierra", async (_, lines, tags) => {
    const doc = await js("@example", ...lines);
    expect(doc.tags.map(({ name }) => name)).toEqual(tags);
  });
});

describe("fallo 134: quitar comentarios no recorta un valor de C#", () => {
  it("un inicializador de más de 1.000 caracteres sale entero", async () => {
    const items = Array.from({ length: 150 }, (_, i) => `"k${i}"`).join(", ");
    const source = `class C { void F(string[] a = new[] { /* c */ ${items}, "ultimo" }) { } }`;
    const { callable } = find(await extract(source, "a.cs"), "C.F");
    expect(callable?.parameters[0]?.defaultValue).toContain('"ultimo" }');
  });
});

describe("fallo 168: `~~~` es una valla también en un elemento de lista", () => {
  it("no queda detrás de la viñeta, y lo de detrás empieza en otra línea", async () => {
    const lines = ["<remarks><list>", "<item><description>~~~", "a", "~~~</description></item>"];
    const doc = await cs(...lines, "<item>otro</item>", "</list></remarks>");
    expect(doc.description).toBe("~~~\na\n~~~\n- otro");
  });
});

describe("fallo 86: lo que se copia en cada nombre tiene tope por comentario", () => {
  const header = `${Array.from({ length: 8 }, (_, i) => `a${i}`).join(", ")}`;

  it("pasado el tope, los nombres salen juntos en una fila", async () => {
    const many = Array.from({ length: 100 }, () => `    ${header} (int): x`);
    const doc = await py(["R.", "", "Args:", ...many]);
    expect(doc.params.length).toBeLessThan(400);
    expect(doc.params.at(-1)).toMatchObject({ name: header, text: "(int) x" });
  });

  it("y el texto copiado no pasa de unos 100.000 caracteres", async () => {
    const long = "x".repeat(20_000);
    const doc = await py(["R.", "", ...Array(4).fill(`:param ${header}: ${long}`)]);
    const total = doc.params.reduce((sum, { text }) => sum + text.length, 0);
    expect(total).toBeLessThan(250_000);
  });
});

describe("fallo 180: las marcas de la segunda lectura que faltaban", () => {
  const marks = [
    ["barra antes de `_`", `api\\_key: ${FAKE}`],
    ["barra y `=`", `DB\\_PASSWORD=${SIGNED}`],
    ["barra en otro nombre", `client\\_secret: ${FAKE}`],
    ["barra antes de `*`", `password\\*: ${FAKE}`],
    ["énfasis con `_`", `_password_: ${FAKE}`],
    ["`_` en una lista", `- _API_KEY_: ${FAKE}`],
    ["`_` con los dos puntos", `_password:_ ${FAKE}`],
    ["tachado", `~~password~~: ${FAKE}`],
    ["tachado y negrita", `**~~password~~**: ${FAKE}`],
    ["casilla vacía", `* [ ] password: ${FAKE}`],
    ["casilla marcada", `- [x] password: ${FAKE}`],
    ["viñeta `•`", `• password: ${FAKE}`],
    ["viñeta `·`", `· password: ${FAKE}`],
  ] as const;

  for (const [path, write] of Object.entries(WRITTEN)) {
    it.each(marks)(`fallo 180, ${path}: %s`, async (_, line) => {
      // En un `"""` de Python la barra se escribe tal cual, como en Markdown.
      const found = await model(path, write([line]));
      expect(found).not.toContain("Zq8");
      expect(found).toContain("***");
    });
  }

  it("fallo 180: un guion bajo a un lado o dentro del nombre no se quita", () => {
    const seen: string[] = [];
    commentKeys("* _password: a\n* password_: b\n* my_key: c\n* a_password_b: d", (view) => {
      seen.push(view);
      return [];
    });
    expect(seen).toEqual(["_password: a\npassword_: b\nmy_key: c\na_password_b: d"]);
  });

  it("fallo 180: el código no se toca", async () => {
    const source = `export function f() { return ~~password; }\nconst a = [x]\n  • secret;\n`;
    expect(await model("a.ts", source)).not.toContain("***");
  });

  it.each([
    ["barras", "\\_\\*\\\\ \\_password\\_ "],
    ["tachados", "~~_~~password~~_~~ "],
    ["casillas", "- [ ] - [x] • · "],
  ])("fallo 180: 1 MB de %s, en tiempo", (_, unit) => {
    for (const size of [1, 4]) {
      const text = unit.repeat(Math.ceil((size * 262_144) / unit.length));
      const started = performance.now();
      commentKeys(text, () => []);
      commentKeys(text.replaceAll(" - ", "\n- "), () => []);
      expect(performance.now() - started).toBeLessThan(2_000);
    }
  });
});
