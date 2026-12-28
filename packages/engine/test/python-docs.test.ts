// Python (3.1): docstrings (R12 a R15).
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { extract, find, textAt } from "./adapter-helpers";

const py = (source: string) => extract(source, "a.py");

/** El docstring de una función con `body` como texto, sangrado como se escribiría. */
const functionDoc = async (body: string, header = "def f(a, b: int = 0, *args, **kw)") => {
  const indented = body
    .split("\n")
    .map((line) => (line === "" ? "" : `    ${line}`))
    .join("\n");
  const result = await py(`${header}:\n    """\n${indented}\n    """\n`);
  return find(result, "f");
};
const docOf = async (body: string, header?: string) => (await functionDoc(body, header)).doc;

describe("R12: qué es un docstring", () => {
  it.each(['"""Uno."""', "'''Uno.'''", '"Uno."', "'Uno.'", 'r"""Uno."""', 'U"Uno."'])(
    "%s",
    async (literal) => {
      const source = `${literal}\nclass A:\n    ${literal}\n\n    def m(self):\n        ${literal}\n`;
      const result = await py(source);
      expect(result.module.doc?.summary).toBe("Uno.");
      expect(find(result, "A").doc?.summary).toBe("Uno.");
      expect(find(result, "A.m").doc?.summary).toBe("Uno.");
      expect(find(result, "A").doc?.format).toBe("docstring");
      const span = find(result, "A").doc?.span;
      expect(span && textAt(source, span)).toBe(literal);
    },
  );

  it.each(['f"""No."""', 'b"""No."""', 'rb"No."', 'Rf"No."'])("%s no lo es", async (literal) => {
    const result = await py(`${literal}\ndef f():\n    ${literal}\n`);
    expect([result.module.doc, find(result, "f").doc]).toEqual([null, null]);
  });

  it("solo la primera cadena del cuerpo", async () => {
    const result = await py('import os\n"""No."""\ndef f():\n    x = 1\n    y\n    """No."""\n');
    expect([result.module.doc, find(result, "f").doc]).toEqual([null, null]);
  });

  it("con comentarios delante sigue siendo la primera", async () => {
    const result = await py(
      '#!/bin/x\n# -*- coding -*-\n"""M."""\ndef f():  # a\n    # b\n    """F."""\n',
    );
    expect([result.module.doc?.summary, find(result, "f").doc?.summary]).toEqual(["M.", "F."]);
  });

  it("varias cadenas pegadas son una", async () => {
    const result = await py('def f():\n    "Uno " "dos."\n');
    expect(find(result, "f").doc?.summary).toBe("Uno dos.");
  });

  it("la de debajo de un atributo, también", async () => {
    const source = `X = 1
"""La x."""

y: int
# nota
"""La y."""

a, b = 1, 2
"""Las dos."""

class A:
    x: int = 1
    """El campo."""

    def __init__(self):
        self.z = 1
        """La z."""
`;
    const result = await py(source);
    const summary = (name: string) => find(result, name).doc?.summary ?? null;
    expect(["X", "y", "a", "b", "A.x", "A.z"].map(summary)).toEqual([
      "La x.",
      "La y.",
      "Las dos.",
      null,
      "El campo.",
      "La z.",
    ]);
    expect(result.module.doc).toBeNull();
    expect(find(result, "A").doc).toBeNull();
  });

  it("quita la sangría como PEP 257", async () => {
    const source =
      'def f():\n    """  Resumen.\n\n    Uno:\n        dos\n\ttres\n    cuatro\n\n    """\n';
    const { doc } = find(await py(source), "f");
    expect(doc?.summary).toBe("Resumen.");
    expect(doc?.description).toBe("Uno:\n    dos\n    tres\ncuatro");
  });

  it("también con CRLF", async () => {
    const source = 'def f():\r\n    """Resumen.\r\n\r\n    Más\r\n    texto.\r\n    """\r\n';
    const { doc } = find(await py(source), "f");
    expect([doc?.summary, doc?.description]).toEqual(["Resumen.", "Más\ntexto."]);
  });

  it("los escapes de una cadena que no es `r`", async () => {
    const source =
      'def f():\n    """\\\n    A \\"b\\" c\\\\d \\n."""\ndef g():\n    r"""a\\\\b"""\n';
    const result = await py(source);
    expect(find(result, "f").doc?.summary).toBe('A "b" c\\d \\n.');
    expect(find(result, "g").doc?.summary).toBe("a\\\\b");
  });

  it("vacío no dice nada, pero está", async () => {
    const { doc } = find(await py('def f():\n    """"""\n'), "f");
    expect([doc?.summary, doc?.description]).toEqual(["", ""]);
  });
});

