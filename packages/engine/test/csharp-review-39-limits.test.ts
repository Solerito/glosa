// Intentos de romper el lote 3 de la 3.9 en C#, cada uno con el número de su fila.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { extract } from "./adapter-helpers";
import { link, relationLine, relations } from "./linking-helpers";

const APP = "var builder = WebApplication.CreateBuilder(args);\nvar app = builder.Build();\n";
const MVC = "using Microsoft.AspNetCore.Mvc;\n";

const lines = async (files: Record<string, string>) =>
  (await link(files)).endpoints.map(
    ({ method, path, confidence }) => `${method} ${path} ${confidence}`,
  );

describe("122: lo que cuelga de una rama de `app.Map` no sale sin su prefijo", () => {
  const ENDPOINTS = 'b.UseEndpoints(e => e.MapGet("/x", () => 1));';

  it.each([
    [
      "con un método como rama",
      `${APP}app.Map("/admin", ConfigureAdmin);\nstatic void ConfigureAdmin(IApplicationBuilder b) { ${ENDPOINTS} }`,
    ],
    [
      "con un método llamado desde la lambda",
      `${APP}app.Map("/admin", admin => { Api.Admin(admin); });
public static class Api { public static void Admin(IApplicationBuilder b) { ${ENDPOINTS} } }`,
    ],
    [
      "con una extensión llamada desde la lambda",
      `${APP}app.Map("/admin", admin => admin.UseAdmin());
public static class Api { public static void UseAdmin(this IApplicationBuilder b) { ${ENDPOINTS} } }`,
    ],
  ])("%s", async (_, source) => {
    expect(await lines({ "a.cs": source })).not.toContain("GET /x exact");
  });
});

describe("122: un `Configure` que no monta la tubería no inventa rutas", () => {
  it.each([
    [
      "el de un objeto del proyecto",
      'public class P { void F(Cache cache) { cache.Configure(c => c.MapDelete("key", 1)); } }',
    ],
    ["el de las opciones", `${APP}builder.Services.Configure(o => o.MapPost("name", "col"));`],
  ])("%s", async (_, source) => {
    expect(await lines({ "a.cs": source })).toEqual([]);
  });
});

describe("60: un `using static` o un alias de un tipo de fuera", () => {
  const imports = async (files: Record<string, string>) =>
    (await link(files)).relations.filter(({ kind }) => kind === "imports").map(relationLine);

  it.each([
    [
      "`using static`",
      "using static Microsoft.AspNetCore.Http.Results;",
      "namespace Microsoft.AspNetCore.Http; public static class Mine {}",
      "Microsoft.AspNetCore.Http.Results",
    ],
    [
      "un alias",
      "using R = Ardalis.Result;",
      "namespace Ardalis; public class Mine {}",
      "Ardalis.Result",
    ],
  ])("%s, aunque el proyecto declare su espacio de nombres", async (_, using, own, name) => {
    expect(await imports({ "a.cs": `${using}\nclass A {}`, "b.cs": own })).toEqual([
      `a.cs imports <${name} null>`,
    ]);
  });
});

describe("134: quitar un comentario no cambia el texto escrito", () => {
  it("un valor por defecto conserva los espacios de sus textos", async () => {
    const source = 'class A { void F(string x = "a    b" + /* c */ "d") {} }';
    const { symbols } = await extract(source, "a.cs");
    const values = symbols.flatMap(
      ({ callable }) => callable?.parameters.map(({ defaultValue }) => defaultValue) ?? [],
    );
    expect(values).toEqual(['"a    b" + "d"']);
  });
});

describe("39: cualquier cadena de grupos da su ruta entera", () => {
  const call = fc.constantFrom(
    "",
    ".AddEndpointFilter<F>()",
    ".ProducesProblem(404)",
    ".WithTags()",
    ".RequireAuthorization()",
    ".WithOrder(1)",
  );
  const group = fc.record({
    segment: fc.stringMatching(/^[a-z]{1,6}$/),
    calls: fc.array(call, { maxLength: 3 }),
    isVariable: fc.boolean(),
  });

  it("con cualquier mezcla de variables, encadenado y llamadas", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(group, { minLength: 1, maxLength: 5 }), async (groups) => {
        let source = APP;
        let target = "app";
        for (const [at, { segment, calls, isVariable }] of groups.entries()) {
          target = `${target}.MapGroup("/${segment}")${calls.join("")}`;
          if (isVariable) {
            source += `var g${at} = ${target};\n`;
            target = `g${at}`;
          }
        }
        source += `${target}.MapGet("/z", () => 1);`;
        const path = groups.map(({ segment }) => `/${segment}`).join("");
        expect(await lines({ "a.cs": source })).toEqual([`GET ${path}/z exact`]);
      }),
      { numRuns: 60 },
    );
  });
});

describe("24: cada archivo se queda con su tipo `file`", () => {
  it("con cualquier número de tipos `file` que se llaman igual", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 2, max: 14 }), async (count) => {
        const files = Object.fromEntries(
          Array.from({ length: count }, (_, at) => [
            `p${at}.cs`,
            `class U${at} { void F() { Helper.Run(); } }\nfile static class Helper { public static void Run() {} }`,
          ]),
        );
        const expected = Array.from(
          { length: count },
          (_, at) => `p${at}.cs#U${at}.F calls p${at}.cs#Helper.Run`,
        );
        expect((await relations(files)).sort()).toEqual(expected.sort());
      }),
      { numRuns: 15 },
    );
  });
});

describe("40: constantes compuestas en `[ActionName]`", () => {
  const controller = (value: string) => `${MVC}[ApiController, Route("x/[action]")]
public class X : ControllerBase {
  const string P = "p";
  const string Q = P + "q";
  [HttpGet, ActionName(${value})] public void One() {}
}
static class C { public const string A = B; public const string B = A; }`;

  it.each([
    ["una que usa otra", "Q", "GET /x/pq exact"],
    ["una interpolada", '$"i{P}"', "GET /x/ip exact"],
    ["dos textos sumados", '"a" + "b"', "GET /x/ab exact"],
    ["dos que se nombran en círculo", "C.A", "GET /x/{A} inferred"],
  ])("%s", async (_, value, expected) => {
    expect(await lines({ "a.cs": controller(value) })).toEqual([expected]);
  });
});

describe("83: tres extensiones que devuelven grupos suyos", () => {
  it("cada una suma el prefijo de las anteriores", async () => {
    const api = `public static class Api {
  public static RouteGroupBuilder A(this RouteGroupBuilder g) { g.MapGet("/a", () => 1); return g.MapGroup("/x"); }
  public static RouteGroupBuilder B(this RouteGroupBuilder g) { g.MapGet("/b", () => 1); return g.MapGroup("/y"); }
  public static void C(this RouteGroupBuilder g) { g.MapGet("/c", () => 1); }
}`;
    const found = await lines({ "a.cs": `${APP}app.MapGroup("/v1").A().B().C();`, "b.cs": api });
    expect(found.sort()).toEqual(["GET /v1/a exact", "GET /v1/x/b exact", "GET /v1/x/y/c exact"]);
  });
});

describe("85: la base de un `record` con argumentos genéricos o cualificada", () => {
  it.each(["B<string>", "N.Q"])("`%s`", async (base) => {
    const source = `static class U { public static string T2() => ""; }
class B<T> {}
namespace N { public record Q(string X); }
record C(string A) : ${base}(U.T2());`;
    expect(await relations({ "a.cs": source })).toContain("a.cs#C calls a.cs#U.T2");
  });
});
