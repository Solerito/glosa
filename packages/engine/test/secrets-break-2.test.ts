// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// Segunda pasada para romper la 3.6: archivos grandes que gastan el presupuesto de relectura, y
// claves que `main` tapaba. Lo marcado con «…» se tiene que tapar.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { expectMasked } from "./secrets-helpers";

/** Una contraseña de frase, de más de 64 caracteres y sin pinta de azar. */
const long = (i: number) => `correct-horse-battery-staple-${i}-correct-horse-battery-staple-ok`;

const lines = (count: number, make: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => make(i));

/** Las que siguen escritas, sin volcar miles en el informe. */
const shown = (text: string, keys: readonly string[]) => {
  const result = redactSecrets(text).text;
  const left = keys.filter((key) => result.includes(key));
  return { visibles: left.length, primera: left[0] };
};
const NONE = { visibles: 0, primera: undefined };

describe("R13 y R21 de la 1.5: en un archivo grande, con el presupuesto de relectura gastado", () => {
  it("minificado: las contraseñas de dentro de una función se tapan todas", () => {
    const keys = lines(2_000, long);
    const body = keys.map((key) => `b.password="${key}";go(b);`).join("");
    expect(shown(`x.token=function(){${body}};`, keys)).toEqual(NONE);
  });

  it("un objeto de funciones bajo un nombre de clave", () => {
    const keys = lines(2_000, long);
    const body = keys.map(
      (key, i) => `  a${i}: () => { const password = "${key}"; go(password); },`,
    );
    expect(shown(`const forgotPassword = {\n${body.join("\n")}\n};\n`, keys)).toEqual(NONE);
  });

  it("R3: un `auth` al final de una función larga", () => {
    const body = lines(
      1_500,
      (i) => `  const password = x${i} || "Kx${i}q9Wm"; const token = "Zp${i}v7Lt";`,
    ).join("\n");
    const text = `const resetToken = () => {\n${body}\n  get(u, { auth: ["admin", "hunter2!pos"] });\n};\n`;
    expect(shown(text, ["hunter2!pos"])).toEqual(NONE);
  });
});

describe("R19 a R23 de la 1.5: lo que `main` tapaba se sigue tapando", () => {
  it.each([
    'password="«hunter2!x»" => 200 OK',
    "- password = '«hunter2!x»' => ok",
    'password = "«hunter2!x»" => {',
  ])("R21 de la 1.5: una clave escrita antes de una flecha, %j", (marked) => {
    expectMasked(marked, 1);
  });

  it.each([
    'password:\n  "«hunter2!x»"\nif: always()',
    'password: «Qz7vK9mWp3Lt»\n    .replace(/[^a-z0-9]+/g, "-")',
  ])("R21 de la 1.5: la línea siguiente no le quita la clave, %j", (marked) => {
    expectMasked(marked, 1);
  });

  it.each([
    'password => process.env.X || "«hunter2!»"',
    'password => os.getenv("X") || "«hunter2!»"',
    'password => x or "«hunter2!»"',
    'password => SecretStr("«hunter2!»")',
  ])("R21 de la 1.5: detrás de `=>`, %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R1: las dos ramas de un condicional en una propiedad", () => {
  it("R1 y R13: con palabras compuestas también son claves", () => {
    expectMasked('{ password: isDev ? "«dev-pass-1»" : "«prod-pass-9»" }', 2);
  });
});

describe("R14: la contraseña entera, también con escapes", () => {
  it.each([
    "curl -u admin:«Passw0rd\\!x9» https://a.test",
    'curl -u admin:"«pa\\"ss1234»" https://a.test',
  ])("R14: %j", (marked) => {
    expectMasked(marked, 1);
  });
});
