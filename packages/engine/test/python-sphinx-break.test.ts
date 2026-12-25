// Ataques a R9 de la 3.5 (marcas de Sphinx): lo que no puede llegar al modelo, propiedades y tiempo.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type DocText, parseDocstring, parsePlain } from "../src/adapters/python/doc-format";
import { readSphinx } from "../src/adapters/python/sphinx";
import { extract, find } from "./adapter-helpers";
import { analyze } from "./analyze-helpers";

const sourceOf = (body: string) =>
  `def f(a):\n    r"""\n${body
    .split("\n")
    .map((line) => (line === "" ? "" : `    ${line}`))
    .join("\n")}\n    """\n`;

const docOf = async (source: string) => find(await extract(source, "a.py"), "f").doc;
const summaryOf = async (body: string) => (await docOf(sourceOf(body)))?.summary;

const stringsOf = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(stringsOf)
      : [];

const read = (lines: string[], parse = parseDocstring): DocText => readSphinx(lines, parse);

describe("R9: la marca interna no llega al modelo", () => {
  it.each([":param :class:`X`: desc", ":param :obj:`x`: desc", ":arg :py:data:`SALT`: desc"])(
    "un campo cuyo nombre es un rol: %s",
    async (field) => {
      const project = await analyze({ "a.py": sourceOf(`Uno.\n\n${field}`) });
      const dirty = stringsOf(project.model).filter((text) => text.includes("\u0000"));
      expect(dirty).toEqual([]);
    },
  );

  const piece = fc.constantFrom(
    ":class:`",
    ":ref:`",
    ":py:meth:`",
    "`",
    "``",
    "~",
    "!",
    ".",
    "<",
    ">",
    " ",
    "\n",
    "\n\n",
    "\n    ",
    "a",
    "b",
    "::",
    ">>> ",
    "```",
    "Args:\n    ",
    "Returns:\n    ",
    "Raises:\n    ",
    "Examples\n--------\n",
    ".. deprecated:: 1\n",
    ":returns: ",
    ":type a: ",
    ":raises ",
    ":rtype: ",
    ": ",
  );
  const noise = fc.array(piece, { maxLength: 30 }).map((parts) => parts.join("").split("\n"));

  it("con cualquier mezcla de marcas y secciones", async () => {
    await fc.assert(
      fc.asyncProperty(noise, async (lines) => {
        for (const parse of [parseDocstring, parsePlain]) {
          expect(stringsOf(read(lines, parse)).join("")).not.toContain("\u0000");
        }
      }),
      { numRuns: 3000 },
    );
  });

  it("sin ningún rol, sale lo mismo que antes", async () => {
    await fc.assert(
      fc.asyncProperty(noise, async (lines) => {
        const plain = lines.map((line) => line.replaceAll(":`", ": "));
        expect(read(plain)).toEqual(parseDocstring(plain));
      }),
      { numRuns: 1000 },
    );
  });

  it("no se pierde texto: cada rol deja su nombre y lo demás queda igual", async () => {
    const word = fc.stringMatching(/^[a-zñáé🙂]{1,6}$/u);
    const segment = fc.oneof(
      word.map((w) => ({ written: w, shown: w })),
      word.map((w) => ({ written: `:class:\`~m.${w}\``, shown: `\`${w}\`` })),
      word.map((w) => ({ written: `:py:func:\`m.${w}\``, shown: `\`m.${w}\`` })),
      word.map((w) => ({ written: `:ref:\`${w} ${w} <d>\``, shown: `${w} ${w}` })),
      word.map((w) => ({ written: `\`\`:class:\`${w}\`\`\``, shown: `\`\`:class:\`${w}\`\`\`` })),
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(segment, { minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: 5 }),
        async (lines) => {
          const written = lines.map((line) => line.map((s) => s.written).join(" "));
          const shown = lines.map((line) => line.map((s) => s.shown).join(" "));
          expect(read(written, parsePlain).summary).toBe(shown.join("\n"));
        },
      ),
      { numRuns: 1000 },
    );
  });
});

describe("R9: finales de línea y secretos", () => {
  it("con CRLF sale lo mismo que con LF", async () => {
    const source = sourceOf(
      "Á :class:`~app.\nSigner` 🙂 y :ref:`cómo\nse firma <x>`.\n\nArgs:\n    a: Ver :data:`SALT`::\n\n        :class:`raw`",
    );
    const lf = await docOf(source);
    const crlf = await docOf(source.replaceAll("\n", "\r\n"));
    expect(crlf).toEqual({ ...lf, span: crlf?.span });
    expect(lf?.summary).toBe("Á `Signer` 🙂 y cómo\nse firma.");
  });

  it("una clave dentro de un rol sigue tapada", async () => {
    const key = ["ghp", "a1B2".repeat(9)].join("_");
    const project = await analyze({ "a.py": sourceOf(`Usa :code:\`${key}\` aquí.`) });
    expect(stringsOf(project.model).join("\n")).not.toContain(key);
    expect(project.model.symbols[0]?.doc?.summary).toContain("***");
  });
});

describe("R9: marcas que Sphinx admite y aún se ven en crudo", () => {
  it("`texto<destino>` sin espacio se enseña como «texto»", async () => {
    expect(await summaryOf("Mira :ref:`la firma<signing>`.")).toBe("Mira la firma.");
  });

  it.each([[":external:py:class:`int`"], [":external+python:py:class:`int`"]])(
    "intersphinx: %s",
    async (role) => {
      expect(await summaryOf(`Un ${role} cualquiera.`)).toBe("Un `int` cualquiera.");
    },
  );

  it.each(["ipython", "plot", "jupyter-execute", "prompt"])(
    "dentro de `.. %s::` no se toca nada",
    async (directive) => {
      const code = 's = ":class:`~app.Signer`"';
      const doc = await docOf(sourceOf(`Uno.\n\n.. ${directive}::\n\n    ${code}`));
      expect([doc?.description, ...(doc?.examples ?? [])].join("\n")).toContain(code);
    },
  );
});

describe("R9: el tiempo crece como el tamaño", () => {
  const time = (lines: string[]) => {
    let best = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      read(lines);
      best = Math.min(best, performance.now() - started);
    }
    return best;
  };

  it.each([
    ["roles sin cerrar", ":class:`x "],
    ["dobles acentos sin cierre válido", "a ``b "],
    ["campos con rol", ":param a: :class:`b`\n"],
    ["aperturas de bloque", "x::\n\n"],
    ["ejemplos subrayados", "Examples\n--------\n:class:`a`\n"],
    ["un rol con muchas líneas acabadas en punto", "a.\n"],
  ])(
    "%s: 4 veces más texto no cuesta 10 veces más",
    async (name, piece) => {
      const of = (size: number) => {
        const body = piece.repeat(Math.ceil(size / piece.length));
        return (name.startsWith("un rol") ? `:class:\`${body}z\`` : `:class:\`A\`\n${body}`).split(
          "\n",
        );
      };
      const small = time(of(250_000));
      const large = time(of(1_000_000));
      expect(large).toBeLessThan(Math.max(small, 25) * 10);
    },
    120_000,
  );
});
