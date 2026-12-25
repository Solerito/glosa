// C# (3.3): lo que los cambios de `security/` dejan pasar o tapan de más.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { analyze } from "./analyze-helpers";

describe("de más: código que no es una clave", () => {
  const source = (literal: string) =>
    `export function buildValue() { return 1; }\nexport function f() { return ${literal}+buildValue()+"\\""; }`;

  it.each([
    ["TypeScript", '"token=\\""+user.name+"\\""'],
    ["Python", '"token=\\""+value+"\\""'],
  ])("R21 de la 1.5: en %s no se tapa la concatenación", (_, written) => {
    expect(redactSecrets(written).text).toBe(written);
  });

  it("la llamada que va entre comillas escapadas sigue saliendo en las relaciones", async () => {
    const { model } = await analyze({ "a.ts": source('"token=\\""') });
    expect(model.relations.filter(({ kind }) => kind === "calls")).toHaveLength(1);
  });
});

describe("de menos: claves de C#", () => {
  it.each([
    ["atributo con cadena en bruto", '[Auth(Key = """Zq7-k3y""")]'],
    ["cadena de conexión con la clave entre apóstrofos", "\"Server=db;Password='Zq7-k3y';\""],
  ])("R24 de la 1.5: %s", (_, written) => {
    expect(redactSecrets(written).text).not.toContain("Zq7-k3y");
  });
});

describe("tapar una clave no estropea el comentario", () => {
  it("R14: la clave de `<c>` se tapa y la etiqueta se sigue leyendo", async () => {
    const { model } = await analyze({
      "a.cs": "/// <summary><c>Server=db;Password=Zq7-k3y</c></summary>\nclass C { }",
    });
    expect(model.symbols[0]?.doc?.summary).toBe("`Server=db;Password=***`");
  });
});
