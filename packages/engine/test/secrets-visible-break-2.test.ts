// La 3.8, segunda pasada: lo que sigue a la vista tras corregir la primera. Las claves son falsas y
// se montan por trozos.
import { describe, it } from "vitest";
import { expectMasked } from "./secrets-helpers";

/** Solo letras, con la palabra dentro. */
const S = ["super", "secret"].join("");

describe("R1: en YAML, lo que hay antes no cambia lo que es una clave", () => {
  it.each([
    [
      "una mezcla de ancla, como en `database.yml`",
      `development:\n  <<: *default\n  password: «${S}»\n`,
    ],
    ["una condición de una plantilla de Helm", `{{- if .Values.x }}\npassword: «${S}»\n{{- end }}`],
    ["un comentario que acaba en coma", `db:\n  host: a # uno, dos,\n  password: «${S}»`],
  ])("R1: %s", (_, marked) => {
    expectMasked(marked, 1);
  });
});

describe("R1 y R6: una palabra con mayúscula que contiene la de la clave", () => {
  it("R1: como argumento tras su nombre", () => {
    expectMasked(`form.append("password", "«Super${"secret"}»");`, 1);
  });
});
