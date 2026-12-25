// Proyectos hostiles en C# (R19 y R20 de la 3.4): topes, círculos, coste y que el orden no importe.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type FileExtraction, languageAdapters, linkProject } from "../src";
import { extract } from "./adapter-helpers";
import { analyze } from "./analyze-helpers";
import { readFolder } from "./fixture-files";
import { link, prepare, relationLine } from "./linking-helpers";

const limit = (ms: number) => (process.env.CI ? ms * 3 : ms);
const MB = 1024 * 1024;

/** Muchos archivos iguales salvo por un número, sin analizar cada uno. `N7` es el número. */
async function many(path: string, source: string, count: number): Promise<FileExtraction[]> {
  const template = JSON.stringify(await extract(source, path));
  return Array.from(
    { length: count },
    (_, at) => JSON.parse(template.replaceAll("N7", `N${at}`)) as FileExtraction,
  );
}

function timed(extractions: FileExtraction[], configs = new Map<string, string>()) {
  const files = [...extractions.map(({ module }) => module.path), ...configs.keys()];
  const start = performance.now();
  const result = linkProject({ extractions, adapters: languageAdapters, files, configs });
  return { ...result, took: performance.now() - start };
}

describe("el coste no es cuadrático", () => {
  it("10.000 partial del mismo tipo que se llaman", async () => {
    const source = "partial class P : B { public void MN7() { MN7(); this.F(); P.F(); } }";
    const parts = await many("aN7.cs", source, 10_000);
    const base = await extract("class B { public void F() {} }", "b.cs");
    const { relations: found, took } = timed([...parts, base]);
    expect(took).toBeLessThan(limit(10_000));
    expect(found.filter(({ kind }) => kind === "calls")).toHaveLength(20_000);
  }, 120_000);

  it("un archivo con 10.000 using y otro con 10.000 global using, para 2.000 archivos", async () => {
    const usings = (word: string) =>
      Array.from({ length: 5_000 }, (_, at) => `${word} Lib.S${at};`).join("\n");
    const global = await extract(
      `${usings("global using")}\n${usings("global using static")}`,
      "g.cs",
    );
    const own = await extract(usings("using"), "o.cs");
    const files = await many("aN7.cs", "class CN7 { Thing t; void M() { Go(); t.Go(); } }", 2_000);
    const lib = await extract(
      "namespace Lib.S1; public class Thing { public void Go() {} }",
      "l.cs",
    );
    const { relations: found, diagnostics, took } = timed([global, own, lib, ...files]);
    expect(took).toBeLessThan(limit(10_000));
    expect(diagnostics).toEqual([]);
    expect(found.filter(({ kind }) => kind === "calls")).toHaveLength(2_000);
  }, 120_000);

  it("10.000 tipos en un namespace y 10.000 archivos que lo abren", async () => {
    const types = await many("tN7.cs", "namespace Big; public class TN7 {}", 10_000);
    const users = await many(
      "uN7.cs",
      "using Big; class UN7 { TN7 x; void M() => TN7.Go(); }",
      10_000,
    );
    const { relations: found, diagnostics, took } = timed([...types, ...users]);
    expect(took).toBeLessThan(limit(10_000));
    expect(diagnostics).toEqual([]);
    expect(found).toHaveLength(10_000);
  }, 120_000);

  it("herencia en círculo de 3.000 clases termina", async () => {
    const classes = await many("cN7.cs", "class CN7 : CN7x { void M() => Lost(); }", 3_000);
    for (const [at, file] of classes.entries()) {
      for (const reference of file.references) {
        if (reference.kind === "extends") reference.name = `C${(at + 1) % 3_000}`;
      }
    }
    const { took } = timed(classes);
    expect(took).toBeLessThan(limit(10_000));
  }, 120_000);

  it("alias, using static y constantes en círculo terminan", async () => {
    const files = {
      "a.cs": "global using A = B;\nglobal using B = A;\nusing static C.D;",
      "b.cs": `using Microsoft.AspNetCore.Mvc;
static class K { public const string X = Y; public const string Y = X + X; }
[Route(K.X)] public class Z : ControllerBase { [HttpGet] public void F() { A.Go(); } }`,
    };
    const { endpoints } = await link(files);
    expect(endpoints.map(({ confidence }) => confidence)).toEqual(["inferred"]);
  });
});

describe("Minimal APIs hostiles", () => {
  const app = "var app = WebApplication.Create();\n";

  it("MapGroup encadenado miles de veces en una expresión y en variables", async () => {
    const chain = `${app}app${'.MapGroup("/a")'.repeat(5_000)}.MapGet("/x", () => 1);`;
    const variables = Array.from(
      { length: 5_000 },
      (_, at) => `var g${at + 1} = g${at}.MapGroup("/a");`,
    ).join("\n");
    const start = performance.now();
    for (const source of [
      chain,
      `${app}var g0 = app;\n${variables}\ng5000.MapGet("/x", () => 1);`,
    ]) {
      const { endpoints } = await link({ "a.cs": source });
      expect(endpoints).toHaveLength(1);
      expect(endpoints[0]?.path.length).toBeLessThanOrEqual(1_000);
      expect(endpoints[0]?.confidence).toBe("inferred");
    }
    expect(performance.now() - start).toBeLessThan(limit(10_000));
  }, 120_000);

  it("10.000 rutas caben y una más avisa", async () => {
    const routes = (count: number) => `${app}${'app.MapGet("/x", () => 1);\n'.repeat(count)}`;
    const atLimit = await extract(routes(10_000), "a.cs");
    expect(atLimit.scoped?.routes.routes).toHaveLength(10_000);
    expect(atLimit.diagnostics).toEqual([]);
    const over = await extract(routes(10_001), "a.cs");
    expect(over.scoped?.routes.routes).toHaveLength(10_000);
    expect(over.diagnostics.map(({ params }) => params.limit)).toEqual(["endpoints"]);
  }, 60_000);
});

