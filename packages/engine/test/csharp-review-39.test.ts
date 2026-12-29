// Los fallos de C# que salieron al repasar lo hecho (3.9), cada uno con su número.
import { describe, expect, it } from "vitest";
import { extract } from "./adapter-helpers";
import { link, relations } from "./linking-helpers";

const found = async (files: Record<string, string>) => {
  const { endpoints, diagnostics } = await link(files);
  const lines = endpoints.map(
    (endpoint) =>
      `${endpoint.method} ${endpoint.path} ${endpoint.confidence} ${endpoint.handlerId?.replace(/^s:/, "").replace(/~0$/, "") ?? "-"}`,
  );
  const limits = diagnostics.flatMap(({ params }) => params.limit ?? []);
  return { lines, limits };
};

const lines = async (source: string) => (await found({ "a.cs": source })).lines;

const HOST = "var builder = WebApplication.CreateBuilder(args);\n";
const APP = `${HOST}var app = builder.Build();\n`;
const GET = 'app.MapGet("/a", () => 1);';

describe("18: la aplicación con su tipo escrito", () => {
  it.each([
    ["`WebApplication app`", `${HOST}WebApplication app = builder.Build();\n${GET}`],
    ["`WebApplication?`", `${HOST}WebApplication? app = builder.Build();\n${GET}`],
    ["`await using`", `${HOST}await using WebApplication app = builder.Build();\n${GET}`],
    [
      "con su nombre entero",
      `${HOST}Microsoft.AspNetCore.Builder.WebApplication app = builder.Build();\n${GET}`,
    ],
    ["una conversión", `${HOST}var app = (WebApplication)builder.Build();\n${GET}`],
    ["`as`", `${HOST}var app = builder.Build() as WebApplication;\n${GET}`],
    [
      "`IEndpointRouteBuilder e = app`",
      `${APP}IEndpointRouteBuilder e = app;\ne.MapGet("/a", () => 1);`,
    ],
    [
      "dentro de `Main`",
      `public class Program { public static void Main(string[] args) { ${HOST}WebApplication app = builder.Build(); ${GET} } }`,
    ],
    [
      "sin saber de dónde sale",
      `public class Program { void F() { WebApplication app = Make(); ${GET} } }`,
    ],
  ])("con %s", async (_, source) => {
    expect(await lines(source)).toEqual(["GET /a exact -"]);
  });
});

describe("39: un grupo con llamadas encadenadas", () => {
  const CALLS = [
    "AddEndpointFilter<F>()",
    "ProducesProblem(404)",
    "ProducesValidationProblem()",
    "Produces<T>(200)",
    'WithRequestTimeout("x")',
    "WithOrder(1)",
    "ExcludeFromDescription()",
    "WithHttpLogging(default)",
    "DisableHttpMetrics()",
    "Finally(x => { })",
  ];

  it.each(CALLS)("con `%s`, en variable y encadenada", async (call) => {
    const inVariable = `${APP}var g = app.MapGroup("/users").${call};\ng.MapGet("/a", () => 1);`;
    expect(await lines(inVariable)).toEqual(["GET /users/a exact -"]);
    const chained = `${APP}app.MapGroup("/users").${call}.MapGet("/a", () => 1);`;
    expect(await lines(chained)).toEqual(["GET /users/a exact -"]);
  });

  it.each([
    ["en variable", `var g = app.MapGroup("/users").RequireMine();\ng.MapGet("/a", () => 1);`],
    ["encadenada", `app.MapGroup("/users").RequireMine<F>(1).MapGet("/a", () => 1);`],
  ])("con una que no se conoce, %s, la ruta queda como probable", async (_, source) => {
    expect(await lines(APP + source)).toEqual(["GET /users/a inferred -"]);
  });

  it.each([
    ["`app.Map`", `app.Map("/x", b => { }).MapGet("/a", () => 1);`],
    ["lo que da `MapGet`", `app.MapGet("/a", () => 1).MapGet("/b", () => 1);`],
  ])("tras %s no sale nada más", async (_, source) => {
    const expected = source.startsWith('app.MapGet("/a"') ? ["GET /a exact -"] : [];
    expect(await lines(APP + source)).toEqual(expected);
  });

  it("tras `NewVersionedApi` salen las rutas de sus grupos", async () => {
    const source = `app.NewVersionedApi().MapGroup("/x").MapGet("/a", () => 1);`;
    expect(await lines(APP + source)).toEqual(["GET /x/a exact -"]);
  });
});

