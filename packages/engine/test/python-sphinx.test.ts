// Python (3.5, R9): las marcas de Sphinx de un docstring no salen en crudo.
import { describe, expect, it } from "vitest";
import { extract, find } from "./adapter-helpers";

const py = (source: string) => extract(source, "a.py");

const indented = (body: string) =>
  body
    .split("\n")
    .map((line) => (line === "" ? "" : `    ${line}`))
    .join("\n");

/** La función `f` con `body` como docstring, sangrado como se escribiría. */
const functionOf = async (body: string, header = "def f(a, b)") =>
  find(await py(`${header}:\n    r"""\n${indented(body)}\n    """\n`), "f");

const summaryOf = async (body: string) => (await functionOf(body)).doc?.summary;

describe("R9: roles de Sphinx", () => {
  it.each([
    ["Firma con :class:`~app.Signer`.", "Firma con `Signer`."],
    ["Firma con :class:`app.Signer`.", "Firma con `app.Signer`."],
    ["Firma con :py:class:`~app.Signer`.", "Firma con `Signer`."],
    ["Usa :py:meth:`Signer.sign` y :func:`sign`.", "Usa `Signer.sign` y `sign`."],
    ["Lee :attr:`~.Signer.salt`, :exc:`ValueError`.", "Lee `salt`, `ValueError`."],
    ["Ver :class:`.Signer` (:data:`~SALT`).", "Ver `Signer` (`SALT`)."],
    ["No enlaza :func:`!sign`.", "No enlaza `sign`."],
    ["Mira :ref:`cómo se firma <signing>`.", "Mira cómo se firma."],
    ["Mira :doc:`la guía </usage/signing>`.", "Mira la guía."],
    ["Es :class:`el firmador <app.Signer>`.", "Es el firmador."],
    ["Mira :ref:`signing-label`.", "Mira `signing-label`."],
    ["Un :term:`iterable` cualquiera.", "Un iterable cualquiera."],
    ["Sigue :pep:`8` y :rfc:`2616`.", "Sigue PEP 8 y RFC 2616."],
    ["(:mod:`hmac`)", "(`hmac`)"],
  ])("%s", async (written, shown) => {
    expect(await summaryOf(written)).toBe(shown);
  });

  it.each([
    ["Un :code:`List<int>` genérico.", "Un `List<int>` genérico."],
    ["Si :math:`a <b>` vale.", "Si `a <b>` vale."],
    ["Pulsa :kbd:`Ctrl+<x>`.", "Pulsa `Ctrl+<x>`."],
    ["Un :cpp:class:`vector\\<int>`.", "Un `vector\\<int>`."],
  ])("solo una referencia lleva destino: %s", async (written, shown) => {
    expect(await summaryOf(written)).toBe(shown);
  });

  it("una marca partida en dos líneas", async () => {
    const doc = (
      await functionOf("Mira :ref:`cómo se\nfirma <signing>` antes, y\n:class:`~app.\nSigner`.")
    ).doc;
    expect(doc?.summary).toBe("Mira cómo se\nfirma antes, y\n`Signer`.");
  });

  it.each([
    "Vacía :class:``.",
    "Sin cerrar :class:`Signer.",
    "Sin cerrar :class:`Signer y luego `salt`.",
    "Solo blancos :class:`   `.",
    "Sin comillas :class: Signer.",
    "Desconocido :loquesea:`Signer`.",
    "Pegado foo:class:`Signer`.",
    "Escapado \\:class:`Signer`.",
    "Acentos sueltos `Signer` y :class:.",
    ":class:`~`",
    ":class:`<a>`",
  ])("%s se queda como está", async (written) => {
    expect(await summaryOf(written)).toBe(written);
  });

  it("una marca vacía no esconde el código que viene detrás", async () => {
    expect(await summaryOf("A :class:`` y ``:class:`B` `` y :class:`C`.")).toBe(
      "A :class:`` y ``:class:`B` `` y `C`.",
    );
  });

  it("también en el resumen y la descripción del módulo y de un atributo", async () => {
    const result = await py(
      'r"""Firmas de :mod:`hmac`.\n\nVer :class:`~a.Signer`.\n"""\nSALT = 1\n"""De :class:`Signer`."""\n',
    );
    expect([result.module.doc?.summary, result.module.doc?.description]).toEqual([
      "Firmas de `hmac`.",
      "Ver `Signer`.",
    ]);
    expect(find(result, "SALT").doc?.summary).toBe("De `Signer`.");
  });
});

