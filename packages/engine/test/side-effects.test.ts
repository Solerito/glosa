// Lo que el empaquetador de la web puede quitar: `sideEffects` del `package.json` tiene que decir la
// verdad sobre los módulos que hacen algo al importarse.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/** Con qué puede empezar una línea sin sangrar que no ejecuta nada. */
const DECLARATION =
  /^(?:import [^"']|export |const |let |(?:async )?function\*? |class |type |interface |declare |\/\/|\/\*| \*|[)\]}>`|&])/;

it("solo `model/schema.ts` hace algo al importarse, y el paquete lo declara", () => {
  const files = readdirSync(new URL("../src", import.meta.url), {
    recursive: true,
    encoding: "utf8",
  })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".ts"));
  expect(files).toContain("model/schema.ts");
  const acting = files.filter((file) =>
    read(`src/${file}`)
      .split(/\r?\n/)
      .some((line) => line !== "" && !/^\s/.test(line) && !DECLARATION.test(line)),
  );
  // Configura zod para que no use `eval`: si se quita al empaquetar, salta la CSP.
  expect(acting).toEqual(["model/schema.ts"]);
  expect(JSON.parse(read("package.json")).sideEffects).toEqual(["./src/model/schema.ts"]);
});