describe("83: dos extensiones encadenadas sobre un grupo", () => {
  const extensions = (type: string) => `public static class Api {
  public static ${type} MapItems(this ${type} g) { g.MapGet("/items", () => 1); return g; }
  public static ${type} MapOthers(this ${type} g) { g.MapGet("/others", () => 2); return g; }
}`;
  const GROUPED = ["GET /v1/items exact -", "GET /v1/others exact -"];
  const sorted = async (files: Record<string, string>) => (await found(files)).lines.sort();

  it.each([
    ["encadenadas", `app.MapGroup("/v1").MapItems().MapOthers();`],
    ["con variable", `var g = app.MapGroup("/v1");\ng.MapItems().MapOthers();`],
    ["guardando lo que devuelve", `var g = app.MapGroup("/v1").MapItems();\ng.MapOthers();`],
  ])("%s, en el mismo archivo", async (_, source) => {
    const file = `${APP}${source}\n${extensions("RouteGroupBuilder")}`;
    expect(await sorted({ "a.cs": file })).toEqual(GROUPED);
  });

  it("en dos archivos", async () => {
    const files = {
      "Program.cs": `${APP}app.MapGroup("/v1").MapItems().MapOthers();`,
      "Api.cs": extensions("RouteGroupBuilder"),
    };
    expect(await sorted(files)).toEqual(GROUPED);
  });

  it("sin grupo", async () => {
    const files = {
      "Program.cs": `${APP}app.MapItems().MapOthers();`,
      "Api.cs": extensions("IEndpointRouteBuilder"),
    };
    expect(await sorted(files)).toEqual(["GET /items exact -", "GET /others exact -"]);
  });

  it("la que devuelve un grupo suyo pasa su prefijo a la siguiente", async () => {
    const files = {
      "Program.cs": `${APP}app.MapGroup("/v1").MapShop().MapOthers();`,
      "Api.cs": `public static class Api {
  public static RouteGroupBuilder MapShop(this IEndpointRouteBuilder app) => app.MapGroup("/shop").WithTags("s");
  public static void MapOthers(this RouteGroupBuilder g) { g.MapGet("/others", () => 2); }
}`,
    };
    expect(await sorted(files)).toEqual(["GET /v1/shop/others exact -"]);
  });

  it.each([
    ["de fuera", "public static class Other { }"],
    [
      "que no se sabe qué devuelve",
      `public static class Other { public static RouteGroupBuilder AddStuff(this RouteGroupBuilder g) { return Pick(); } }`,
    ],
  ])("tras una %s, la ruta queda como probable", async (_, other) => {
    const files = {
      "Program.cs": `${APP}app.MapGroup("/v1").AddStuff().MapOthers();`,
      "Api.cs": extensions("RouteGroupBuilder"),
      "Other.cs": other,
    };
    expect((await found(files)).lines).toContain("GET /v1/others inferred -");
  });

  it("una que se devuelve a sí misma en círculo termina", async () => {
    const source = `${APP}app.MapGroup("/v1").Loop().Loop().Loop().MapGet("/a", () => 1);
public static class Api {
  public static RouteGroupBuilder Loop(this RouteGroupBuilder g) => g.Loop();
}`;
    expect(await lines(source)).toEqual(["GET /v1/a inferred -"]);
  });
});

describe("110: un grupo asignado después o en cadena", () => {
  it.each([
    [
      "asignado después",
      `RouteGroupBuilder g;\ng = app.MapGroup("/g");\ng.MapGet("/a", () => 1);`,
      ["GET /g/a exact -"],
    ],
    [
      "en cadena",
      `RouteGroupBuilder h;\nvar g = h = app.MapGroup("/g");\ng.MapGet("/a", () => 1);\nh.MapGet("/b", () => 1);`,
      ["GET /g/a exact -", "GET /g/b exact -"],
    ],
    [
      "dos variables ya declaradas",
      `RouteGroupBuilder g, h;\ng = h = app.MapGroup("/g");\ng.MapGet("/a", () => 1);\nh.MapGet("/b", () => 1);`,
      ["GET /g/a exact -", "GET /g/b exact -"],
    ],
    [
      "declarada con `default`",
      `RouteGroupBuilder g = null!;\ng = app.MapGroup("/g");\ng.MapGet("/a", () => 1);`,
      ["GET /g/a exact -"],
    ],
  ])("%s", async (_, source, expected) => {
    expect(await lines(APP + source)).toEqual(expected);
  });

  it("la aplicación asignada después", async () => {
    const source = `${HOST}WebApplication app;\napp = builder.Build();\n${GET}`;
    expect(await lines(source)).toEqual(["GET /a exact -"]);
  });

  it("asignada dos veces, la segunda no es segura", async () => {
    const source = `${APP}RouteGroupBuilder g;\ng = app.MapGroup("/g");\ng = app.MapGroup("/h");\ng.MapGet("/a", () => 1);`;
    expect(await lines(source)).toEqual(["GET /h/a inferred -"]);
  });
});