describe("R13: estilo Google", () => {
  it("todas sus secciones", async () => {
    const doc = await docOf(`Resumen de f.

Descripción larga.

Args:
    a (int): La a,
        que sigue.
    b: La b.
    *args: Los demás.
    **kw: Con nombre.

Returns:
    El resultado.

Raises:
    ValueError: Si está mal.
    errors.Other: Si no.

Examples:
    >>> f(1)
    1

Deprecated:
    Usa g.`);
    expect(doc).toMatchObject({
      summary: "Resumen de f.",
      description: "Descripción larga.",
      params: [
        { name: "a", text: "La a,\nque sigue." },
        { name: "b", text: "La b." },
        { name: "args", text: "Los demás." },
        { name: "kw", text: "Con nombre." },
      ],
      returns: "El resultado.",
      throws: [
        { type: "ValueError", text: "Si está mal." },
        { type: "errors.Other", text: "Si no." },
      ],
      examples: [">>> f(1)\n1"],
      deprecated: "Usa g.",
      tags: [],
    });
  });

  it("las secciones que no se entienden se quedan en la descripción, donde estaban", async () => {
    const doc = await docOf(`R.

Attributes:
    x: La x.

Args:
    a: La a.

Note:
    Ojo.

Después.`);
    expect(doc?.description).toBe("Attributes:\n    x: La x.\n\nNote:\n    Ojo.\n\nDespués.");
    expect(doc?.params).toEqual([{ name: "a", text: "La a." }]);
  });

  it("una cabecera sin nada sangrado no es una sección", async () => {
    const doc = await docOf("R.\n\nArgs:\nnada sangrado.\n\nReturns:\n\nExample:");
    expect(doc?.description).toBe("Args:\nnada sangrado.\n\nReturns:\n\nExample:");
    expect([doc?.params, doc?.returns, doc?.examples]).toEqual([[], null, []]);
  });

  it("una sección que no tiene forma de lista de parámetros se queda entera", async () => {
    const doc = await docOf("R.\n\nArgs:\n    none at all");
    expect(doc?.description).toBe("Args:\n    none at all");
  });

  it("sin resumen cuando empieza por una sección", async () => {
    const doc = await docOf("Args:\n    a: La a.");
    expect([doc?.summary, doc?.description]).toEqual(["", ""]);
  });
});

describe("R13: estilo NumPy", () => {
  it("todas sus secciones", async () => {
    const doc = await docOf(`Resumen.

Parameters
----------
a : int
    La a.
b
    La b.
x, y : float
    Dos.

Returns
-------
str
    El texto.

Raises
------
KeyError
    Si falta.

Examples
--------
>>> f(1)

Notes
-----
Una nota.

.. deprecated:: 1.2
    Usa g.`);
    expect(doc).toMatchObject({
      summary: "Resumen.",
      description: "Notes\n-----\nUna nota.",
      params: [
        { name: "a", text: "La a." },
        { name: "b", text: "La b." },
        { name: "x", text: "(float) Dos." },
        { name: "y", text: "(float) Dos." },
      ],
      returns: "El texto.",
      throws: [{ type: "KeyError", text: "Si falta." }],
      examples: [">>> f(1)"],
      deprecated: "1.2\nUsa g.",
    });
  });

  it("un párrafo detrás de los parámetros no es un parámetro", async () => {
    const doc = await docOf("R.\n\nParameters\n----------\na\n    La a.\n\nY algo más aquí.");
    expect(doc?.params).toEqual([{ name: "a", text: "La a." }]);
    expect(doc?.description).toBe("Y algo más aquí.");
  });

  it("varios valores de retorno se quedan como están", async () => {
    const doc = await functionDoc(
      "Returns\n-------\nx : int\n    Uno.\ny : str\n    Dos.",
      "def f()",
    );
    expect(doc.doc?.returns).toBe("x : int\n    Uno.\ny : str\n    Dos.");
    expect(doc.callable?.returnType).toBeNull();
  });
});