describe("por archivo", () => {
  it("10.000 imports y referencias caben, y una más avisa", async () => {
    const usings = (count: number) =>
      Array.from({ length: count }, (_, at) => `using N${at};`).join("\n");
    const atLimit = await extract(usings(10_000), "a.cs");
    expect(atLimit.imports).toHaveLength(10_000);
    expect(atLimit.diagnostics).toEqual([]);
    const over = await extract(usings(10_001), "a.cs");
    expect(over.imports).toHaveLength(10_000);
    expect(over.diagnostics.map(({ params }) => params.limit)).toEqual(["references"]);
  }, 60_000);

  const around = (head: string, line: (at: number) => string, tail: string) => {
    let body = "";
    for (let at = 0; ; at += 1) {
      const next = line(at);
      if (head.length + body.length + next.length + tail.length > MB) return head + body + tail;
      body += next;
    }
  };

  it.each([
    ["using", around("", (at) => `using N${at};\n`, "")],
    ["llamadas", around("class C { void M() { ", (at) => `a${at}.b.c();`, "} }")],
    ["cadena de miembros", around("class C { void M() { a", () => ".b", "(); } }")],
    ["lambdas anidadas", around("class C { void M() { F(", () => "x => F(", "); } }")],
    ["bloques anidados", `class C { void M() { ${"{ var a = 1; a.F();".repeat(20_000)} } }`],
    ["bases", around("class C : ", (at) => `I${at}, `, "IZ {}")],
    [
      "locales",
      around("class C { void M() { ", (at) => `var v${at} = new C(); v${at}.M();`, "} }"),
    ],
  ])(
    "1 MB de %s: 10 s",
    async (_, source) => {
      const start = performance.now();
      await extract(source, "a.cs");
      expect(performance.now() - start).toBeLessThan(limit(10_000));
    },
    120_000,
  );
});

describe(".csproj (R20)", () => {
  it.each([
    [
      "entidades",
      '<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><PackageReference Include="&a;"/>',
    ],
    ["propiedades", '<PackageReference Include="$(Name)"/>'],
    ["sin cerrar", '<PackageReference Include="Pkg'],
    ["comentario sin cerrar", '<!-- <PackageReference Include="Pkg"/>'],
  ])("%s: ningún paquete", async (_, project) => {
    const found = await link({ "A.csproj": project, "a.cs": "using Pkg.Sub;" });
    expect(found.relations.map(relationLine)).toEqual(["a.cs imports <Pkg.Sub null>"]);
  });

  it.each([
    ["miles de etiquetas sin cerrar", "<PackageReference ".repeat(100_000)],
    ["miles de comillas", `<PackageReference ${'Include="'.repeat(100_000)}>`],
    ["espacios", `<PackageReference Include${" ".repeat(900_000)}>`],
    ["muchos Include", `<PackageReference ${"xInclude ".repeat(100_000)}>`],
  ])("%s no cuelga", async (_, project) => {
    const start = performance.now();
    await link({ "A.csproj": project, "a.cs": "using Pkg.Sub;" });
    expect(performance.now() - start).toBeLessThan(limit(2_000));
  });
});

describe("secretos", () => {
  it("una clave en una constante de ruta o en una ruta no llega al modelo", async () => {
    const key = ["sk", "live", "4eC39HqLyjWZpQ7dVfTtKm9a"].join("_");
    const source = `using Microsoft.AspNetCore.Mvc;
var app = WebApplication.Create();
app.MapGet("/hook/${key}", () => 1);
app.MapGet(K.Route, () => 1);
static class K { public const string Route = "/a/" + "${key}"; }
[Route("${key}/x")] public class A : ControllerBase { [HttpGet("${key}")] public void F() {} }`;
    const { model } = await analyze({ "a.cs": source });
    expect(model.endpoints).toHaveLength(3);
    expect(JSON.stringify(model)).not.toContain(key);
    expect(JSON.stringify(model)).not.toContain(key.slice(8));
  });
});

describe("el orden de los archivos no cambia nada", () => {
  it.each(["cs-workspace", "cs-api"])("%s", async (project) => {
    const input = await prepare(readFolder(`projects/${project}`));
    const expected = JSON.stringify(linkProject(input));
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray([...input.extractions], {
          minLength: input.extractions.length,
          maxLength: input.extractions.length,
        }),
        async (extractions) => {
          expect(JSON.stringify(linkProject({ ...input, extractions }))).toBe(expected);
        },
      ),
      { numRuns: 30 },
    );
  });
});