describe("122: las rutas de `UseEndpoints`", () => {
  const startup = (body: string) => `public class Startup {
  public void Configure(IApplicationBuilder app, IWebHostEnvironment env) {
    app.UseRouting();
    ${body}
  }
}`;

  it.each([
    [
      "la plantilla clásica",
      startup('app.UseEndpoints(endpoints => { endpoints.MapGet("/", () => 1); });'),
    ],
    ["en una línea", startup('app.UseEndpoints(e => e.MapGet("/", () => 1));')],
    ["encadenado", startup('app.UseRouting().UseEndpoints(e => e.MapGet("/", () => 1));')],
    [
      "`Configure(app => …)`",
      `${HOST}builder.WebHost.Configure(app => app.UseRouting().UseEndpoints(e => e.MapGet("/", () => 1)));`,
    ],
    [
      "`Configure` con bloque",
      `${HOST}builder.WebHost.Configure(web => { web.UseRouting(); web.UseEndpoints(e => { e.MapGet("/", () => 1); }); });`,
    ],
    ["`var app`", `${APP}app.UseRouting().UseEndpoints(e => e.MapGet("/", () => 1));`],
  ])("con %s", async (_, source) => {
    expect(await lines(source)).toEqual(["GET / exact -"]);
  });

  it("también un grupo y una extensión dentro", async () => {
    const source = `${startup('app.UseEndpoints(e => { e.MapGroup("/api").MapGet("/a", () => 1); e.MapShop(); });')}
public static class Api { public static void MapShop(this IEndpointRouteBuilder app) => app.MapGet("/shop", () => 1); }`;
    expect((await lines(source)).sort()).toEqual(["GET /api/a exact -", "GET /shop exact -"]);
  });

  it("dentro de una rama de `app.Map` no se inventa la ruta sin su prefijo", async () => {
    const source = startup(
      'app.Map("/admin", admin => admin.UseEndpoints(e => e.MapGet("/x", () => 1)));',
    );
    expect(await lines(source)).toEqual([]);
  });
});

describe("122: solo es la aplicación la tubería que se sabe de dónde sale", () => {
  const X = 'UseEndpoints(e => e.MapGet("/x", () => 1));';
  const startup = (body: string) => `public class Startup {
  public void Configure(IApplicationBuilder app) { ${body} }
}`;

  it.each([
    ["una rama de `app.New()`", `${APP}IApplicationBuilder branch = app.New(); branch.${X}`],
    ["una variable de un valor que no se entiende", `${APP}IApplicationBuilder b = Make(); b.${X}`],
    [
      "una a la que luego se le asigna otra",
      `${APP}IApplicationBuilder b = app; b = app.New(); b.${X}`,
    ],
    [
      "el parámetro de un método al que nadie llama",
      `class A { void F(IApplicationBuilder b) { b.${X} } }`,
    ],
    [
      "el de una lambda que no es de `Configure`",
      `${APP}app.UseWhen(c => true, (IApplicationBuilder b) => b.${X});`,
    ],
    [
      "lo que registra una extensión dentro de su `UseEndpoints`",
      `public static class Api {
  public static void A(IApplicationBuilder b) => b.UseEndpoints(e => e.MapShop());
  public static void MapShop(this IEndpointRouteBuilder r) => r.MapGet("/x", () => 1);
}`,
    ],
  ])("%s: probable", async (_, source) => {
    expect(await lines(source)).toEqual(["GET /x inferred -"]);
  });

  it.each([
    [
      "un ayudante al que llama el `Configure` de arranque",
      startup(`ConfigureApi(app); } private void ConfigureApi(IApplicationBuilder b) { b.${X}`),
    ],
    [
      "una extensión llamada sobre la aplicación",
      `${APP}app.UseAdmin();
public static class Api { public static void UseAdmin(this IApplicationBuilder b) => b.${X} }`,
    ],
    [
      "una función local llamada con la aplicación",
      `${APP}Setup(app);\nstatic void Setup(IApplicationBuilder b) => b.${X}`,
    ],
    [
      "un método que devuelve la tubería que recibe",
      `${APP}app.Ready().${X}
public static class Api { public static IApplicationBuilder Ready(this IApplicationBuilder b) { return b.UseRouting(); } }`,
    ],
    [
      "una extensión encadenada desde el `Configure` de arranque",
      `${startup("app.UseRouting().UseAdmin();")}
public static class Api { public static void UseAdmin(this IApplicationBuilder b) => b.${X} }`,
    ],
    [
      "un ayudante que llama a otro",
      startup(
        `A(app); } private void A(IApplicationBuilder a) { B(a); } private void B(IApplicationBuilder b) { b.${X}`,
      ),
    ],
    ["una variable con la aplicación", `${APP}IApplicationBuilder b = app; b.${X}`],
    ["asignarle su `UseX`", startup(`app = app.UseRouting(); app.${X}`)],
    ["un `var` de su `UseX`", startup(`var b = app.UseRouting(); b.${X}`)],
    ["una conversión", startup(`((IApplicationBuilder)app).${X}`)],
    [
      "el `Configure` del host con dos parámetros",
      `${HOST}builder.WebHost.Configure((context, app) => app.${X});`,
    ],
  ])("%s: segura", async (_, source) => {
    expect(await lines(source)).toEqual(["GET /x exact -"]);
  });

  it.each([
    ["un verbo", `class A { void F(IApplicationBuilder app) { app.MapGet("/x", () => 1); } }`],
    ["un grupo", startup('app.MapGroup("/g").MapGet("/x", () => 1);')],
  ])("sobre la tubería misma, %s no declara nada", async (_, source) => {
    expect(await lines(source)).toEqual([]);
  });

  it("una cadena de miles de `UseEndpoints` no cuesta el cuadrado", async () => {
    const source = (count: number) => `${APP}app${".UseEndpoints(a)".repeat(count)};`;
    const measure = async (count: number) => {
      const written = source(count);
      let best = Number.POSITIVE_INFINITY;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const start = performance.now();
        await extract(written, "a.cs");
        best = Math.min(best, performance.now() - start);
      }
      return best;
    };
    const small = await measure(2_000);
    const big = await measure(8_000);
    expect(big).toBeLessThan(Math.max(8 * small, 400));
  }, 60_000);
});

