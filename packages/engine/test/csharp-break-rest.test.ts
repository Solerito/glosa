// C# (3.3): detrás de un archivo que se salta o que no llega a tiempo, el resto se analiza.
import { expect, it } from "vitest";
import { analyzeProject } from "../src";
import { open, projectOf, request } from "./analyze-helpers";

const REST = {
  "b.cs": "class B { }",
  "c.ts": "export const c = 1;",
  "d.py": "def d():\n    pass\n",
};

it.each([
  [
    "que tumbó el analizador",
    '$"{'.repeat(349_000),
    [{ path: "a.cs", reason: "crashed" as const }],
  ],
  ["que agota el tiempo", '@"""'.repeat(262_000), []],
] as const)(
  "R22 de la 1.3: tras un archivo %s, lo demás sale",
  async (_, bad, avoided) => {
    const input = await open({ "a.cs": bad, ...REST });
    const avoid = { files: [...avoided], grammars: [] };
    const { model } = projectOf(
      await analyzeProject(request(input, { now: () => performance.now(), avoid })),
    );
    expect(model.files[0]?.status.kind).not.toBe("analyzed");
    expect(model.symbols.map(({ name }) => name)).toEqual(["B", "c", "d"]);
  },
  60_000,
);
