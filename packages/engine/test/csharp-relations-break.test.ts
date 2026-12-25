// Intentos de romper la 3.4: rutas y relaciones que se dan por seguras y no lo son, rutas que
// ASP.NET no publica y tipos nombrados que no unen archivos. Un caso mínimo por fallo.
import { describe, expect, it } from "vitest";
import { link, relationLine } from "./linking-helpers";

const USINGS = "using Microsoft.AspNetCore.Mvc;\nusing Microsoft.AspNetCore.Builder;\n";
const APP = "var app = WebApplication.CreateBuilder(args).Build();\n";

async function endpoints(source: string) {
  return (await link({ "c.cs": USINGS + source })).endpoints;
}
const routes = async (source: string) =>
  (await endpoints(source)).map(({ method, path }) => `${method} ${path}`);
const relations = async (files: Record<string, string>) =>
  (await link(files)).relations.map(relationLine);

describe("rutas exactas que son falsas", () => {
  it.each([
    [
      "constante local",
      `${APP}P.M(app);
public class P { const string Path = "/real";
  public static void M(WebApplication w) { const string Path = "/other"; w.MapGet(Path, () => 1); } }`,
    ],
    [
      "parámetro",
      `public class P { const string Path = "/real";
  public static void M(WebApplication a, string Path) { a.MapGet(Path, () => 1); } }`,
    ],
  ])(
    "R14/R16: un %s que tapa a la constante de la clase no da su valor por seguro",
    async (_, s) => {
      const found = await endpoints(s);
      expect(found).toHaveLength(1);
      expect(found.filter((e) => e.path === "/real" && e.confidence === "exact")).toEqual([]);
    },
  );

  it("R14: [action] quita el Async del final, como ASP.NET", async () => {
    const source = `[ApiController][Route("api/[controller]/[action]")]
public class XController : ControllerBase { [HttpGet] public void ListAsync() {} }`;
    expect(await routes(source)).toEqual(["GET /api/X/List"]);
  });

  it("R13: una clase con [NonController] no publica nada", async () => {
    const source = `[NonController][ApiController][Route("a")]
public class XController : ControllerBase { [HttpGet] public void L() {} }`;
    expect(await routes(source)).toEqual([]);
  });

  it("R13: un controlador anidado en otra clase no lo descubre ASP.NET", async () => {
    const source = `public class Outer { [ApiController][Route("a")]
public class XController : ControllerBase { [HttpGet] public void L() {} } }`;
    expect(await routes(source)).toEqual([]);
  });

  it("R14: ToString y GetHashCode sustituidos no son acciones", async () => {
    const source = `[ApiController][Route("api/[action]")]
public class XController : ControllerBase {
  public override string ToString() => ""; public override int GetHashCode() => 1; }`;
    expect(await routes(source)).toEqual([]);
  });

  it("R14: [NonAction] de la base vale para quien la sustituye", async () => {
    const source = `[ApiController][Route("a")]
public abstract class B : ControllerBase { [NonAction] public virtual void G() {} }
public class CController : B { [HttpGet] public override void G() {} }`;
    expect(await routes(source)).toEqual([]);
  });

  it("R14: al sustituir, los verbos de la base se suman a los propios", async () => {
    const source = `[ApiController]
public abstract class B : ControllerBase { [HttpGet("q")] public virtual void G() {} }
[Route("c")] public class CController : B { [HttpPost("p")] public override void G() {} }`;
    expect((await routes(source)).sort()).toEqual(["GET /c/q", "POST /c/p"]);
  });
});

describe("relaciones que no son", () => {
  const repo = "namespace N; public static class Repo { public static void Load() {} }";

  it("R10: el parámetro del constructor principal tapa al tipo en las otras partes", async () => {
    const found = await relations({
      "r.cs": repo,
      "a.cs": "namespace N; partial class A(object Repo) { }",
      "b.cs": "namespace N; partial class A { void F() { Repo.Load(); } }",
    });
    expect(found).not.toContain("b.cs#A.F calls r.cs#Repo.Load");
  });

  it("R1: un alias de un tipo predefinido tapa al tipo de un namespace abierto", async () => {
    const found = await relations({
      "r.cs": "namespace L { public class Id { public static void New() {} } }",
      "a.cs": "using L; using Id = int; class X { void F() { Id.New(); } }",
    });
    expect(found).not.toContain("a.cs#X.F calls r.cs#Id.New");
  });

  it("R9: Repo y Repo<T> son dos tipos: Result.Ok(1) es el del no genérico", async () => {
    const found = await relations({
      "a.cs": `class Result { public static void Ok(int a) {} }
class Result<T> : Result { public static void Ok(T a) {} }
class U { void F() { Result.Ok(1); } }`,
    });
    expect(found).toContain("a.cs#U.F calls a.cs#Result.Ok");
  });

  it("R10: la base de Repo<T> no es base de Repo", async () => {
    const found = await relations({
      "a.cs": `class B { public void Save() {} } class Repo {} class Repo<T> : B {}
class U { void F(Repo r) { r.Save(); } }`,
    });
    expect(found.filter((line) => line.startsWith("a.cs#U.F calls"))).toEqual([]);
  });
});

describe("tipos nombrados que no unen archivos (R3)", () => {
  it.each([
    ["nameof(T)", "class X { void F() { var s = nameof(Repo); } }"],
    ["is T", "class X { bool F(object o) => o is Repo; }"],
    ["case T:", "class X { void F(object o) { switch (o) { case Repo: break; } } }"],
    ["is A or B", "class X { bool F(object o) => o is Repo or string; }"],
    ["void IRepo.L()", "partial class X { void Repo.L() {} }"],
    [
      "tupla dentro de un genérico",
      "class X { void F() { System.Collections.Generic.List<(Repo a, int b)> l; } }",
    ],
  ])("R3: %s", async (_, code) => {
    const found = await relations({
      "r.cs": "namespace N; public interface Repo { void L(); }",
      "a.cs": `using N; ${code}`,
    });
    expect(found).toContain("a.cs imports r.cs");
  });
});

describe("tiempo (R19)", () => {
  it("genéricos anidados 8.000 veces en una llamada no crecen al cuadrado", async () => {
    const source = `class A { void F() { X<${"L<".repeat(8000)}int${">".repeat(8000)}>(); } }`;
    const start = performance.now();
    await link({ "a.cs": source });
    expect(performance.now() - start).toBeLessThan(process.env.CI ? 30_000 : 10_000);
  }, 90_000);
});

// Los mismos montajes sin lo que los rompe: si estos fallan, lo de arriba no prueba nada.
describe("controles de los casos anteriores", () => {
  it("R16: la constante de la clase sin nada que la tape es segura", async () => {
    const source = `${APP}P.M(app);
public class P { const string Path = "/real";
  public static void M(WebApplication w) { w.MapGet(Path, () => 1); } }`;
    const found = await endpoints(source);
    expect(found.map(({ path, confidence }) => [path, confidence])).toEqual([["/real", "exact"]]);
  });

  it("R14: [action] de un método sin Async, en una clase de primer nivel", async () => {
    const source = `[ApiController][Route("api/[controller]/[action]")]
public class XController : ControllerBase { [HttpGet] public void List() {} }`;
    expect(await routes(source)).toEqual(["GET /api/X/List"]);
  });

  it("R3: typeof(T) sí une los archivos", async () => {
    const found = await relations({
      "r.cs": "namespace N; public interface Repo { void L(); }",
      "a.cs": "using N; class X { object F() => typeof(Repo); }",
    });
    expect(found).toContain("a.cs imports r.cs");
  });
});