describe("83: el prefijo que devuelve una extensión encadenada", () => {
  const api = `public static class Api {
  public static RouteGroupBuilder Api1(this IEndpointRouteBuilder b) => b.MapGroup("/api").V1();
  public static RouteGroupBuilder V1(this RouteGroupBuilder g) => g.MapGroup("/v1");
}`;

  it.each([
    ["encadenada", 'app.Api1().MapGet("/x", () => 1);'],
    ["en una variable", 'var g = app.Api1(); g.MapGet("/x", () => 1);'],
  ])("%s, no sale nunca incompleto y seguro", async (_, use) => {
    const found = await lines(`${APP}${use}\n${api}`);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^GET \/api\/v1\/x exact -$|^GET \S+ inferred -$/);
  });
});

describe("83: lo devuelto se compone con lo de las extensiones por las que pasa", () => {
  const extension = (name: string, body: string) =>
    `public static RouteGroupBuilder ${name}(this IEndpointRouteBuilder g) => ${body};`;
  const run = async (methods: string[], use = 'app.A().MapGet("/x", () => 1);') =>
    lines(`${APP}${use}\npublic static class Api {\n${methods.join("\n")}\n}`);
  const FIRST = extension("A", 'g.MapGroup("/api").V1()');

  it.each([
    ["con otro prefijo", [FIRST, extension("V1", 'g.MapGroup("/v1")')], "/api/v1/x"],
    ["que devuelve lo que recibe", [FIRST, extension("V1", "g")], "/api/x"],
    [
      "dos niveles y un grupo detrás",
      [
        extension("A", 'g.MapGroup("/api").V1().MapGroup("/z")'),
        extension("V1", 'g.MapGroup("/v1").W()'),
        extension("W", 'g.MapGroup("/w")'),
      ],
      "/api/v1/w/z/x",
    ],
  ])("%s", async (_, methods, path) => {
    expect(await run(methods)).toEqual([`GET ${path} exact -`]);
  });

  it("con el método en otro archivo y lo devuelto en una variable", async () => {
    const api = `public static class Api {
  public static RouteGroupBuilder A(this IEndpointRouteBuilder b) { var g = b.MapGroup("/api").V1(); return g; }
}`;
    const other = `public static class Other { ${extension("V1", 'g.MapGroup("/v1")')} }`;
    const source = `${APP}var v = app.A(); v.MapGet("/x", () => 1);`;
    const { lines: written } = await found({ "a.cs": source, "b.cs": api, "c.cs": other });
    expect(written).toEqual(["GET /api/v1/x exact -"]);
  });

  it.each([
    ["que se llama a sí misma", [extension("A", 'g.MapGroup("/api").A()')]],
    [
      "con dos que se llaman entre sí",
      [extension("A", 'g.MapGroup("/api").B()'), extension("B", 'g.MapGroup("/b").A()')],
    ],
    ["con una que no está en el proyecto", [extension("A", 'g.MapGroup("/api").Unknown()')]],
    [
      "con dos `return` distintos",
      [
        `public static RouteGroupBuilder A(this IEndpointRouteBuilder g) { if (x) return g.V1(); return g.V2(); }`,
        extension("V1", 'g.MapGroup("/v1")'),
        extension("V2", 'g.MapGroup("/v2")'),
      ],
    ],
    [
      "más honda que el tope",
      [
        FIRST,
        ...Array.from({ length: 20 }, (_, at) =>
          extension(`V${at + 1}`, at === 19 ? "g" : `g.MapGroup("/n").V${at + 2}()`),
        ),
      ],
    ],
  ])("una cadena %s queda probable", async (_, methods) => {
    const written = await run(methods);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatch(/^GET \S+ inferred -$/);
  });

  it("dos llamadas por nivel no doblan el coste en cada uno", async () => {
    const methods = Array.from({ length: 200 }, (_, at) =>
      extension(`V${at}`, at === 199 ? "g" : `g.V${at + 1}().V${at + 1}()`),
    );
    const written = await run(methods, 'app.V0().MapGet("/x", () => 1);');
    expect(written).toEqual(["GET /x inferred -"]);
  }, 20_000);
});

