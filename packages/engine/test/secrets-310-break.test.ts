// Lo que rompe el bloque A de la 3.10. Las claves son falsas y van montadas por trozos.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { redactComment } from "../src/security/redact";
import { expectDoor, K, kept, outputs } from "./secrets-review-helpers";

/** La que se escribe en un ejemplo y en muchos sitios de verdad: un nombre de clave y cifras. */
const P = ["Pass", "word", "123"].join("");
const WORD = ["hunter", "zorro"].join("");

/** En un texto suelto y en un comentario, que es donde valen R1 y R2. */
function loose(marked: string): void {
  expectDoor(redactSecrets, marked);
  expectDoor(redactComment, marked);
}

describe("R1: una clave que acaba como un nombre de clave y cifras", () => {
  it.each([
    `Database password: «${P}»`,
    `Database password: «${P}».`,
    `(password: «${P}»)`,
    `user: admin, password: «${P}»`,
    `Client secret: «${["Secret", "2024"].join("")}»`,
    `DB password = «${["MiPass", "word", "2024"].join("")}»`,
  ])("R1: %s", (text) => loose(text));

  it("R5: lo que empieza por `my`, lleva cifras y va tras una etiqueta", () => {
    loose(`Database password: «${["MyPass", "word123"].join("")}»`);
  });

  it("R1: no llega al modelo, a las fichas ni al zip", { timeout: 30_000 }, async () => {
    const { everything } = await outputs({
      "src/a.ts": `/** Database password: ${P} */\nexport function a() {}\n`,
      "app/b.py": `def b():\n    """Database password: ${P}"""\n`,
    });
    expect(everything).not.toContain(P);
  });

  it("R1: cualquier nombre de clave seguido de cifras", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom("Password", "Secret", "Token", "MiPassword", "AdminSecret"),
        fc.integer({ min: 100, max: 9999 }),
        (word, digits) => {
          const value = `${word}${digits}`;
          expect(redactSecrets(`Database password: ${value}`).text).not.toContain(value);
        },
      ),
      { numRuns: 30 },
    );
  });
});

describe("R1: contraseñas que se toman por un tipo o un término, con texto detrás", () => {
  it.each([
    ["Verano", "24", "Segura"],
    ["Correct-Horse", "-Battery", "9"],
    ["verano.", "sol", "2024"],
    ["Win", "dows", "2024"],
  ])("R1: %s%s%s", (...parts) => loose(`Database password: «${parts.join("")}» (solo pruebas)`));
});

describe("R1: la línea comentada sin blanco tras la almohadilla", () => {
  it.each(["#password: ", "  #password = ", "#DB_PASSWORD: ", "#contraseña: ", "#API key: "])(
    "R1: %s",
    (lead) => expectDoor(redactSecrets, `${lead}«${K}»`),
  );
});

// Lo que la IA mandaría (PLAN.md 6.3): la función entera, con las marcas de su comentario.
describe("R2: solo letras en un comentario de una línea, leído con su código", () => {
  it.each([
    `def solo():\n    """Database password: «${WORD}»"""\n`,
    `/** Admin password: «${WORD}» */\nexport function a() {}\n`,
    `/* password: «${WORD}» */`,
    `<!-- password: «${WORD}» -->`,
    `/// <returns>Database password: «${WORD}»</returns>`,
  ])("R2: %s", (text) => expectDoor(redactSecrets, text));
});

describe("R4: las órdenes escritas como lista de YAML", () => {
  it.each([
    `command:\n  - redis-server\n  - --requirepass\n  - «${K}»\n`,
    `args:\n  - "--token"\n  - "«${K}»"\n`,
  ])("R4: %s", (text) => loose(text));
});

describe("R3: `pass` como palabra corriente no es una clave", () => {
  it.each([
    "// First pass: hoisting",
    "Result of each pass: inferred",
    "- pass: lint",
    "result = { pass: 'failed' }",
    '{ "pass": "passed" }',
  ])("R3: se queda %s", (text) => kept(text));
});
