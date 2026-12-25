// 3.4: saltado el archivo que tumba la gramática, y el de los corchetes que la hace fallar, el resto
// del proyecto sale enlazado.
import { expect, it } from "vitest";
import { analyze } from "./analyze-helpers";

it("R19: sin los archivos saltados o fallidos, el resto sale enlazado", async () => {
  const project = await analyze(
    {
      "a.cs": `class A { void F(object o) { var x = o${" is A".repeat(26_200)}; } }`,
      "d.cs": `class D { ${"int"}${"[]".repeat(16_300)} x; }`,
      "b.cs": "class B { void F() { new C(); } }",
      "c.cs": "class C {}",
    },
    { avoid: { files: [{ path: "a.cs", reason: "crashed" }], grammars: [] } },
  );
  expect(project.model.files.map(({ path, status }) => `${path} ${status.kind}`).sort()).toEqual([
    "a.cs failed",
    "b.cs analyzed",
    "c.cs analyzed",
    "d.cs failed",
  ]);
  expect(project.model.relations.map(({ kind }) => kind).sort()).toEqual([
    "imports",
    "instantiates",
  ]);
}, 60_000);