describe("122: un `Configure` pasado como rama no sale sin su prefijo y seguro", () => {
  const X = 'UseEndpoints(e => e.MapGet("/x", () => 1));';
  const startup = `public class Startup { public void Configure(IApplicationBuilder b) { b.${X} } }`;

  it.each([
    [
      "el método de instancia de un objeto",
      `${APP}var other = new Startup();\napp.Map("/admin", other.Configure);\n${startup}`,
    ],
    [
      "el de un objeto recién creado",
      `${APP}app.Map("/admin", new Startup().Configure);\n${startup}`,
    ],
    [
      "nombrado desde su propia clase",
      `public class Startup {
  public void Configure(IApplicationBuilder app) { app.Map("/admin", Configure2); }
  public void Configure2(IApplicationBuilder b) { b.${X} }
}`,
    ],
    [
      "el `Configure` de su propia clase",
      `public class Startup {
  public void Configure(IApplicationBuilder b) { b.${X} }
  public void Other(IApplicationBuilder app) { app.Map("/admin", this.Configure); }
}`,
    ],
    [
      "en `MapWhen`",
      `${APP}var other = new Startup();\napp.MapWhen(c => true, other.Configure);\n${startup}`,
    ],
    [
      "llamado desde la lambda de la rama",
      `${APP}var other = new Startup();\napp.Map("/admin", a => other.Configure(a));\n${startup}`,
    ],
    [
      "llamado por un método que se pasa a la rama",
      `${APP}app.Map("/admin", Wrapper);\nstatic void Wrapper(IApplicationBuilder b) => new Startup().Configure(b);\n${startup}`,
    ],
  ])("%s", async (_, source) => {
    expect(await lines(source)).toEqual(["GET /x inferred -"]);
  });

  it("llamado con la aplicación, sigue seguro", async () => {
    expect(await lines(`${APP}new Startup().Configure(app);\n${startup}`)).toEqual([
      "GET /x exact -",
    ]);
  });

  it("uno que además recibe un sitio de rutas no es el del host: sus rutas, probables", async () => {
    const source = `public class Module {
  public void Configure(IApplicationBuilder app, IEndpointRouteBuilder routes) { routes.MapGet("/x", () => 1); }
}`;
    expect(await lines(source)).toEqual(["GET /x inferred -"]);
  });

  it("en otro archivo que el de la rama", async () => {
    const source = `${APP}var other = new Startup();\napp.Map("/admin", other.Configure);`;
    const { lines: written } = await found({ "a.cs": source, "b.cs": startup });
    expect(written).toEqual(["GET /x inferred -"]);
  });

  it("el de arranque que nadie pasa a una rama sigue seguro", async () => {
    expect(await lines(`${APP}app.Map("/admin", a => { });\n${startup}`)).toEqual([
      "GET /x exact -",
    ]);
  });

  it("el ayudante llamado directamente y además pasado a `app.Map` no inventa la segunda", async () => {
    const source = `${APP}Setup(app);\napp.Map("/admin", Setup);\nstatic void Setup(IApplicationBuilder b) => b.${X}`;
    expect(await lines(source)).toEqual(["GET /x exact -"]);
  });
});

const across = async (...sources: string[]) =>
  (await found(Object.fromEntries(sources.map((source, at) => [`f${at}.cs`, source])))).lines;

