// 3.4: una cadena de `is` de 128 KB tumba la gramática, y el aviso dice qué archivo ha sido. Va
// solo: al abortar el wasm, ya no sirve en este proceso.
import { expect, it } from "vitest";
import { analyzeProject } from "../src";
import { open, request } from "./analyze-helpers";

it("R19: la caída por `o is A is A…` nombra el archivo", async () => {
  const source = `class A { void F(object o) { var x = o${" is A".repeat(26_200)}; } }`;
  const input = await open({ "a.cs": source, "b.cs": "class B { }" });
  // Con el reloj parado de las ayudas.
  expect(await analyzeProject(request(input))).toEqual({ status: "crashed", path: "a.cs" });
}, 60_000);
