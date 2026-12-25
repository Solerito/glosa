// Proyectos hostiles en C# (R19 y R20 de la 3.4): topes, círculos, coste y que el orden no importe.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type FileExtraction, languageAdapters, linkProject } from "../src";
import { extract } from "./adapter-helpers";
import { analyze, parser } from "./analyze-helpers";
import { readFolder } from "./fixture-files";
import { link, prepare, relationLine, relations } from "./linking-helpers";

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

describe("lineal (R19)", () => {
  it("miles de modificadores y miles de parámetros del constructor no se multiplican", async () => {
    const source = `${"public ".repeat(10_000)}partial class C(${"A a, ".repeat(14_000)}A z) {}`;
    const start = performance.now();
    await extract(source, "a.cs");
    expect(performance.now() - start).toBeLessThan(limit(3_000));
  }, 120_000);
});

describe("genéricos muy anidados (R19)", () => {
  // La gramática ya tarda segundos: se descuenta, o el tope no vería volver a recorrer el subárbol
  // en cada nivel.
  it("8.000 niveles en una llamada cuestan poco más que leerlos", async () => {
    const source = `class A { void F() { X<${"L<".repeat(8000)}int${">".repeat(8000)}>(); } }`;
    const request = { grammar: "csharp", source, now: () => 0, timeLimitMs: 1 } as const;
    let start = performance.now();
    await parser.parse({ ...request, signal: { aborted: false } }, () => null);
    const parsing = performance.now() - start;
    start = performance.now();
    await link({ "a.cs": source });
    expect(performance.now() - start - parsing).toBeLessThan(limit(2000));
  }, 90_000);
});

describe("rutas de clase repetidas en miles de partial (R19)", () => {
  it("no se multiplican por las acciones", async () => {
    const part = '[Route("c")] public partial class A : ControllerBase {}\n';
    const actions = Array.from(
      { length: 3_000 },
      (_, at) => `[HttpGet("x")] public void F${at}() {}`,
    );
    const source = `using Microsoft.AspNetCore.Mvc;\n${part.repeat(3_000)}
public partial class A { ${actions.join("\n")} }`;
    const input = await prepare({ "a.cs": source });
    const start = performance.now();
    const { endpoints, diagnostics } = linkProject(input);
    expect(performance.now() - start).toBeLessThan(limit(3_000));
    expect(endpoints).toHaveLength(3_000);
    // Son la misma repetida: no falta ninguna.
    expect(diagnostics).toEqual([]);
  }, 120_000);

  it("ni por los verbos y rutas repetidos de cada acción", async () => {
    const classes = Array.from({ length: 64 }, (_, at) => `[Route("c${at}")]`).join("");
    const many = `${'[Route("r")]'.repeat(50)}${"[HttpGet]".repeat(50)}`;
    const actions = Array.from({ length: 100 }, (_, at) => `${many} public void F${at}() {}`);
    const source = `using Microsoft.AspNetCore.Mvc;\n${classes} public class A : ControllerBase {
${actions.join("\n")} }`;
    const input = await prepare({ "a.cs": source });
    const start = performance.now();
    const { endpoints } = linkProject(input);
    expect(performance.now() - start).toBeLessThan(limit(3_000));
    expect(endpoints).toHaveLength(6_400);
  }, 120_000);

  it("con 64 distintas salen todas, y con una más se avisa", async () => {
    const source = (count: number) =>
      `using Microsoft.AspNetCore.Mvc;\n${Array.from({ length: count }, (_, at) => `[Route("r${at}")] public partial class A : ControllerBase {}`).join("\n")}
public partial class A { [HttpGet] public void F() {} }`;
    const atLimit = await link({ "a.cs": source(64) });
    expect(atLimit.endpoints).toHaveLength(64);
    expect(atLimit.diagnostics).toEqual([]);
    const over = await link({ "a.cs": source(65) });
    expect(over.endpoints).toHaveLength(64);
    expect(over.diagnostics.map(({ params }) => params.limit)).toEqual(["endpoints"]);
  });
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

/** Una base que es un tipo anidado, heredado por quien lo nombra (L5). */
const INHERITED_NESTED = {
  child:
    "class Child : Holder.Inner { void F() { Go(); } }\nclass Other { class Deep : Wrap.Inner { } }",
  holder: "class Holder : Base { }\nclass Wrap : Holder { }",
  base: "class Base { public class Inner { public void Go() {} } }",
};

const PROJECTS: Record<string, Record<string, string>> = {
  "herencia de un anidado": {
    "a.cs": INHERITED_NESTED.child,
    "b.cs": INHERITED_NESTED.holder,
    "c.cs": INHERITED_NESTED.base,
  },
};

describe("la herencia no depende del orden de los archivos", () => {
  const NAMES = ["a.cs", "b.cs", "c.cs"];
  it.each([
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ])("con los nombres en el orden %i %i %i", async (child, holder, base) => {
    const files = {
      [NAMES[child] as string]: INHERITED_NESTED.child,
      [NAMES[holder] as string]: INHERITED_NESTED.holder,
      [NAMES[base] as string]: INHERITED_NESTED.base,
    };
    const found = (await relations(files)).map((line) => line.replace(/[abc]\.cs#/g, ""));
    expect(found.sort()).toEqual([
      "Child extends Base.Inner",
      "Child.F calls Base.Inner.Go",
      "Holder extends Base",
      "Other.Deep extends Base.Inner",
      "Wrap extends Holder",
    ]);
  });

  it("2.000 bases que dependen cada una de la siguiente, del revés", async () => {
    // `Deep` se hereda: para encontrarlo en una clase hay que saber antes de quién hereda ella.
    const source = Array.from({ length: 2_000 }, (_, at) => `class C${at} : C${at + 1}.Deep {}`);
    const root = "class C2000 : Root {} class Root { public class Deep : Root {} }";
    const start = performance.now();
    const found = await relations({ "a.cs": `${source.join("\n")}\n${root}` });
    expect(performance.now() - start).toBeLessThan(limit(10_000));
    expect(found.filter((line) => line.endsWith("extends a.cs#Root.Deep"))).toHaveLength(2_000);
  }, 120_000);
});

describe("imports por paquetes (L6)", () => {
  it("2.000 paquetes y 200.000 using no se multiplican", async () => {
    const packages = Array.from(
      { length: 2_000 },
      (_, at) => `<PackageReference Include="Some.Vendor.Package${at}" />`,
    ).join("");
    const usings = Array.from({ length: 10_000 }, (_, at) => `using Some.Vendor.Missing${at};`);
    const files = await many("aN7.cs", usings.join("\n"), 20);
    const configs = new Map([
      ["A.csproj", `<Project><ItemGroup>${packages}</ItemGroup></Project>`],
    ]);
    const { took } = timed(files, configs);
    expect(took).toBeLessThan(limit(2_500));
  }, 120_000);
});

describe("el orden de los archivos no cambia nada", () => {
  it.each(["cs-workspace", "cs-api", "herencia de un anidado"])("%s", async (project) => {
    const input = await prepare(
      project in PROJECTS
        ? (PROJECTS[project] as Record<string, string>)
        : readFolder(`projects/${project}`),
    );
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