describe("122: solo el `Configure` de una clase de arranque es la aplicación", () => {
  const configure = `public void Configure(IApplicationBuilder app) { app.UseEndpoints(e => e.MapGet("/x", () => 1)); }`;
  const boot = `public class Boot { ${configure} }`;

  it.each([
    ["una clase cualquiera", [boot]],
    [
      "la de un `IStartup` del propio proyecto",
      [`public interface IStartup { }\npublic class Boot : IStartup { ${configure} }`],
    ],
    [
      "la que no es la de `UseStartup`",
      [`${HOST}builder.WebHost.UseStartup<Web>();`, boot, "public class Web {}"],
    ],
    [
      "un método entregado al host",
      [`${HOST}builder.WebHost.Configure(new Boot().Configure);`, boot],
    ],
  ])("%s: probable y sin prefijo", async (_, sources) => {
    expect(await across(...sources)).toEqual(["GET /x inferred -"]);
  });

  it.each([
    ["se llama `Startup`", [`public class Startup { ${configure} }`]],
    ["implementa `IStartup`", [`public class Boot : IStartup { ${configure} }`]],
    [
      "con su nombre entero",
      [`public class Boot : Microsoft.AspNetCore.Hosting.IStartup { ${configure} }`],
    ],
    ["hereda de `StartupBase`", [`public class Boot : StartupBase { ${configure} }`]],
    [
      "una base suya hereda de `StartupBase`",
      [`public class Boot : Core { ${configure} }`, "public class Core : StartupBase {}"],
    ],
    [
      "declarado en la base de una `Startup`",
      [`public class Core { ${configure} }`, "public class Startup : Core {}"],
    ],
    [
      "con `IStartup` en otra parte de la clase",
      [`public partial class Boot { ${configure} }`, "public partial class Boot : IStartup {}"],
    ],
    ["nombrada en `UseStartup<T>`", [`${HOST}builder.WebHost.UseStartup<Boot>();`, boot]],
    ["en `UseStartup(typeof(T))`", [`${HOST}builder.WebHost.UseStartup(typeof(Boot));`, boot]],
    [
      "desde una lambda y con su espacio de nombres",
      [
        "using A;\nHost.CreateDefaultBuilder(args).ConfigureWebHostDefaults(web => web.UseStartup<Boot>());",
        `namespace A;\n${boot}`,
      ],
    ],
    [
      "la base de la nombrada",
      [
        `${HOST}builder.WebHost.UseStartup<Web>();`,
        "public class Web : Boot {}",
        `public class Boot { ${configure} }`,
      ],
    ],
  ])("%s: seguro", async (_, sources) => {
    expect(await across(...sources)).toEqual(["GET /x exact -"]);
  });
});

describe("122: ramas dentro de ramas, y solo las de una tubería", () => {
  const startup = `public class Startup { public void Configure(IApplicationBuilder b) { b.UseEndpoints(e => e.MapGet("/x", () => 1)); } }`;
  const other = `${APP}var other = new Startup();\n`;

  it.each([
    ["un `Map` dentro de otro", `${other}app.Map("/a", b => b.Map("/c", other.Configure));`],
    [
      "una llamada dos ramas más adentro",
      `${other}app.Map("/a", b => b.Map("/c", inner => other.Configure(inner)));`,
    ],
    [
      "con el parámetro tipado",
      `${other}app.Map("/a", (IApplicationBuilder b) => b.MapWhen(c => true, other.Configure));`,
    ],
    ["detrás de un `UseX`", `${other}app.UseRouting().Map("/a", other.Configure);`],
    [
      "sobre la tubería de `UseWhen`",
      `${other}app.UseWhen(c => true, inner => inner.Map("/a", other.Configure));`,
    ],
    [
      "sobre la de un `UseWhen` dentro de una rama",
      `${other}app.Map("/a", b => b.UseWhen(c => true, inner => inner.Map("/c", other.Configure)));`,
    ],
    [
      "en una extensión propia",
      `${APP}app.MapArea();
public static class Areas {
  public static void MapArea(this IApplicationBuilder a) => a.Map("/a", new Startup().Configure);
}`,
    ],
  ])("%s", async (_, source) => {
    expect(await across(source, startup)).toEqual(["GET /x inferred -"]);
  });

  it("el `Map` de otra cosa no toca el arranque", async () => {
    const source = "class S { void F() { _mapper.Map<Dto>(new Startup().Configure); } }";
    expect(await across(source, startup)).toEqual(["GET /x exact -"]);
  });
});

describe("83: un círculo de extensiones no depende del orden de los archivos", () => {
  const step = (name: string, next: string) =>
    `public static class C${name} { public static RouteGroupBuilder ${name}(this RouteGroupBuilder g) => g.MapGroup("/${name}").${next}(); }`;
  const calls = (name: string) => `app.MapGroup("/r${name}").${name}().MapGet("/z", () => 1);`;

  it("con cada método y cada llamada en su archivo", async () => {
    const files: [string, string][] = [
      ["a.cs", step("A", "B")],
      ["b.cs", step("B", "C")],
      ["c.cs", step("C", "A")],
      ["d.cs", APP + calls("C")],
      ["e.cs", APP + calls("A")],
    ];
    const paths = async (order: [string, string][]) =>
      (await found(Object.fromEntries(order))).lines.sort();
    const first = await paths(files);
    expect(await paths([...files].reverse())).toEqual(first);
    const renamed = files.map(([name, source]): [string, string] => [
      name === "a.cs" ? "z.cs" : name,
      source,
    ]);
    expect(await paths(renamed)).toEqual(first);
  });
});

describe("39: un `UseX` propio que devuelve otro sitio", () => {
  const source = `${APP}app.UseApiGroup().MapGet("/a", () => 1);
public static class Api {
  public static RouteGroupBuilder UseApiGroup(this WebApplication app) => app.MapGroup("/api");
}`;

  it("no se le quita el prefijo", async () => {
    expect(await lines(source)).toEqual(["GET /api/a exact -"]);
  });

  it("y si no se sabe qué devuelve, la ruta es probable", async () => {
    expect(await lines(`${APP}app.UseThing().MapGet("/a", () => 1);`)).toEqual([
      "GET /a inferred -",
    ]);
  });
});

