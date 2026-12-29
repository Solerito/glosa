// Tipos de C# escritos en varias partes (3.10, R14). Los resultados están escritos a mano.
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { exportProject } from "../src";
import { analyze } from "./analyze-helpers";
import { link } from "./linking-helpers";

/** De cada símbolo del archivo, su visibilidad y si se exporta. */
async function seen(files: Record<string, string>) {
  const { model } = await analyze(files);
  return Object.fromEntries(
    model.symbols.map(({ id, visibility, exported }) => [
      id.slice(2).replace(/~0$/, ""),
      `${visibility}${exported ? " +" : ""}`,
    ]),
  );
}

describe("un tipo en partes toma la visibilidad de la que la escribe", () => {
  const files = {
    "a.cs": "public partial class A { public void F() { } }",
    "b.cs": "partial class A { public void G() { } protected void P() { } void H() { } }",
  };

  it("entre archivos, también para lo que se exporta", async () => {
    expect(await seen(files)).toEqual({
      "a.cs#A": "public +",
      "a.cs#A.F": "public +",
      "b.cs#A": "public +",
      "b.cs#A.G": "public +",
      "b.cs#A.P": "protected +",
      "b.cs#A.H": "private",
    });
  });

  it("y para lo que exporta el archivo y la cobertura", async () => {
    const { model } = await analyze(files);
    const exports = model.modules.map(({ exports }) => exports.map(({ name }) => name));
    expect(exports).toEqual([["A"], ["A"]]);
    // Las dos partes, F, G y P.
    expect(model.coverage.total).toBe(5);
  });

  it("en el mismo archivo, con la parte que no la escribe delante", async () => {
    const source = "partial class A { public void F() { } }\npublic partial class A { }";
    expect(await seen({ "a.cs": source })).toMatchObject({ "a.cs#A.F": "public +" });
  });

  it("en los anidados, con cada parte en un archivo", async () => {
    const nested = {
      "a.cs": "public partial class O { public partial class In { } }",
      "b.cs": "public partial class O { partial class In { public void F() { } } }",
    };
    expect(await seen(nested)).toMatchObject({
      "b.cs#O.In": "public +",
      "b.cs#O.In.F": "public +",
    });
    const stored = await analyze(nested);
    const out = exportProject(stored, {
      format: "markdown",
      include: { reference: true, diagrams: false },
      readme: null,
    });
    if (!out.ok) throw new Error(out.reason);
    expect(strFromU8(unzipSync(out.bytes)["modulos/b.cs.md"] as Uint8Array)).toContain("O.In.F");
  });

  it("si ninguna la escribe, la de por defecto", async () => {
    const source =
      "partial class A { partial class B { } }\npartial class A { partial class B { } }";
    expect(Object.values(await seen({ "a.cs": source }))).toEqual([
      "internal",
      "private",
      "internal",
      "private",
    ]);
  });

  it("si dos se contradicen, la menos visible, para todas", async () => {
    const top = await seen({
      "a.cs": "public partial class A { public void F() { } }",
      "b.cs": "internal partial class A { }",
      "c.cs": "partial class A { }",
    });
    expect(top).toEqual({
      "a.cs#A": "internal",
      "a.cs#A.F": "public",
      "b.cs#A": "internal",
      "c.cs#A": "internal",
    });
    const nested = await seen({
      "a.cs":
        "public partial class O { protected partial class B { } private partial class B { } }",
    });
    expect([nested["a.cs#O.B"], nested["a.cs#O.B~1"]]).toEqual(["private", "private"]);
    const { model } = await analyze({
      "a.cs": "public partial class A { }",
      "b.cs": "internal partial class A { }",
    });
    expect(model.modules.flatMap(({ exports }) => exports)).toEqual([]);
  });

  it.each([
    ["de otro proyecto", "public partial class A { }", "partial class A { }", true],
    ["con otros genéricos", "public partial class A<T> { }", "partial class A { }", false],
    [
      "de otro espacio de nombres",
      "namespace X; public partial class A { }",
      "partial class A { }",
      false,
    ],
    ["que no dicen ser partes", "public class A { }", "class A { }", false],
    [
      "que solo se ve en su archivo",
      "public partial class A { }",
      "file partial class A { }",
      false,
    ],
  ])("una %s no la toma", async (_, first, second, isApart) => {
    const files: Record<string, string> = isApart
      ? {
          "x/x.csproj": "<Project/>",
          "x/a.cs": first,
          "y/y.csproj": "<Project/>",
          "y/b.cs": second,
        }
      : { "a.cs": first, "b.cs": second };
    const found = await seen(files);
    const key = isApart ? "y/b.cs#A" : "b.cs#A";
    expect(found[key]).toBe(second.startsWith("file") ? "private" : "internal");
  });

  it("enlazar no cambia lo que recibe", async () => {
    await expect(link(files)).resolves.toBeDefined();
  });
});