describe("R9: en los campos y secciones", () => {
  it("reST: parámetros, retorno, excepciones y obsoleto", async () => {
    const f = await functionOf(
      [
        "Firma.",
        "",
        ":param a: Un :class:`~app.Signer`.",
        ":type a: :class:`~app.Signer`",
        ":param :class:`int` b: Cuántas.",
        ":returns: La firma, ver :func:`sign`.",
        ":rtype: :class:`str` or :class:`bytes`",
        ":raises :class:`~app.BadSignature`: si no :meth:`~a.b.check`.",
        ".. deprecated:: 2.0",
        "   Usa :func:`sign`.",
      ].join("\n"),
    );
    expect(f.doc?.params).toEqual([
      { name: "a", text: "Un `Signer`." },
      { name: "b", text: "Cuántas." },
    ]);
    expect(f.doc?.returns).toBe("La firma, ver `sign`.");
    expect(f.doc?.throws).toEqual([{ type: "BadSignature", text: "si no `check`." }]);
    expect(f.doc?.deprecated).toBe("2.0\nUsa `sign`.");
    expect(f.callable?.parameters.map((param) => param.type?.text)).toEqual(["Signer", "int"]);
    expect(f.callable?.returnType?.text).toBe("str or bytes");
  });

  it("Google: los tipos quedan sin marcas y el texto en código", async () => {
    const f = await functionOf(
      [
        "Firma.",
        "",
        "Args:",
        "    a (:class:`~app.Signer`): Ver :data:`SALT`.",
        "",
        "Returns:",
        "    :class:`str`: La :term:`firma`.",
        "",
        "Raises:",
        "    :exc:`ValueError`: Si :obj:`None`.",
      ].join("\n"),
    );
    expect(f.doc?.params).toEqual([{ name: "a", text: "Ver `SALT`." }]);
    expect(f.doc?.returns).toBe("La firma.");
    expect(f.doc?.throws).toEqual([{ type: "ValueError", text: "Si `None`." }]);
    expect(f.callable?.parameters[0]?.type?.text).toBe("Signer");
    expect(f.callable?.returnType?.text).toBe("str");
  });

  it("NumPy", async () => {
    const f = await functionOf(
      [
        "Firma.",
        "",
        "Parameters",
        "----------",
        "a : :class:`~app.Signer`",
        "    Ver :data:`SALT`.",
        "",
        "Raises",
        "------",
        ":exc:`ValueError`",
        "    Si no.",
      ].join("\n"),
    );
    expect(f.doc?.params).toEqual([{ name: "a", text: "Ver `SALT`." }]);
    expect(f.doc?.throws).toEqual([{ type: "ValueError", text: "Si no." }]);
    expect(f.callable?.parameters[0]?.type?.text).toBe("Signer");
  });

  it("un tipo escrito entre acentos graves, sin rol, se queda como estaba", async () => {
    const f = await functionOf("Firma.\n\n:param a: A.\n:type a: `Signer`");
    expect(f.callable?.parameters[0]?.type?.text).toBe("`Signer`");
  });
});