describe("R13: reST y Epytext", () => {
  it.each([":", "@"])("con `%s`", async (mark) => {
    const doc = await docOf(`Resumen.

${mark}param a: La a,
    que sigue.
${mark}param int c: La c.
${mark}returns: Algo.
${mark}raises ValueError: Si está mal.
${mark}deprecated: Ya no.
${mark}meta private: sí
`);
    expect(doc).toMatchObject({
      summary: "Resumen.",
      description: `${mark}meta private: sí`,
      params: [
        { name: "a", text: "La a,\nque sigue." },
        { name: "c", text: "(int) La c." },
      ],
      returns: "Algo.",
      throws: [{ type: "ValueError", text: "Si está mal." }],
      deprecated: "Ya no.",
      tags: [],
    });
  });

  it("los roles de Sphinx no cortan el campo", async () => {
    const doc = await docOf(":param a: Ver :class:`X`.\n:raises :class:`E`: Mal.");
    // Desde la 3.5 (R9) la marca no se ve: en el texto queda el código y en el tipo, el nombre.
    expect(doc?.params).toEqual([{ name: "a", text: "Ver `X`." }]);
    expect(doc?.throws).toEqual([{ type: "E", text: "Mal." }]);
  });

  it("un `.. deprecated::` y un decorador en un ejemplo no son campos", async () => {
    const doc = await docOf("R.\n\n.. deprecated:: 2.0\n\n::\n\n    @param x: no\n\n@decorator\n");
    expect(doc?.deprecated).toBe("2.0");
    expect(doc?.description).toBe("::\n\n    @param x: no\n\n@decorator");
    expect(doc?.params).toEqual([]);
  });
});

describe("R14: el tipo del docstring solo si el código no lo lleva", () => {
  const header = "def f(a, b: int)";

  it.each([
    "Args:\n    a (str): La a.\n    b (int): La b.\n\nReturns:\n    bool: Si va.",
    "Parameters\n----------\na : str\n    La a.\nb : int\n    La b.\n\nReturns\n-------\nbool\n    Si va.",
    ":param a: La a.\n:type a: str\n:param b: La b.\n:type b: int\n:returns: Si va.\n:rtype: bool",
    "@param a: La a.\n@type a: str\n@param b: La b.\n@type b: int\n@return: Si va.\n@rtype: bool",
  ])("%j", async (body) => {
    const f = await functionDoc(body, header);
    expect(f.callable?.parameters.map(({ type }) => type?.text)).toEqual(["str", "int"]);
    expect(f.callable?.returnType).toEqual({ text: "bool" });
    expect(f.doc?.params).toEqual([
      { name: "a", text: "La a." },
      { name: "b", text: "La b." },
    ]);
    expect(f.doc?.returns).toBe("Si va.");
  });

  it("si el código lleva otro, manda el código y el del docstring se queda en el texto", async () => {
    const f = await functionDoc(
      "Args:\n    b (positive int): La b.\n\nReturns:\n    True: si va.",
      "def f(b: int) -> bool",
    );
    expect(f.callable?.parameters[0]?.type).toEqual({ text: "int" });
    expect(f.callable?.returnType).toEqual({ text: "bool" });
    expect(f.doc?.params).toEqual([{ name: "b", text: "(positive int) La b." }]);
    expect(f.doc?.returns).toBe("True: si va.");
  });

  it("`optional` no forma parte del tipo", async () => {
    const f = await functionDoc("Args:\n    a (str, optional): La a.", "def f(a=None)");
    expect(f.callable?.parameters[0]?.type).toEqual({ text: "str" });
    expect(f.doc?.params).toEqual([{ name: "a", text: "La a." }]);
  });

  it("lo que produce un generador no es su tipo de retorno", async () => {
    const f = await functionDoc("Yields:\n    int: Cada uno.", "def f()");
    expect(f.callable?.returnType).toBeNull();
    expect(f.doc?.returns).toBe("int: Cada uno.");
  });

  it("de una propiedad, su tipo de retorno", async () => {
    const source =
      'class A:\n    @property\n    def x(self):\n        """El x.\n\n        :rtype: int\n        """\n';
    expect(find(await py(source), "A.x").valueType).toEqual({ text: "int" });
  });

  it("los tipos de una clase no van a ningún sitio y no se pierden", async () => {
    const source = 'class A:\n    """R.\n\n    Args:\n        a (int): La a.\n    """\n';
    expect(find(await py(source), "A").doc?.params).toEqual([{ name: "a", text: "(int) La a." }]);
  });
});

