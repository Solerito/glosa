// Segunda pasada sobre la 3.4: lo que las correcciones han dejado a medias. Un caso mínimo por fallo,
// sus controles y el orden de los archivos.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { linkProject } from "../src";
import { link, prepare, relationLine } from "./linking-helpers";

const USINGS = "using Microsoft.AspNetCore.Mvc;\nusing Microsoft.AspNetCore.Builder;\n";

const project = (source: string) => link({ "c.cs": USINGS + source });
const routes = async (source: string) =>
  (await project(source)).endpoints.map(({ method, path }) => `${method} ${path}`).sort();
const relations = async (files: Record<string, string>) =>
  (await link(files)).relations.map(relationLine);

/** Un controlador `CController` que hereda de uno abstracto. */
const inherited = (base: string, derived: string) =>
  `[ApiController][Route("[controller]/[action]")]
public abstract class B : ControllerBase { ${base} }
public class CController : B { ${derived} }`;

const generic = (derived: string) =>
  `[ApiController][Route("[controller]")]
public abstract class B<T> : ControllerBase { [HttpPost] public virtual void G(T a) {} }
public class CController : B<Book> { ${derived} }
public class Book {}`;

describe("acciones que se sustituyen", () => {
  it("R14: [NonAction] al sustituir a la de una base genérica la quita", async () => {
    expect(await routes(generic("[NonAction] public override void G(Book a) {}"))).toEqual([]);
  });

  it("R18: quien atiende la sustituida de una base genérica es la que sustituye", async () => {
    const { endpoints } = await project(generic("public override void G(Book a) {}"));
    expect(endpoints.map(({ handlerId }) => handlerId)).toEqual(["s:c.cs#CController.G~0"]);
  });

  it("R14: string y string? son la misma firma al sustituir", async () => {
    const source = inherited(
      "[HttpGet] public virtual void G(string a) {}",
      "[NonAction] public override void G(string? a) {}",
    );
    expect(await routes(source)).toEqual([]);
  });

  it("R14: [ActionName] se hereda al sustituir", async () => {
    const source = inherited(
      '[HttpGet, ActionName("z")] public virtual void G() {}',
      "public override void G() {}",
    );
    expect(await routes(source)).toEqual(["GET /C/z"]);
  });

  it("R14: si al sumar los de la base se pasa del tope, se avisa", async () => {
    const many = (prefix: string) =>
      Array.from({ length: 40 }, (_, at) => `[HttpGet("${prefix}${at}")]`).join("");
    const source = inherited(
      `${many("b")} public virtual void G() {}`,
      `${many("d")} public override void G() {}`,
    );
    const { endpoints, diagnostics } = await project(source);
    expect(endpoints.length === 80 || diagnostics.length > 0).toBe(true);
  });

  it("R14: la ruta heredada con una constante se lee donde se escribió", async () => {
    const found = await link({
      "b.cs": `${USINGS}namespace A; static class Routes { public const string One = "base"; }
[ApiController] public abstract class B : ControllerBase {
  [HttpGet(Routes.One)] public virtual void G() {} }`,
      "c.cs": `${USINGS}namespace Z; static class Routes { public const string One = "other"; }
[Route("c")] public class CController : A.B { public override void G() {} }`,
    });
    expect(found.endpoints.map(({ path }) => path)).toEqual(["/c/base"]);
  });
});

describe("acciones que se pierden", () => {
  it("R14: una sobrecarga propia de Equals o ToString sí es una acción", async () => {
    const source = `[ApiController][Route("a")] public class XController : ControllerBase {
  [HttpGet("eq/{id}")] public void Equals(int id) {}
  [HttpGet("s")] public string ToString(int x) => ""; }`;
    expect(await routes(source)).toEqual(["GET /a/eq/:id", "GET /a/s"]);
  });
});

