// C# (3.3): un archivo que tumba el analizador se nombra, para que el worker lo salte. Va solo: al
// abortar el wasm, ya no sirve en este proceso. Lo de saltarlo está en `csharp-break-rest.test.ts`.
import { expect, it } from "vitest";
import { analyzeProject } from "../src";
import { open, request } from "./analyze-helpers";

it("R22 de la 1.3: el aviso de la caída dice qué archivo ha sido", async () => {
  const input = await open({ "a.cs": '$"{'.repeat(349_000), "b.cs": "class B { }" });
  // Con el reloj parado de las ayudas: en una máquina lenta, el tope de 2 s llegaría antes que la caída.
  const result = await analyzeProject(request(input));
  expect(result).toEqual({ status: "crashed", path: "a.cs" });
}, 60_000);