describe("R9: dentro de un ejemplo de código no se toca nada", () => {
  const ROLE = ":class:`~app.Signer`";

  it.each([
    ["un doctest", `Uno.\n\n>>> s = "${ROLE}"\n${ROLE}`],
    ["un doctest sangrado", `Uno.\n\nAsí:\n    >>> s = "${ROLE}"\n    ${ROLE}`],
    ["sangría tras ::", `Uno::\n\n    s = "${ROLE}"\n\n    t = "${ROLE}"`],
    ["sangría tras :: sin línea en blanco", `Uno::\n    s = "${ROLE}"`],
    ["una valla", `Uno.\n\n\`\`\`\n${ROLE}\n\n${ROLE}\n\`\`\``],
    ["dobles acentos graves", `Uno \`\`${ROLE}\`\` dos.`],
    ["dobles acentos graves en dos líneas", `Uno \`\`x\n${ROLE}\`\` dos.`],
    [".. code-block::", `Uno.\n\n.. code-block:: python\n\n    s = "${ROLE}"`],
    [".. code::", `Uno.\n\n.. code::\n\n    ${ROLE}`],
  ])("%s", async (_, body) => {
    const doc = (await functionOf(body)).doc;
    const all = [doc?.summary, doc?.description, ...(doc?.examples ?? [])].join("\n");
    expect(all).toContain(ROLE);
    expect(all).not.toContain("`Signer`");
  });

  it.each([
    ["Google", `Uno.\n\nExample:\n    s = "${ROLE}"\n\n    ${ROLE}`],
    ["NumPy", `Uno.\n\nExamples\n--------\ns = "${ROLE}"`],
  ])("la sección de ejemplos de %s", async (_, body) => {
    const examples = (await functionOf(body)).doc?.examples.join("\n");
    expect(examples).toContain(ROLE);
    expect(examples).not.toContain("`Signer`");
  });

  it("lo que sigue al bloque sí se cambia", async () => {
    const doc = (
      await functionOf(
        [
          "Uno::",
          "",
          "    x",
          "",
          "Ver :func:`a`.",
          "",
          ">>> y",
          "",
          "Ver :func:`b`.",
          "",
          "Args:",
          "    a: Así::",
          "",
          "            z",
          "",
          "    b: Ver :func:`c`.",
          "",
          ".. note::",
          "",
          "    Ver :func:`d`.",
        ].join("\n"),
      )
    ).doc;
    expect(doc?.description).toContain("Ver `a`.");
    expect(doc?.description).toContain("Ver `b`.");
    expect(doc?.description).toContain("Ver `d`.");
    expect(doc?.params[1]).toEqual({ name: "b", text: "Ver `c`." });
  });

  it("un campo con un bloque de código y texto detrás", async () => {
    const doc = (
      await functionOf(
        "Uno.\n\n:param a: Así::\n\n        x = 1\n\n    Ver :func:`c`.\n:param b: B.",
      )
    ).doc;
    expect(doc?.params[0]?.text).toContain("Ver `c`.");
  });
});

describe("R9: un docstring hostil de 1 MB es lineal", () => {
  it.each([
    ":class:`",
    ":class:`a ",
    ":class:``",
    "`` a ",
    ":class:`x <",
    "::\n",
    ">>>\n",
    " ::\n  ",
    ":ref:`a <b>` ",
  ])(
    "%j repetido",
    async (piece) => {
      const body = piece.repeat(Math.ceil(1_000_000 / piece.length));
      const started = performance.now();
      await py(`def f():\n    r"""\n${indented(body)}\n    """\n`);
      expect(performance.now() - started).toBeLessThan(process.env.CI ? 12_000 : 4_000);
    },
    60_000,
  );

  it("un rol cuyo contenido son cientos de miles de líneas", async () => {
    const body = `:class:\`a\n${"b\n".repeat(300_000)}c\``;
    const started = performance.now();
    await py(`def f():\n    r"""\n${indented(body)}\n    """\n`);
    expect(performance.now() - started).toBeLessThan(process.env.CI ? 12_000 : 4_000);
  }, 60_000);
});
