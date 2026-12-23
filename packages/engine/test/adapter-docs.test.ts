// R10 y R16 a R18: comentarios. Los resultados están escritos a mano.
import { describe, expect, it } from "vitest";
import { extract, find, textAt } from "./adapter-helpers";

const summaries = async (source: string, path = "a.ts") => {
  const result = await extract(source, path);
  return Object.fromEntries(
    result.symbols.map((symbol) => [symbol.qualifiedName, symbol.doc?.summary ?? null]),
  );
};

/** Con un `import` y una función delante para que no sea el del módulo. */
const docOf = async (comment: string) =>
  (await extract(`const z = 1;\n${comment}\nfunction f() {}`)).symbols[1]?.doc;

describe("R16: qué comentario es de quién", () => {
  it.each([
    ["/** d */\nfunction f() {}", "d"],
    ["/** a */\n/** d */\nfunction f() {}", "d"],
    ["/** d */\n\n\nexport default function f() {}", "d"],
    ["export /** d */ function f() {}", "d"],
    ["/** d */ @a export class f {}", "d"],
    ["@a /** d */ export class f {}", "d"],
    ["/** d */\ndeclare function f(): void;", "d"],
    ["// d\nfunction f() {}", null],
    ["/* d */\nfunction f() {}", null],
    ["/**/\nfunction f() {}", null],
    ["/** d */\n// l\nfunction f() {}", "d"],
    ["/** d */ // l\nfunction f() {}", "d"],
    ["/** d */\r\n// l\r\n\r\n// m\r\nexport default function f() {}", "d"],
    ["/** d */\n// l\n@a\nexport class f {}", "d"],
    ["/** a */\n// l\n/** d */\n// m\nfunction f() {}", "d"],
    ["/** d */\n// l\n/* b */\n// m\nfunction f() {}", null],
    ["foo(); /** d */ // l\nfunction f() {}", null],
    ["/** d */\nfoo(); // l\nfunction f() {}", null],
    ["/** @typedef {A} B */\n// l\nfunction f() {}", null],
    ["/** d */\n/* b */\nfunction f() {}", null],
    ["/** d */\nfoo();\nfunction f() {}", null],
    ["@a({ /** d */ x: 1 }) class f {}", null],
  ])("%j", async (source, expected) => {
    const result = await extract(`const z = 1;\n${source}`);
    expect(result.symbols[1]?.doc?.summary ?? null).toBe(expected);
  });

  it("con un `//` en medio, también los miembros", async () => {
    const source = "class A {\n  /** a */\n  // l\n  a = 1; // m\n  b = 2;\n}";
    expect(await summaries(source)).toEqual({ A: null, "A.a": "a", "A.b": null });
  });

  it("un `/**` dentro de una cadena, plantilla o expresión regular no es un comentario", async () => {
    const source = `const z = 1;
const a = "/** no */"; function f() {}
const b = \`/** no */\`; function g() {}
const c = /[/**]/; function h() {}`;
    expect(Object.values(await summaries(source))).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("de miembros, enums, propiedades y parámetros de constructor", async () => {
    const source = `class A {
  /** campo */ a;
  /** método */
  @x()
  m() {}
  constructor(
    /** repo */ private repo: R,
  ) {}
}
interface I {
  /** p */ p: string;
  /** nuevo */ new (): I;
}
enum E {
  /** uno */ A,
  B, /** tres */ C = 3,
}`;
    expect(await summaries(source)).toEqual({
      A: null,
      "A.a": "campo",
      "A.m": "método",
      "A.constructor": null,
      "A.repo": "repo",
      I: null,
      "I.p": "p",
      "I.new": "nuevo",
      E: null,
      "E.A": "uno",
      "E.B": null,
      "E.C": "tres",
    });
  });

  it("con varios nombres, el de la sentencia es del primero", async () => {
    const source = `const z = 1;
/** ambos */
export const a = 1, /** b */ b = 2, c = 3;
/** patrón */
const { d, /** e */ e, f } = x;`;
    expect(await summaries(source)).toEqual({
      z: null,
      a: "ambos",
      b: "b",
      c: null,
      d: "patrón",
      e: "e",
      f: null,
    });
  });

  it("el span del comentario es el suyo, con líneas y columnas", async () => {
    const source = "const z = 1;\r\n  /** uno\r\n   * dos */\r\nfunction f() {}";
    const doc = find(await extract(source), "f").doc;
    expect(doc?.span).toEqual({
      startLine: 2,
      startColumn: 2,
      endLine: 3,
      endColumn: 11,
      startOffset: source.indexOf("/**"),
      endOffset: source.indexOf("*/") + 2,
    });
    expect(textAt(source, doc?.span ?? { startOffset: 0, endOffset: 0 })).toContain("dos");
  });
});

describe("R17: lo que dice el comentario", () => {
  it("separa resumen, descripción y etiquetas", async () => {
    const comment = `/**
 * Suma dos
 * números. Ver {@link resta}.
 *
 * Primer detalle.
 *
 * Segundo.
 * @param {number} a - el primero
 * @param [b=1] el segundo
 *   que sigue
 * @param options.deep
 * @returns {number} la suma
 * @throws {RangeError} si no cabe
 * @throws si falla
 * @example
 * suma(1)
 *   // sangrado
 * @deprecated usa otra
 * @see otra cosa
 * @internal
 */`;
    expect(await docOf(comment)).toMatchObject({
      format: "jsdoc",
      summary: "Suma dos\nnúmeros. Ver {@link resta}.",
      description: "Primer detalle.\n\nSegundo.",
      params: [
        { name: "a", text: "el primero" },
        { name: "b", text: "el segundo\n  que sigue" },
        { name: "options.deep", text: "" },
      ],
      returns: "la suma",
      throws: [
        { type: "RangeError", text: "si no cabe" },
        { type: "", text: "si falla" },
      ],
      examples: ["suma(1)\n  // sangrado"],
      deprecated: "usa otra",
      tags: [
        { name: "see", text: "otra cosa" },
        { name: "internal", text: "" },
      ],
    });
  });

  it("entiende los sinónimos", async () => {
    const comment =
      "/**\n * @arg a uno\n * @argument b dos\n * @return tres\n * @exception {E} x\n */";
    expect(await docOf(comment)).toMatchObject({
      params: [
        { name: "a", text: "uno" },
        { name: "b", text: "dos" },
      ],
      returns: "tres",
      throws: [{ type: "E", text: "x" }],
      tags: [],
    });
  });

  it("de una sola línea, con `@returns` y `{@link}` sin tipo", async () => {
    expect(await docOf("/** @returns {@link A} */")).toMatchObject({
      summary: "",
      returns: "{@link A}",
    });
  });

  it.each(["/** */", "/***/", "/**\n *\n */"])("%j es un comentario vacío", async (comment) => {
    expect(await docOf(comment)).toMatchObject({
      summary: "",
      description: "",
      params: [],
      returns: null,
      deprecated: null,
      tags: [],
    });
  });

  it("aguanta llaves y corchetes sin cerrar", async () => {
    expect(await docOf("/** @param {a */")).toMatchObject({ params: [{ name: "{a", text: "" }] });
    expect(await docOf("/** @param [a */")).toMatchObject({ params: [{ name: "a", text: "" }] });
    expect(await docOf("/** @param */")).toMatchObject({
      params: [],
      tags: [{ name: "param", text: "" }],
    });
  });

  it("un comentario sin cerrar no es un comentario", async () => {
    const result = await extract("const z = 1;\n/** abierto\nfunction f() {}");
    expect(result.symbols.map((symbol) => symbol.doc)).toEqual([null, null]);
  });
});

describe("R18: el comentario del módulo", () => {
  const moduleDoc = async (source: string) => (await extract(source)).module.doc?.summary ?? null;

  it.each(["file", "fileoverview", "module", "packageDocumentation"])(
    "con @%s es del módulo y no del símbolo",
    async (tag) => {
      const result = await extract(`/** Utilidades.\n * @${tag}\n */\nfunction f() {}`);
      expect(result.module.doc?.summary).toBe("Utilidades.");
      expect(result.symbols[0]?.doc).toBeNull();
    },
  );

  it.each([
    ["/** m */\nimport a from 'a';", "m"],
    ["/** m */\n\nfoo();", "m"],
    ["/** m */", "m"],
    ["'use strict';\n/** m */\nfoo();", "m"],
    ["#!/usr/bin/env node\n// licencia\n/** m */\nfoo();", "m"],
    ["import a from 'a';\n/** m\n * @file */\nfunction f() {}", "m"],
    ["/** s */\nfunction f() {}", null],
    ["// m\nfoo();", null],
    ["function f() {\n  /** interior */\n  const a = 1;\n}", null],
    ["foo();\n/** suelto */\nbar();", null],
  ])("%j", async (source, expected) => {
    expect(await moduleDoc(source)).toBe(expected);
  });

  it("con dos, el segundo es del símbolo", async () => {
    const result = await extract("/** m */\n\n/** s */\nfunction f() {}");
    expect(result.module.doc?.summary).toBe("m");
    expect(result.symbols[0]?.doc?.summary).toBe("s");
  });
});

describe("R10: tipos del JSDoc", () => {
  const source = `const z = 1;
/**
 * @param {string} a
 * @param {...number} rest
 * @param {object} options
 * @returns {Promise<{ a: number }>}
 */
export function f(a, { b }, ...rest) {}
/** @type {Map<string, number>} */
const m = new Map();
class A {
  /** @type {A[]} */ items = [];
  /** @returns {string} */ get name() {}
  /** @param {string} value */ set name(value) {}
}`;

  it("en JavaScript se usan si el código no los dice", async () => {
    const result = await extract(source, "a.js");
    const f = find(result, "f").callable;
    expect(f?.parameters.map((parameter) => parameter.type?.text ?? null)).toEqual([
      "string",
      null,
      "...number",
    ]);
    expect(f?.returnType).toEqual({ text: "Promise<{ a: number }>" });
    expect(find(result, "m").valueType).toEqual({ text: "Map<string, number>" });
    expect(find(result, "A.items").valueType).toEqual({ text: "A[]" });
    expect(find(result, "A.name").valueType).toEqual({ text: "string" });
    expect(find(result, "A.name", 1).valueType).toEqual({ text: "string" });
  });

  it("en TypeScript no", async () => {
    const result = await extract(source);
    const f = find(result, "f").callable;
    expect(f?.parameters.map((parameter) => parameter.type)).toEqual([null, null, null]);
    expect(f?.returnType).toBeNull();
    for (const name of ["m", "A.items", "A.name"]) expect(find(result, name).valueType).toBeNull();
  });

  it("cada `@param` da su tipo a un solo parámetro", async () => {
    const result = await extract("const z = 1;\n/** @param {T} a */\nfunction f(a, a) {}", "a.js");
    expect(find(result, "f").callable?.parameters.map((parameter) => parameter.type)).toEqual([
      { text: "T" },
      null,
    ]);
  });
});
