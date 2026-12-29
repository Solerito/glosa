// Fallos del Markdown generado (lote 4b de la 3.9). El juez es `markdown-it`, aparte del motor, y lo
// esperado está escrito a mano: lo que se compara es cómo se lee lo pintado.
import * as fc from "fast-check";
import markdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { blocks, codeSpan, inline, paragraph, table } from "../src/generators/markdown";

// Con HTML activado, para que se vea si algo se cuela; y `linkify`, el visor que enlaza solo.
const viewer = markdownIt({ html: true, linkify: true });
const paint = (markdown: string) => viewer.render(markdown);
/** El HTML de un comentario tal como sale en el zip. */
const read = (comment: string) => paint(blocks(comment)).trimEnd();

describe("fallo 128: el código en línea llega entero", () => {
  it.each(['f(indent="    ")', 'sep="\t"', "a  =  1"])(
    "conserva los espacios de dentro: %j",
    (text) => {
      expect(codeSpan(text)).toBe(`\`${text}\``);
    },
  );

  it("varias líneas siguen en una", () => {
    expect(codeSpan("Dict[str,\n    int]")).toBe("`Dict[str, int]`");
  });

  it("en una celda también", () => {
    const html = paint(table(["a"], [[codeSpan('x="  |  "', true)]]));
    expect(html).toContain("<code>x=&quot;  |  &quot;</code>");
  });
});

describe("fallo 156: los signos de la prosa no se pierden", () => {
  it.each([
    ["(x+y*i) y 2*pi", "(x+y*i) y 2*pi"],
    ["x**2 + y**2", "x**2 + y**2"],
    ["Llama a __init__ antes de __main__.", "Llama a __init__ antes de __main__."],
    ["El \\*lit\\* está escapado.", "El *lit* está escapado."],
    ["\\_\\_init\\_\\_ y 2\\*pi", "__init__ y 2*pi"],
    ["Mira src/*.ts, lib/* y test/**/*.ts.", "Mira src/*.ts, lib/* y test/**/*.ts."],
    ["Acepta *args y **kwargs.", "Acepta *args y **kwargs."],
    ["Usa '*' o '*' y (*) o (*).", "Usa '*' o '*' y (*) o (*)."],
    ['password "***" y "***"', "password &quot;***&quot; y &quot;***&quot;"],
    ["a * b y _privado", "a * b y _privado"],
    ["C:\\Users\\_temp\\*.log", "C:\\Users\\_temp\\*.log"],
    ["a __b__ c", "a __b__ c"],
  ])("%j", (comment, seen) => {
    expect(read(comment)).toBe(`<p>${seen}</p>`);
  });

  it.each([
    ["*texto* y **texto**", "<em>texto</em> y <strong>texto</strong>"],
    ["**Nota:** *muy* importante.", "<strong>Nota:</strong> <em>muy</em> importante."],
    ["_así_ y (**también**)", "<em>así</em> y (<strong>también</strong>)"],
    [
      "**`foo`** y ***ambos***",
      "<strong><code>foo</code></strong> y <em><strong>ambos</strong></em>",
    ],
    ["**una frase\nlarga** aquí", "<strong>una frase\nlarga</strong> aquí"],
  ])("lo escrito a propósito sigue: %j", (comment, seen) => {
    expect(read(comment)).toBe(`<p>${seen}</p>`);
  });

  it("también en una celda y en una lista", () => {
    expect(paint(inline("2*pi y __init__", { table: true }))).toBe("<p>2*pi y __init__</p>\n");
    expect(read("- 2*pi*r")).toBe("<ul>\n<li>2*pi*r</li>\n</ul>");
  });
});

describe("fallo 155: lo que cruza un salto de línea", () => {
  it("dos códigos y un enlace partidos salen enteros", () => {
    const comment =
      "Usa `suma(a,\nb)` o `resta(a,\n b)` y mira [la\nguía](https://example.com/g) ya.";
    expect(read(comment)).toBe(
      "<p>Usa <code>suma(a, b)</code> o <code>resta(a, b)</code> y mira " +
        '<a href="https://example.com/g">la guía</a> ya.</p>',
    );
  });

  it("en una lista, con la línea siguiente sangrada", () => {
    expect(read("- usa `a\n  b` y `c`")).toBe(
      "<ul>\n<li>usa <code>a b</code> y <code>c</code></li>\n</ul>",
    );
  });

  it("un código que sigue en una línea que abriría un bloque", () => {
    expect(read("Usa `a\n# b` aquí")).toBe("<p>Usa <code>a # b</code> aquí</p>");
  });
});

