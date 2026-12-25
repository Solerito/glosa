// C# (3.3): la otra entrada de 1 MB que tumba la gramática. Va sola: al abortar el wasm, ya no
// sirve en este proceso. Que el resto se analice saltándola está en `csharp-limits.test.ts`.
import { expect, it } from "vitest";
import { analyzeProject } from "../src";
import { open, request } from "./analyze-helpers";

it("R18: un atributo con medio millón de argumentos cae y dice qué archivo ha sido", async () => {
  const bad = `[A(${"1,".repeat(524_000)}1)] class C {}`;
  const input = await open({ "a.cs": bad, "b.cs": "class B { }" });
  // Con el reloj parado de las ayudas: en una máquina lenta, el tope de 2 s llegaría antes que la caída.
  const result = await analyzeProject(request(input));
  expect(result).toEqual({ status: "crashed", path: "a.cs" });
}, 60_000);
