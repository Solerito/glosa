// C# (3.3): código roto (R18). De cada archivo sale lo que la gramática reconoce, y el resto no se
// supone.
import { describe, expect, it } from "vitest";
import { extract, kinds } from "./adapter-helpers";
import { readFolder } from "./fixture-files";

const cs = (source: string) => extract(source, "a.cs");

describe("los archivos rotos", () => {
  const broken = readFolder("broken");

  it.each([
    ["bad-encoding.cs", ["class C", "constant C.Name", "method C.Stays"], 1],
    [
      "conflict.cs",
      [
        "class Before",
        "class Settings",
        "property Settings.Limit",
        "property Settings.Limit",
        "method Settings.After",
      ],
      1,
    ],
    ["empty.cs", [], 0],
    ["truncated.cs", ["class First"], 1],
    // La clase sin cerrar se pierde; la de detrás, no.
    ["unclosed-brace.cs", ["class Before", "class After"], 1],
    // Con una cadena sin cerrar, la gramática no reconoce el método que sigue.
    ["unterminated-string.cs", ["class A", "class B"], 1],
  ])("%s", async (file, expected, warnings) => {
    const result = await extract(broken[file] as string, file);
    expect(kinds(result)).toEqual(expected);
    expect(result.diagnostics.map(({ code }) => code)).toEqual(
      Array(warnings).fill("syntax-error"),
    );
  });

  it("el aviso de un conflicto está en su primera marca", async () => {
    const result = await extract(broken["conflict.cs"] as string, "conflict.cs");
    const [{ params, at }] = result.diagnostics as [(typeof result.diagnostics)[number]];
    expect([params.count, at?.span?.startLine]).toEqual([3, 5]);
  });
});

describe("cabeceras rotas", () => {
  it("no salen, y lo demás sí", async () => {
    const result = await cs(`public class X {
  public void F(int a, ) { }
  public void G( { }
  public int H => ;
  public void I() { x( }
  public void J() {}
}
public class Y {}`);
    expect(kinds(result)).toEqual(["class X", "method X.I", "method X.J", "class Y"]);
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["syntax-error"]);
  });

  it("un método que se ha salido de su clase no pasa por función", async () => {
    const result = await cs("public class X {\n}\n}\npublic void Loose() {}\n");
    expect(kinds(result)).toEqual(["class X"]);
  });

  it.each([
    'class A { string s = @"',
    'class A { string s = """\n',
    "class A { /* sin cerrar",
    "namespace ; class { void ( => }}}",
    "#if\n#else\n#else\n#endif\n#endif\n#elif\n",
    "<<<<<<< a\n",
    "A<".repeat(50),
  ])("%j termina sin lanzar", async (source) => {
    await expect(cs(source)).resolves.toBeDefined();
  });
});

it("cancelado, no saca nada", async () => {
  const result = await extract("class A { }", "a.cs", { aborted: true });
  expect(result.symbols).toEqual([]);
});