describe("fallo 131: el cuerpo de una directiva o de Notes es prosa", () => {
  it.each([
    ".. warning::\n\n    Es **slow**.",
    ".. admonition:: Ojo\n\n    Es **slow**.",
    ".. warning::\n    Uno.\n\n    Es **slow**.",
    "Notes:\n    Uno.\n\n    Es **slow**.",
  ])("%j", (comment) => {
    const html = read(comment);
    expect(html).toContain("<strong>slow</strong>");
    expect(html).not.toContain("<pre>");
  });

  it("`.. code-block::` sigue siendo código", () => {
    expect(read(".. code-block:: python\n\n    x = **kw")).toContain(
      '<pre><code class="language-python">x = **kw\n</code></pre>',
    );
  });

  it("y lo sangrado de más dentro de una nota, también", () => {
    expect(read(".. note::\n\n    Así:\n\n        a**2")).toContain(
      "<pre><code>a**2\n</code></pre>",
    );
  });

  it("lo que va sin cabecera sigue siendo código", () => {
    expect(read("Uso:\n\n    f()\n\n    g()")).toBe(
      "<p>Uso:</p>\n<pre><code>f()\n\ng()\n</code></pre>",
    );
  });
});

describe("fallo 151: un ejemplo de Sphinx con poca sangría es código", () => {
  it.each([" ", "  ", "   "])("tras `::`, con %j", (indent) => {
    const comment = `Ejemplo::\n\n${indent}x**2 + x**3\n\n${indent}  __a__\n\nFin.`;
    expect(read(comment)).toBe(
      "<p>Ejemplo::</p>\n<pre><code>x**2 + x**3\n\n  __a__\n</code></pre>\n<p>Fin.</p>",
    );
  });

  it.each([" ", "  ", "   "])("tras `.. code-block::`, con %j", (indent) => {
    const comment = `.. code-block::\n\n${indent}x**2 + x**3`;
    expect(read(comment)).toBe("<p>.. code-block::</p>\n<pre><code>x**2 + x**3\n</code></pre>");
  });

  it("el cuerpo de `.. note::`, no", () => {
    expect(read(".. note::\n\n   Es **slow**.")).not.toContain("<pre>");
  });
});

describe("fallo 169: las direcciones", () => {
  const url = "https://example.com/a?x=1&y=2";
  const linked =
    '<a href="https://example.com/a?x=1&amp;y=2">https://example.com/a?x=1&amp;y=2</a>';

  it.each([
    [`Mira ${url} ya.`, `<p>Mira ${linked} ya.</p>`],
    [`Mira <${url}> ya.`, `<p>Mira ${linked} ya.</p>`],
    [`Mira <${url}>.`, `<p>Mira ${linked}.</p>`],
    [`(${url})`, `<p>(${linked})</p>`],
  ])("%j", (comment, seen) => {
    expect(read(comment)).toBe(seen);
  });

  it("una dirección con guiones bajos no gana negrita", () => {
    const html = markdownIt().render(blocks("En https://example.com/__init__ está."));
    expect(html).not.toContain("<strong>");
    expect(html).toContain("https://example.com/__init__");
  });

  it("una entidad escrita en la dirección no se convierte en otro signo", () => {
    expect(read("https://example.com/?a=&copy; fin")).not.toContain("©");
  });
});

