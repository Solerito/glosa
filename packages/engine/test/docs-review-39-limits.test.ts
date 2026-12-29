// Segunda pasada a los comentarios y las firmas del repaso (3.9). El número es el de la fila.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { extract, find } from "./adapter-helpers";
import { analyze } from "./analyze-helpers";

/** El comentario de `function f() {}` con `lines` dentro de un `/** *\/`. */
async function js(...lines: string[]) {
  const comment = ["/**", ...lines.map((line) => (line === "" ? " *" : ` * ${line}`)), " */"];
  return docOf(`${comment.join("\n")}\nexport function f() {}`);
}

async function docOf(source: string, path = "a.ts", name = "f") {
  const { doc } = find(await extract(source, path), name);
  if (!doc) throw new Error("sin comentario");
  return doc;
}

async function csList(...items: string[]) {
  const lines = ["<remarks><list>", ...items, "</list></remarks>"];
  return docOf(`${lines.map((line) => `/// ${line}`).join("\n")}\nclass C { }`, "a.cs", "C");
}

// Partida en dos para que no parezca una clave de verdad.
const FAKE = `Summer2024${"Pass"}`;

describe("fallo 166: el asterisco que se conserva no deja una clave a la vista", () => {
  it.each([
    ["TypeScript", "a.ts", `/** * password: ${FAKE} */\nexport function f() {}\n`],
    ["C#", "a.cs", `public class A {\n/** * password: ${FAKE} */\npublic void f() {} }\n`],
  ])("%s", async (_, path, source) => {
    const { model } = await analyze({ [path]: source });
    expect(JSON.stringify(model)).not.toContain(FAKE);
  });
});

describe("fallo 144: un tabulador detrás del asterisco no es código sangrado", () => {
  it("el resumen y la descripción no empiezan por un tabulador", async () => {
    const doc = await docOf(
      "/**\n *\tSuma [dos](u).\n *\n *\tSin más.\n */\nexport function f() {}\n",
    );
    expect([doc.summary, doc.description]).toEqual(["Suma [dos](u).", "Sin más."]);
  });
});

describe("fallo 165: una valla sin cerrar no se empareja con la de un ejemplo posterior", () => {
  it("el parámetro, lo que devuelve y el ejemplo siguen en su sitio", async () => {
    const doc = await js(
      "R.",
      "",
      "```",
      "olvidada",
      "@param a uno",
      "@returns dos",
      "@example",
      "```ts",
      "f()",
      "```",
    );
    expect(doc.params).toEqual([{ name: "a", text: "uno" }]);
    expect(doc.returns).toBe("dos");
    expect(doc.examples).toEqual(["```ts\nf()\n```"]);
  });

  it("con cuatro espacios o más no es una valla: las etiquetas de detrás se leen", async () => {
    const doc = await js("R.", "", "    ```", "@param a uno", "@returns dos", "    ```");
    expect(doc.params.map(({ name }) => name)).toEqual(["a"]);
  });
});

describe("fallo 132: un ejemplo que es solo un decorador", () => {
  it("no queda vacío", async () => {
    const doc = await js("@example", "@Injectable");
    expect(doc.examples).toEqual(["@Injectable"]);
  });
});

describe("fallo 134: un valor con comentarios no se recorta", () => {
  it("un valor de Python de más de 1.000 caracteres sale entero", async () => {
    const items = Array.from({ length: 150 }, (_, i) => `    "k${i}": ${i},`).join("\n");
    const source = `def f(a={\n    # c\n${items}\n    "ultimo": 1}):\n    pass\n`;
    const { callable } = find(await extract(source, "a.py"), "f");
    expect(callable?.parameters[0]?.defaultValue).toContain('"ultimo": 1');
  });
});

describe("fallo 128: la firma sigue en una línea", () => {
  it("un texto partido con `\\` al final de línea no mete un salto en la firma", async () => {
    const source = "export function f(a = 'x\\\n   y') {}\n";
    const { signature } = find(await extract(source), "f");
    expect(signature).not.toContain("\n");
  });
});

describe("fallo 168: código con `~~~` en un elemento de lista de C#", () => {
  it("la valla no queda detrás de la viñeta, donde no se cierra", async () => {
    const doc = await csList("<item><description>~~~", "a", "~~~</description></item>");
    expect(doc.description).not.toContain("- ~~~");
  });
});

describe("fallo 163: una etiqueta conocida seguida de paréntesis", () => {
  it("`@deprecated(2.0)` sigue marcando el símbolo como obsoleto", async () => {
    const doc = await js("R.", "@deprecated(2.0) usa g");
    expect(doc.deprecated).not.toBeNull();
  });
});

describe("cada palabra de un comentario JSDoc sale una sola vez", () => {
  const piece = fc.constantFrom(
    "W",
    "W W",
    "",
    "```",
    "~~~",
    "```ts",
    "W ``` W",
    "@param W W",
    "@returns W",
    "@example W",
    "@example",
    "@deprecated W",
    "@W W",
    "@W/W",
    "@W(W)",
    "- W",
    "@throws W",
    "@see W",
  );
  const indent = fc.constantFrom("", "", "  ", "    ", "      ", "\t");

  it("con vallas, etiquetas repetidas y sangrías", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(indent, piece), { minLength: 1, maxLength: 8 }),
        async (list) => {
          const words: string[] = [];
          const lines = list.map(([space, text]) =>
            `${space}${text}`.replaceAll("W", () => {
              words.push(`zz${words.length}q`);
              return words.at(-1) as string;
            }),
          );
          const { span: _, ...doc } = await js(...lines);
          const text = JSON.stringify(doc);
          expect(words.map((word) => text.split(word).length - 1)).toEqual(words.map(() => 1));
        },
      ),
      { seed: 39, numRuns: 300 },
    );
  });
});
