// Segunda pasada al lote 3 de la 3.9: la tubería del arranque y los prefijos compuestos.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { link } from "./linking-helpers";

const APP = "var builder = WebApplication.CreateBuilder(args);\nvar app = builder.Build();\n";
const ENDPOINTS = 'app.UseEndpoints(e => e.MapGet("/x", () => 1));';
const method = `public void Configure(IApplicationBuilder app) { ${ENDPOINTS} }`;

const lines = async (files: Record<string, string>) =>
  (await link(files)).endpoints
    .map(({ method, path, confidence }) => `${method} ${path} ${confidence}`)
    .sort();

describe("122: el `Configure` de otra clase, entregado a una rama, no es la aplicación", () => {
  const module = `public class Other { ${method} }`;

  it.each([
    [
      "guardado antes en una variable",
      'var o = new Other();\nAction<IApplicationBuilder> x = o.Configure;\napp.Map("/a", x);',
    ],
    ["entre paréntesis", 'var o = new Other();\napp.Map("/a", (o.Configure));'],
    [
      "envuelto en su delegado",
      'var o = new Other();\napp.Map("/a", new Action<IApplicationBuilder>(o.Configure));',
    ],
    [
      "desde una lambda que copia su parámetro",
      'var o = new Other();\napp.Map("/a", b => { var c = b; o.Configure(c); });',
    ],
    [
      "desde una lambda que pasa `b.New()`",
      'var o = new Other();\napp.Map("/a", b => o.Configure(b.New()));',
    ],
    [
      "desde una lambda anidada dentro de la rama",
      'var o = new Other();\napp.Map("/a", b => b.UseWhen(c => true, inner => o.Configure(inner)));',
    ],
    [
      "a una extensión propia que hace el `Map`",
      `var o = new Other();\napp.MapArea("/a", o.Configure);
public static class Areas {
  public static void MapArea(this IApplicationBuilder a, string p, Action<IApplicationBuilder> c) => a.Map(p, c);
}`,
    ],
  ])("%s", async (_, source) => {
    expect(await lines({ "a.cs": APP + source, "b.cs": module })).not.toContain("GET /x exact");
  });

  it("por una interfaz", async () => {
    const files = {
      "a.cs": `${APP}IModule m = new Admin();\napp.Map("/a", m.Configure);`,
      "b.cs": `public interface IModule { void Configure(IApplicationBuilder app); }
public class Admin : IModule { ${method} }`,
    };
    expect(await lines(files)).not.toContain("GET /x exact");
  });
});

describe("122: un arranque corriente sigue saliendo seguro", () => {
  it.each([
    ["heredado", `public class Startup : Base {}\npublic class Base { ${method} }`],
    ["de `IStartup`", `public class Startup : IStartup { ${method} }`],
    [
      "que llama a su sobrecarga",
      `public class Startup {
  public void Configure(IApplicationBuilder app, IWebHostEnvironment env) { Configure(app); }
  private void Configure(IApplicationBuilder app) { ${ENDPOINTS} }
}`,
    ],
    [
      "llamado desde `Program`",
      `${APP}var startup = new Startup();\nstartup.Configure(app, app.Environment);
public class Startup { public void Configure(IApplicationBuilder app, IWebHostEnvironment env) { ${ENDPOINTS} } }`,
    ],
  ])("%s", async (_, source) => {
    expect(await lines({ "a.cs": source })).toEqual(["GET /x exact"]);
  });

  it("con un `Map` que no es el de la tubería", async () => {
    const files = {
      "a.cs": `public class Startup { ${method} }`,
      "b.cs": "class S { void F() { _mapper.Map<Dto>(x => x.Configure(y)); } }",
    };
    expect(await lines(files)).toEqual(["GET /x exact"]);
  });
});

describe("83: extensiones que se llaman unas a otras", () => {
  const graph = fc
    .array(fc.record({ prefix: fc.boolean(), next: fc.array(fc.nat(100), { maxLength: 3 }) }), {
      minLength: 1,
      maxLength: 12,
    })
    // Solo se llama a las de detrás: sin círculos.
    .map((nodes) =>
      nodes.map(({ prefix, next }, at) => ({
        prefix,
        next:
          at + 1 < nodes.length ? next.map((one) => at + 1 + (one % (nodes.length - at - 1))) : [],
      })),
    );

  it("sin círculos, el prefijo entero; con más de 8 llamadas anidadas, probable", async () => {
    await fc.assert(
      fc.asyncProperty(graph, fc.boolean(), async (nodes, isReversed) => {
        const path = (at: number): string =>
          (nodes[at]?.prefix ? `/s${at}` : "") + (nodes[at]?.next ?? []).map(path).join("");
        const depth = (at: number): number =>
          Math.max(0, ...(nodes[at]?.next ?? []).map((one) => depth(one) + 1));
        const entries = nodes.map(({ prefix, next }, at) => [
          `p${at}.cs`,
          `public static class A${at} { public static RouteGroupBuilder V${at}(this RouteGroupBuilder g) => g${
            prefix ? `.MapGroup("/s${at}")` : ""
          }${next.map((one) => `.V${one}()`).join("")}; }`,
        ]);
        const calls = nodes.map(
          (_, at) => `app.MapGroup("/r${at}").V${at}().MapGet("/z", () => 1);`,
        );
        entries.push(["m.cs", APP + calls.join("\n")]);
        if (isReversed) entries.reverse();
        const expected = nodes.map(
          (_, at) => `GET /r${at}${path(at)}/z ${depth(at) <= 8 ? "exact" : "inferred"}`,
        );
        expect(await lines(Object.fromEntries(entries))).toEqual(expected.sort());
      }),
      { numRuns: 60 },
    );
  });

  it("en círculo, el resultado no depende de qué llamada va antes", async () => {
    const api = `public static class Api {
  public static RouteGroupBuilder V1(this RouteGroupBuilder g) => g.MapGroup("/a").V2();
  public static RouteGroupBuilder V2(this RouteGroupBuilder g) => g.MapGroup("/b").V1();
}`;
    const one = 'app.MapGroup("/r").V1().MapGet("/z", () => 1);\n';
    const two = 'app.MapGroup("/s").V2().MapGet("/w", () => 1);\n';
    const first = await lines({ "a.cs": APP + one + two, "b.cs": api });
    expect(await lines({ "a.cs": APP + two + one, "b.cs": api })).toEqual(first);
  });
});