describe("lo que no puede colarse sigue escapado", () => {
  it.each([
    "<script>alert(1)</script>",
    "<javascript:alert(1)>",
    "[a](javascript:alert(1))",
    "![a](https://example.com/x.png)",
    '<img src=x onerror="1">',
    '<https://a.com/ onmouseover="1">',
    "**<b onclick=1>**",
    "*a <i>b*",
    "_<svg/onload=1>_",
    "https://a.com/<script>",
    'www.a.com"><script>',
    "Ejemplo::\n\n  ```\n  <script>\n",
  ])("%j", (comment) => {
    const html = markdownIt({ html: true }).render(blocks(comment));
    expect(html).not.toMatch(/<(?:script|img|svg|b|i)\b/);
    expect(html).not.toMatch(/(?:href|src)="(?:javascript|data):/);
    expect(html).not.toMatch(/<a [^>]*on\w+=/);
  });

  // Quien enlaza solo se lleva el acento grave, y lo que iba como código queda suelto.
  it.each([
    "https://```<script>```",
    "https://`<script>`",
    "https://a.com/`<script>`",
    "ver https://a.com/x`<script>` fin",
    "https://a.com/x.`<script>`",
    "https://a.com/a_`<script>`",
    "HTTPS://A.com/`<script>`",
    "mailto:a@b.com`<script>`",
    "www.a.com/x`<script>`",
  ])("una dirección pegada a un código: %j", (comment) => {
    for (const linkify of [true, false]) {
      const html = markdownIt({ html: true, linkify }).render(blocks(comment));
      expect(html).not.toMatch(/<script/i);
      expect(html).toContain("<code>&lt;script&gt;</code>");
    }
  });

  it("con trozos al azar no sale ninguna etiqueta", async () => {
    const piece = fc.constantFrom(
      ..."abc *_`[]()<>!&#~|\\\n\t.:/=\"'-+1".split(""),
      "https://",
      "javascript:",
      "<script>",
      "](",
      "::",
      "\n\n   ",
      ".. note::",
      "Notes:\n    ",
      "```",
      "***",
    );
    const html = markdownIt({ html: true, linkify: true });
    await fc.assert(
      fc.property(fc.array(piece, { maxLength: 60 }), (parts) => {
        const painted = html.render(blocks(parts.join("")));
        expect(painted).not.toMatch(/<(?!\/?(?:p|em|strong|code|pre|ul|ol|li|a|br)\b)[a-z/!]/i);
        expect(painted).not.toMatch(/href="(?:javascript|data):/i);
      }),
      { numRuns: 3000 },
    );
  });

  it("una fila con lo que sea no gana columnas", async () => {
    const piece = fc.constantFrom(..."a *_`|\\<>[]()".split(""), "https://", "***", "**");
    await fc.assert(
      fc.property(fc.array(piece, { maxLength: 30 }), (parts) => {
        const painted = paint(table(["a", "b"], [[inline(parts.join(""), { table: true }), "z"]]));
        expect(painted.match(/<td>/g)).toHaveLength(2);
      }),
      { numRuns: 2000 },
    );
  });
});

describe("fallo 169: ningún enlace queda detrás de un `!`", () => {
  const PIECES = [
    ...["a", " ", "\n", "!", "\\", "[", "]", "(", ")", "`", "_", "|", "- ", "1. "],
    ...["<https://example.test/p>", "<mailto:a@example.test>", "https://example.test/a_b"],
    ...["[x](https://example.test/q)", "![x](https://example.test/q)", "www.example.test"],
  ];
  /** Párrafo y lista, celda y README. */
  const everywhere = (text: string) => {
    const line = text.replaceAll("\n", " ");
    return [
      blocks(text),
      blocks(`- ${text}`),
      table(["a"], [[inline(line, { table: true })]]),
      paragraph(text),
    ];
  };

  it.each([
    "a!<https://example.test/p.png>",
    "a\\!<https://example.test/p.png>",
    "a!!<mailto:a@example.test>",
    "a!https://example.test/a_b",
    "a!![x](https://example.test/p.png)",
  ])("fallo 169: %j es un enlace y no una imagen", (text) => {
    for (const out of everywhere(text)) {
      expect(paint(out)).not.toContain("<img");
      expect(paint(out)).toContain("<a href=");
      expect(paint(out)).toContain("!");
    }
  });

  it("fallo 169: una admiración normal no gana barras", () => {
    expect(blocks("¡Ojo! No [x] y (a)!")).not.toContain("\\!");
  });

  it("fallo 169: con texto al azar no sale ninguna imagen", async () => {
    await fc.assert(
      fc.property(fc.array(fc.constantFrom(...PIECES), { maxLength: 9 }), (pieces) => {
        for (const out of everywhere(pieces.join(""))) expect(paint(out)).not.toContain("<img");
      }),
      { numRuns: 1500, seed: 39 },
    );
  });
});

describe("fallo 156: la virgulilla tampoco tacha", () => {
  it.each(["~~no~~", "~no~", "a ~~b~~ c", "~~~a~~~", "x~~y~~z", "(~/a y ~/b~)"])(
    "fallo 156: %j se lee igual",
    (text) => {
      for (const out of [blocks(text), paragraph(text), table(["a"], [[inline(text)]])]) {
        const html = paint(out);
        expect(html).not.toContain("<s>");
        expect(html).toContain(text);
      }
    },
  );

  it.each(["~~~a", "~~~", "~~~~ x", "texto\n~~~\nmás"])(
    "fallo 156: la línea %j no abre una valla",
    (text) => {
      for (const out of [blocks(`${text}\n\nfin`), `${paragraph(text)}\n\nfin`]) {
        expect(paint(out)).not.toContain("<pre>");
        expect(paint(out)).toContain("~~~");
        expect(paint(out)).not.toContain("\\");
      }
    },
  );

  it("fallo 156: el código, las direcciones y los destinos no cambian", () => {
    expect(blocks("`~~a~~`")).toBe("`~~a~~`");
    expect(blocks("ver https://example.test/~u/a")).toBe("ver https://example.test/~u/a");
    expect(blocks("[u](https://example.test/~u)")).toBe("[u](https://example.test/~u)");
    expect(blocks("```\n~~a~~\n```")).toBe("```\n~~a~~\n```");
    expect(blocks("vale a ~ b")).toBe("vale a ~ b");
  });
});

// Un visor con `linkify` da la dirección por terminada más tarde que nosotros: se lleva corchetes,
// barras y acentos graves, y lo que iba como código queda suelto.
describe("una dirección que sigue hasta un acento grave", () => {
  const TAG = "<img src=x onerror=alert(1)>";
  const painted = (comment: string, linkify: boolean) =>
    markdownIt({ html: true, linkify }).render(blocks(comment));

  it.each([
    "see https://a.com/![`] ",
    "https://a.com/[`",
    "https://a.com/]`",
    "https://a.com/|`",
    "https://a.com/$`",
    "https://a.com/*`",
    "https://a.com/\\`",
    "https://a.com/<x>`",
    "éhttps://a.com/`",
    "éhttps://a.com/[`",
    "ñftp://a.com/`",
    "www.a.com/![`] ",
    "mailto:a@b.com/[`",
    "(https://a.com/x)[`",
    "www.a.com,https://a.com/`",
    "http://a.com,https://b.com/`",
    "|https://a.com/(>]!/)`",
    "<https://a.com/(>]!/)`",
    "[https://a.com/(](https://b.com)!/)`",
  ])("%j no deja ninguna etiqueta suelta", (start) => {
    for (const linkify of [true, false]) {
      expect(painted(`${start}${TAG}\``, linkify)).not.toMatch(/<img/i);
    }
  });

  it.each([
    ["ver https://a.com/x[1] y `<b>`", "ver https://a.com/x\\[1\\] y `<b>`"],
    ["en https://a.com/x|y fin", "en https://a.com/x\\|y fin"],
    ["éhttps://a.com/x y `a`", "éhttps://a.com/x y `a`"],
  ])("sin acento grave pegado, %j se escribe como antes", (comment, expected) => {
    expect(blocks(comment)).toBe(expected);
  });

  it("con direcciones, signos y etiquetas al azar no sale ninguna", async () => {
    const piece = fc.constantFrom(
      ...["https://a.com/", "http://", "ftp://", "mailto:a@b.com", "www.a.com", "a.com", "://"],
      ...["[", "]", "(", ")", "|", "$", "*", "_", "\\", "`", "``", "!", "&", "é", "x", " ", "\n"],
      ...[TAG, "<script>", "<", ">", "#", "~", ".", ":", "/", "\uFEFF", "\u00a0"],
    );
    const viewers = [true, false].map((linkify) => markdownIt({ html: true, linkify }));
    await fc.assert(
      fc.property(fc.array(piece, { maxLength: 14 }), (parts) => {
        const comment = parts.join("");
        for (const written of [blocks(comment), inline(comment), paragraph(comment)]) {
          for (const viewer of viewers) {
            expect(viewer.render(written)).not.toMatch(
              /<(?!\/?(?:p|em|strong|code|pre|ul|ol|li|a|br|s|hr|blockquote|h[1-6])\b)[a-z/!]/i,
            );
          }
        }
      }),
      { numRuns: 3000 },
    );
  });

  it("muchas direcciones pegadas no cuestan de más", () => {
    const start = performance.now();
    blocks(`${"https://[".repeat(20_000)}\``);
    blocks(`${"a://".repeat(50_000)}\``);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