describe("relaciones que no son", () => {
  const types = "namespace N; public class Customer {} public class Admin {}";

  it.each([
    [
      "nameof de una propiedad",
      "public string Customer { get; set; } void F() { var s = nameof(Customer); }",
    ],
    [
      "case de una constante",
      'const string Admin = "a"; void F(string s) { switch (s) { case Admin: break; } }',
    ],
  ])("R3: %s que se llama como un tipo no une archivos", async (_, body) => {
    const found = await relations({ "r.cs": types, "a.cs": `using N; class Order { ${body} }` });
    expect(found).not.toContain("a.cs imports r.cs");
  });

  it("R1: un alias dentro del namespace gana a los tipos de los que lo contienen", async () => {
    const found = await relations({
      "r.cs": "namespace App { public class Repo {} }",
      "o.cs": "namespace Other { public class Repo {} }",
      "a.cs": "namespace App.Sub { using Repo = Other.Repo; class X { void F() { new Repo(); } } }",
    });
    expect(found).toContain("a.cs#X.F instantiates o.cs#Repo");
  });
});

describe("controles", () => {
  it("R14: sustituir en una base sin genéricos cambia quién atiende y respeta [NonAction]", async () => {
    const base = "[HttpPost] public virtual void G(int a) {}";
    const kept = await project(inherited(base, "public override void G(int a) {}"));
    expect(kept.endpoints.map(({ handlerId }) => handlerId)).toEqual(["s:c.cs#CController.G~0"]);
    const source = inherited(base, "[NonAction] public override void G(int a) {}");
    expect(await routes(source)).toEqual([]);
  });

  it("R3: nameof del tipo, sin miembro que lo tape, sí une", async () => {
    const found = await relations({
      "r.cs": "namespace N; public class Customer {}",
      "a.cs": "using N; class Order { void F() { var s = nameof(Customer); } }",
    });
    expect(found).toContain("a.cs imports r.cs");
  });
});

describe("orden", () => {
  it("R19: barajar archivos con herencia anidada, partial y MapGroup no cambia nada", async () => {
    const app = "var app = WebApplication.CreateBuilder(args).Build();\n";
    const mapper = (name: string, body: string) =>
      `${USINGS}static class ${name} { public static void Map(RouteGroupBuilder g) { ${body} } }`;
    const input = await prepare({
      "z.cs": `namespace N; public class Base { public class Inner {
  public class Deep { public static void Go() {} } } }`,
      "a.cs": "namespace N; partial class A { public class Q : Inner {} }",
      "m.cs": "namespace N; partial class A : Mid {} class Mid : Base {}",
      "w.cs": "namespace N; class W : A.Q { void F() { Deep.Go(); } }",
      "c.cs":
        "namespace N; class C1 : C2.X { public class Y {} } class C2 : C1.Y { public class X {} }",
      "r.cs": `${USINGS}${app}U1.Map(app.MapGroup("/g")); U2.Map(app.MapGroup("/h"));`,
      "s.cs": mapper("U1", 'g.MapGet("/1", () => 1); U2.Map(g.MapGroup("/n"));'),
      "t.cs": mapper("U2", 'g.MapGet("/2", () => 1); U1.Map(g);'),
      "k.cs": `${USINGS}[ApiController] public abstract partial class K : ControllerBase {
  [HttpGet("a")] public virtual void G() {} }`,
      "l.cs": `${USINGS}[Route("l1")] public partial class L : K { public override void G() {} }`,
      "b.cs": `${USINGS}[Route("l2")] public partial class L { [HttpGet("z")] public void H() {} }`,
    });
    const told = (changed: typeof input) => {
      const { relations, endpoints, diagnostics } = linkProject(changed);
      return JSON.stringify([relations, endpoints, diagnostics]);
    };
    const expected = told(input);
    const all = <T>(list: readonly T[]) =>
      fc.shuffledSubarray([...list], { minLength: list.length });
    await fc.assert(
      fc.asyncProperty(all(input.extractions), all(input.files), async (extractions, files) => {
        expect(told({ ...input, extractions, files })).toBe(expected);
      }),
      { numRuns: 100 },
    );
  });
});