describe("R15: `>>>` y `#`", () => {
  it("las líneas `>>>` son un ejemplo, con su salida", async () => {
    const doc = await docOf("Suma.\n\n>>> f(1)\n... \n1\n>>> f(2)\n2\n\nMás texto.\n\n>>> f(3)");
    expect(doc?.examples).toEqual([">>> f(1)\n...\n1\n>>> f(2)\n2", ">>> f(3)"]);
    expect(doc?.description).toBe("Más texto.");
  });

  it("un comentario `#` no documenta", async () => {
    const result = await py(
      "# El módulo.\n\n# La f.\ndef f():\n    # dentro\n    pass\nx = 1  # la x\n",
    );
    expect([result.module.doc, find(result, "f").doc, find(result, "x").doc]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe("el texto de un docstring no se pierde", () => {
  const word = fc.integer({ min: 0, max: 30 }).map((i) => `p${i}q`);
  const line = fc.tuple(
    fc.constantFrom("", "    ", "        "),
    fc.constantFrom(
      "",
      "Args:",
      "Returns:",
      "Raises:",
      "Example:",
      "Note:",
      "Deprecated:",
      "Parameters",
      "Yields",
      "----------",
      ">>> ",
      "... ",
      "```",
      ".. deprecated:: ",
      ":param ",
      ":type x: ",
      ":returns: ",
      ":rtype: ",
      "@raise ",
      "x (int): ",
      "x : ",
      "ValueError: ",
      "int: ",
    ),
    fc.array(word, { maxLength: 3 }),
  );

  it("cada palabra sigue en alguna parte, también con las secciones mezcladas", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(line, { maxLength: 14 }), async (lines) => {
        const body = lines
          .map(([indent, head, words]) => `${indent}${head}${words.join(" ")}`)
          .join("\n");
        const f = await functionDoc(body, "def f(x)");
        const kept = JSON.stringify([f.doc, f.callable?.parameters, f.callable?.returnType]);
        for (const written of lines.flatMap(([, , words]) => words)) {
          expect(kept).toContain(written);
        }
      }),
      { numRuns: 1000 },
    );
  }, 120_000);
});

describe("R13: lo que acompaña al tipo en el docstring", () => {
  it.each([
    ["a (int, default 3): La a.", "def f(a: int = 3)", "(int, default 3) La a."],
    ["a (int, default 3): La a.", "def f(a=3)", "(int, default 3) La a."],
    ["a (int, default 3): La a.", "def f(a)", "(int, default 3) La a."],
    ["a (int, optional): La a.", "def f(a: int)", "(int, optional) La a."],
    ["a (int, optional): La a.", "def f(a: int = 3)", "La a."],
    ["a (int, optional, keyword): La a.", "def f(a: int = 3)", "(int, optional, keyword) La a."],
  ])("%j en `%s`", async (line, header, text) => {
    const f = await functionDoc(`Args:\n    ${line}`, header);
    expect(f.callable?.parameters[0]?.type).toEqual({ text: "int" });
    expect(f.doc?.params).toEqual([{ name: "a", text }]);
  });
});

describe("el docstring del módulo", () => {
  it("entero en el resumen y la descripción, sin secciones", async () => {
    const source = '"""Uno.\n\nArgs:\n    a (int): x\n\n>>> f(1)\n2\n"""\n';
    const { module } = await py(source);
    expect([module.doc?.summary, module.doc?.description]).toEqual([
      "Uno.",
      "Args:\n    a (int): x\n\n>>> f(1)\n2",
    ]);
    expect([module.doc?.params, module.doc?.examples, module.doc?.returns]).toEqual([[], [], null]);
  });

  it("uno que solo es un ejemplo documenta el módulo", async () => {
    const { module } = await py('"""Example:\n    >>> f(1)\n"""\n');
    expect(module.doc?.summary).toBe("Example:\n>>> f(1)");
  });
});

/**
 * La propiedad de `python-break-docs`, con el módulo y con las formas que dejaba fuera: el valor por
 * defecto junto al tipo y el tipo escrito dos veces.
 */
type Block = (word: () => string) => string;
const BLOCKS: Block[] = [
  (w) => `${w()} ${w()}`,
  (w) => `${w()}: ${w()}`,
  (w) => `Args:\n    a: ${w()}\n        ${w()}`,
  (w) => `Args:\n    b (${w()}): ${w()}`,
  (w) => `Args:\n    ${w()} ${w()}`,
  (w) => `Args:\n    a (int, default ${w()}): ${w()}`,
  (w) => `Args:\n    b (${w()}, optional): ${w()}`,
  (w) => `Args:\n    b (Union[${w()}, defaultdict]): ${w()}`,
  (w) => `Args:\n    a (int, optional, ${w()}): ${w()}`,
  (w) => `Returns:\n    ${w()}: ${w()}`,
  (w) => `Raises:\n    ${w()}: ${w()}\n    ${w()} ${w()}: ${w()}`,
  (w) => `Yields:\n    ${w()}: ${w()}`,
  (w) => `Example:\n    ${w()}`,
  (w) => `:param a: ${w()}`,
  (w) => `:type a: ${w()}`,
  (w) => `:type a: ${w()}\n:param ${w()} a: ${w()}`,
  (w) => `:param ${w()} b: ${w()}\n:type b: ${w()}`,
  (w) => `:param: ${w()}`,
  (w) => `:rtype: ${w()}`,
  (w) => `:returns: ${w()}`,
  (w) => `:raises ${w()}: ${w()}`,
  (w) => `.. deprecated:: ${w()}\n    ${w()}`,
  (w) => `Parameters\n----------\nb : ${w()}\n    ${w()}\n${w()} ${w()}`,
  (w) => `Parameters\n----------\na : int, default ${w()}\n    ${w()}`,
  (w) => `Returns\n-------\n${w()}\n    ${w()}`,
  (w) => `Returns\n-------\n${w()} : ${w()}\n    ${w()}`,
  (w) => `Raises\n------\n${w()}\n    ${w()}`,
  (w) => `Notes\n-----\n${w()}`,
  (w) => `>>> ${w()}\n${w()}`,
  (w) => `\`\`\`\n${w()}\n\`\`\``,
];

const WHERE = ["def f(a, b: int = 0)", "def f(a: int = 1, b=2)", "def f(a=None, b: str = '')"];

describe("R13: propiedad en módulos, clases y funciones", () => {
  it("ninguna palabra se pierde", async () => {
    const picks = fc.array(fc.tuple(fc.constantFrom(...BLOCKS), fc.constantFrom("\n", "\n\n")), {
      minLength: 1,
      maxLength: 8,
    });
    const owner = fc.constantFrom("module", "class C", ...WHERE);
    await fc.assert(
      fc.asyncProperty(picks, owner, async (chosen, where) => {
        const words: string[] = [];
        const word = () => {
          words.push(`Zz${words.length}z`);
          return words.at(-1) as string;
        };
        const body = chosen.map(([block, gap]) => block(word) + gap).join("");
        const inner = `"""S.\n\n${body}\n"""`;
        const source =
          where === "module"
            ? `${inner}\n`
            : `${where}:\n    ${inner.replaceAll("\n", "\n    ")}\n`;
        const { module, symbols } = await py(source);
        const [symbol] = symbols;
        const out = JSON.stringify([module.doc, symbol?.doc, symbol?.callable, symbol?.valueType]);
        expect(words.filter((each) => !out.includes(each))).toEqual([]);
      }),
      { numRuns: 1000 },
    );
  }, 120_000);
});