describe("40: `[ActionName]` con algo que no es un texto", () => {
  const controller = (value: string, extra = "") => `using Microsoft.AspNetCore.Mvc;
[ApiController, Route("x")]
public class X : ControllerBase {
  public const string Alias = "listado";
  [HttpGet("[action]"), ActionName(${value})] public void One() {}
}
public static class Names { public const string Listar = "listar"; }
${extra}`;

  it.each([
    ["una constante de la clase", "Alias", "GET /x/listado exact a.cs#X.One"],
    ["una de otra clase", "Names.Listar", "GET /x/listar exact a.cs#X.One"],
    ["`nameof`", "nameof(Otro)", "GET /x/Otro exact a.cs#X.One"],
    ["una que no se conoce", "Fuera.Nombre", "GET /x/{Fuera.Nombre} inferred a.cs#X.One"],
    ["algo que hay que calcular", "Make()", "GET /x/{Make()} inferred a.cs#X.One"],
  ])("con %s", async (_, value, expected) => {
    expect(await lines(controller(value))).toEqual([expected]);
  });

  it("sin `[action]` en la ruta, la ruta sigue segura", async () => {
    const source = `using Microsoft.AspNetCore.Mvc;
[ApiController, Route("x")]
public class X : ControllerBase { [HttpGet, ActionName(Fuera.Nombre)] public void One() {} }`;
    expect(await lines(source)).toEqual(["GET /x exact a.cs#X.One"]);
  });
});

describe("60: un `using` de fuera con un espacio de nombres hermano en el proyecto", () => {
  const imports = async (files: Record<string, string>) =>
    (await relations0(files)).filter((line) => line.startsWith("a.cs "));
  const relations0 = async (files: Record<string, string>) =>
    (await link(files)).relations
      .filter(({ kind }) => kind === "imports")
      .map(
        ({ from, targets }) =>
          `${from.slice(2)} ${targets.map((t) => (t.kind === "external" ? `<${t.name}>` : t.id.slice(2))).join("|")}`,
      );

  const SIBLINGS = "namespace Ardalis.Foo; public class B {}";
  const MICROSOFT = "namespace Microsoft.Extra; public class C {}";

  it.each([
    ["`using`", "using "],
    ["`global using`", "global using "],
  ])("con %s", async (_, keyword) => {
    const files = {
      "a.cs": `${keyword}Ardalis.ApiEndpoints;\n${keyword}Microsoft.AspNetCore;\nclass A {}`,
      "b.cs": SIBLINGS,
      "c.cs": MICROSOFT,
    };
    expect(await imports(files)).toEqual([
      "a.cs <Ardalis.ApiEndpoints>",
      "a.cs <Microsoft.AspNetCore>",
    ]);
  });

  it("dentro de un `namespace`", async () => {
    const files = {
      "a.cs": "namespace App { using Ardalis.ApiEndpoints; class A {} }",
      "b.cs": SIBLINGS,
    };
    expect(await imports(files)).toEqual(["a.cs <Ardalis.ApiEndpoints>"]);
  });

  it.each([
    ["el que solo tiene otros dentro", "using App;"],
    ["un `using static` de un tipo propio", "using static App.Models.Colors;"],
    ["un alias de un tipo propio", "using C = App.Models.Colors;"],
    ["uno relativo", "namespace App { using Models; }"],
  ])("%s sigue siendo propio", async (_, using) => {
    const files = {
      "a.cs": using,
      "b.cs": "namespace App.Models; public static class Colors {}",
    };
    expect((await imports(files)).filter((line) => line.includes("<"))).toEqual([]);
  });
});

