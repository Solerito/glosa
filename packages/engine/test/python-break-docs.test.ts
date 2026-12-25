// R13: de un docstring no se pierde ninguna palabra, sea cual sea su forma.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { extract, find } from "./adapter-helpers";

/** Todo lo que sale de un docstring: el comentario y los tipos que haya puesto en el código. */
async function everything(source: string): Promise<string> {
  const { module, symbols } = await extract(source, "a.py");
  const [symbol] = symbols;
  return JSON.stringify([module.doc, symbol?.doc, symbol?.callable, symbol?.valueType]);
}

const moduleDoc = (body: string) => `"""Mod.\n\n${body}\n"""\n`;
const functionDoc = (signature: string, body: string) =>
  `def ${signature}:\n    """S.\n\n    ${body.replaceAll("\n", "\n    ")}\n    """\n`;

describe("R13: en el docstring del módulo", () => {
  it.each([
    ["Google, tipo de un parámetro", "Args:\n    x (TipoUno): algo"],
    ["Google, tipo del retorno", "Returns:\n    TipoUno: algo"],
    ["NumPy, tipo de un parámetro", "Parameters\n----------\nx : TipoUno\n    algo"],
    ["NumPy, tipo del retorno", "Returns\n-------\nTipoUno\n    algo"],
    ["reST `:type`", ":param x: algo\n:type x: TipoUno"],
    ["reST `:rtype`", ":rtype: TipoUno"],
    ["Epytext `@type`", "@param x: algo\n@type x: TipoUno"],
  ])("R13: %s no desaparece", async (_, body) => {
    expect(await everything(moduleDoc(body))).toContain("TipoUno");
  });
});

describe("R13 y R14: en el de una función", () => {
  it("R13: lo que sigue a `, default` en NumPy no desaparece", async () => {
    const body = "Parameters\n----------\na : int, default PALABRA\n    texto";
    expect(await everything(functionDoc("f(a: int = 1)", body))).toContain("PALABRA");
  });

  it("R13: ni entre paréntesis, en Google", async () => {
    const body = "Args:\n    a (int, default PALABRA): texto";
    expect(await everything(functionDoc("f(a=2)", body))).toContain("PALABRA");
  });

  it("R13: el tipo de `:param Tipo a` se conserva aunque haya un `:type a` delante", async () => {
    const body = ":type a: TipoUno\n:param TipoDos a: texto";
    expect(await everything(functionDoc("f(a)", body))).toContain("TipoDos");
  });

  it.each(["f(a)", "f(a=None)"])(
    "R14: en `%s`, `defaultdict` dentro del tipo no lo corta",
    async (signature) => {
      const body = "Args:\n    a (Union[dict, defaultdict]): texto";
      const result = await extract(functionDoc(signature, body), "a.py");
      expect(find(result, "f").callable?.parameters[0]?.type?.text).toBe(
        "Union[dict, defaultdict]",
      );
    },
  );
});

/**
 * La propiedad sin las formas que ya fallan arriba (`, default`, `:param Tipo a` junto a `:type`):
 * el resto, mezclado en cualquier orden, no pierde nada.
 */
type Block = (word: () => string) => string;
const BLOCKS: Block[] = [
  (w) => `${w()} ${w()}`,
  (w) => `${w()}: ${w()}`,
  (w) => `Args:\n    a: ${w()}\n        ${w()}`,
  (w) => `Args:\n    b (${w()}): ${w()}`,
  (w) => `Args:\n    ${w()} ${w()}`,
  (w) => `Returns:\n    ${w()}: ${w()}`,
  (w) => `Raises:\n    ${w()}: ${w()}\n    ${w()} ${w()}: ${w()}`,
  (w) => `Yields:\n    ${w()}: ${w()}`,
  (w) => `Example:\n    ${w()}`,
  (w) => `:param a: ${w()}`,
  (w) => `:type a: ${w()}`,
  (w) => `:param: ${w()}`,
  (w) => `:rtype: ${w()}`,
  (w) => `:returns: ${w()}`,
  (w) => `:raises ${w()}: ${w()}`,
  (w) => `.. deprecated:: ${w()}\n    ${w()}`,
  (w) => `Parameters\n----------\nb : ${w()}\n    ${w()}\n${w()} ${w()}`,
  (w) => `Returns\n-------\n${w()}\n    ${w()}`,
  (w) => `Returns\n-------\n${w()} : ${w()}\n    ${w()}`,
  (w) => `Raises\n------\n${w()}\n    ${w()}`,
  (w) => `Notes\n-----\n${w()}`,
  (w) => `>>> ${w()}\n${w()}`,
  (w) => `\`\`\`\n${w()}\n\`\`\``,
];

describe("R13: propiedad", () => {
  it("R13: ninguna palabra se pierde en funciones y clases", async () => {
    const picks = fc.array(fc.tuple(fc.constantFrom(...BLOCKS), fc.constantFrom("\n", "\n\n")), {
      minLength: 1,
      maxLength: 6,
    });
    await fc.assert(
      fc.asyncProperty(picks, fc.boolean(), async (chosen, isClass) => {
        const words: string[] = [];
        const word = () => {
          words.push(`Zz${words.length}z`);
          return words.at(-1) as string;
        };
        const body = chosen.map(([block, gap]) => block(word) + gap).join("");
        const source = isClass
          ? functionDoc("f(a)", body).replace("def f(a):", "class C:")
          : functionDoc("f(a, b: int = 0)", body);
        const out = await everything(source);
        expect(words.filter((each) => !out.includes(each))).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });
});