describe("24: un tipo `file` solo se ve en su archivo", () => {
  const HIDDEN = "file static class Helper { public static void Run() {} }";
  const CALLER = "class A { void F() { Helper.Run(); } }";

  it("una llamada desde otro archivo no llega a él", async () => {
    expect(await relations({ "a.cs": CALLER, "b.cs": HIDDEN })).toEqual([]);
  });

  it("con otro público que se llama igual, es ese y es seguro", async () => {
    const files = {
      "a.cs": CALLER,
      "b.cs": HIDDEN,
      "c.cs": "public static class Helper { public static void Run() {} }",
    };
    expect(await relations(files)).toEqual(["a.cs#A.F calls c.cs#Helper.Run"]);
  });

  it("dentro de su archivo gana al público", async () => {
    const files = {
      "a.cs": `${CALLER}\n${HIDDEN}`,
      "c.cs": "public static class Helper { public static void Run() {} }",
    };
    expect(await relations(files)).toEqual(["a.cs#A.F calls a.cs#Helper.Run"]);
  });

  it("dos `partial file` de archivos distintos son dos tipos", async () => {
    const part = (name: string) =>
      `file static partial class Helper { public static void ${name}() {} }\nclass ${name}Use { void F() { Helper.Run(); } }`;
    expect(await relations({ "a.cs": part("Run"), "b.cs": part("Walk") })).toEqual([
      "a.cs#RunUse.F calls a.cs#Helper.Run",
    ]);
  });

  it("no le quita la función a una ruta", async () => {
    const files = {
      "a.cs": `${APP}app.MapPost("/t", Todos.Create);`,
      "b.cs": "file static class Todos { public static void Create() {} }",
      "c.cs": "public static class Todos { public static void Create() {} }",
    };
    expect((await found(files)).lines).toEqual(["POST /t exact c.cs#Todos.Create"]);
  });

  it("no se hereda de él desde fuera", async () => {
    const files = { "a.cs": "class X : Base {}", "b.cs": "file class Base {}" };
    expect(await relations(files)).toEqual(["a.cs#X extends <Base null> inferred"]);
  });

  it("sus métodos de extensión no se ven desde fuera", async () => {
    const files = {
      "a.cs": "class A { void F(string x) { x.Shout(); } }",
      "b.cs": "file static class E { public static void Shout(this string s) {} }",
    };
    expect(await relations(files)).toEqual([]);
  });

  it("ni se encuentran solo por su nombre", async () => {
    const files = {
      "a.cs": "class A { void F() { Make().Shout(); } }",
      "b.cs": "file class E { public void Shout() {} }",
    };
    expect(await relations(files)).toEqual([]);
  });

  it("ni los métodos de un tipo anidado en él", async () => {
    const files = {
      "a.cs": "class A { void F() { Make().Shout(); } }",
      "b.cs": "file class E { public class In { public void Shout() {} } }",
    };
    expect(await relations(files)).toEqual([]);
  });

  it("dentro de su archivo se sigue encontrando por su nombre", async () => {
    const source =
      "class A { void F() { Make().Shout(); } }\nfile class E { public void Shout() {} }";
    expect(await relations({ "a.cs": source })).toEqual(["a.cs#A.F calls a.cs#E.Shout inferred"]);
  });
});

describe("85: los argumentos de la base de un `record`", () => {
  const BASE = 'static class U { public static string T2() => ""; }\nrecord B(string X);\n';

  it.each(["record", "record class"])("de un `%s`", async (kind) => {
    const source = `${BASE}${kind} C(string A) : B(U.T2());`;
    expect(await relations({ "a.cs": source })).toContain("a.cs#C calls a.cs#U.T2");
  });
});

describe("134: los comentarios de dentro de un tipo", () => {
  const SOURCE = `class A {
  public Dictionary<string, // una clave
    int /* su valor */> Field;
  public List</** doc */ int> Prop { get; set; }
  public Task<int /* cuántos */> F(
    Dictionary<string, // la clave
      int> map,
    int x = /* antes */ 5,
    params int[] /* resto */ rest) => null;
}
record R(List<int /* n */> Items);`;

  it("no pasan a los parámetros, a lo que devuelve ni a los campos", async () => {
    const { symbols } = await extract(SOURCE, "a.cs");
    const texts = symbols.flatMap(({ callable, valueType }) => [
      valueType?.text,
      callable?.returnType?.text,
      ...(callable?.parameters.flatMap(({ type, defaultValue }) => [type?.text, defaultValue]) ??
        []),
    ]);
    expect(texts.filter((text) => text && /\/\/|\/\*/.test(text))).toEqual([]);
    expect(texts).toContain("Dictionary<string, int>");
    expect(texts).toContain("Task<int >");
    expect(texts).toContain("5");
  });
});

describe("149: rutas que no se pueden leer no son demasiadas", () => {
  const mvc = "using Microsoft.AspNetCore.Mvc;\n";

  it("un controlador con rutas convencionales avisa de lo suyo", async () => {
    const source = `${mvc}public class HomeController : Controller { public void Index() {} }`;
    expect((await found({ "a.cs": source })).limits).toEqual(["unread-routes"]);
  });

  it("también el que solo tiene un verbo", async () => {
    const source = `${mvc}public class HomeController : Controller { [HttpPost] public void Save() {} }`;
    expect((await found({ "a.cs": source })).limits).toEqual(["unread-routes"]);
  });

  it("con un tope de verdad sigue avisando de que son demasiadas", async () => {
    const routes = Array.from({ length: 70 }, (_, at) => `[Route("r${at}")]`).join("");
    const source = `${mvc}[ApiController] ${routes} public class A : ControllerBase { [HttpGet] public void F() {} }`;
    expect((await found({ "a.cs": source })).limits).toEqual(["endpoints"]);
  });
});
