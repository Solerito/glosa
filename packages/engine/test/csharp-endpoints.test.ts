// Las rutas de ASP.NET (R13 a R18 de la 3.4).
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze-helpers";
import { link } from "./linking-helpers";

const run = async (files: Record<string, string>) => {
  const { endpoints, diagnostics } = await link(files);
  const lines = endpoints.map(
    (endpoint) =>
      `${endpoint.method} ${endpoint.path} ${endpoint.confidence} ${endpoint.handlerId?.replace(/^s:[^#]*#/, "").replace(/~0$/, "") ?? "-"}`,
  );
  const missing = diagnostics.some(({ params }) => params.limit === "endpoints");
  const unread = diagnostics.some(({ params }) => params.limit === "unread-routes");
  return { lines, missing, unread, endpoints };
};

const lines = async (source: string) => (await run({ "a.cs": source })).lines;

const mvc = "using Microsoft.AspNetCore.Mvc;\n";

describe("controladores (R13 y R14)", () => {
  it("la ruta de la clase y la del método, con los marcadores", async () => {
    const source = `${mvc}
[ApiController, Route("api/[controller]")]
public class UsersController : ControllerBase {
  [HttpGet] public void List() {}
  [HttpGet("{id:int}")] public void Get(int id) {}
  [HttpPost("[action]")] public void Create() {}
  [HttpPut, Route("{id?}")] public void Put() {}
  [HttpDelete("/all/{id=1}")] public void Wipe() {}
  [HttpPatch("~/root/{**rest}")] public void Patch() {}
  [AcceptVerbs("GET", "HEAD", Route = "v/{*r}")] public void Verbs() {}
  [Route("any")] public void Any() {}
  [HttpGet("no"), NonAction] public void No() {}
  [HttpGet] private void Hidden() {}
  public void Helper() {}
}`;
    expect(await lines(source)).toEqual([
      "GET /api/Users exact UsersController.List",
      "GET /api/Users/:id exact UsersController.Get",
      "POST /api/Users/Create exact UsersController.Create",
      "PUT /api/Users/:id exact UsersController.Put",
      "DELETE /all/:id exact UsersController.Wipe",
      "PATCH /root/*rest exact UsersController.Patch",
      "GET /api/Users/v/*r exact UsersController.Verbs",
      "HEAD /api/Users/v/*r exact UsersController.Verbs",
      "ANY /api/Users/any exact UsersController.Any",
    ]);
  });

  it("varias plantillas, varias rutas; [area] y [ActionName]", async () => {
    const source = `${mvc}
[Area("admin"), Route("[area]/a"), Route("b")]
public class XController : Controller {
  [HttpGet("[action]"), ActionName("other")] public void One() {}
}`;
    expect(await lines(source)).toEqual([
      "GET /admin/a/other exact XController.One",
      "GET /b/other exact XController.One",
    ]);
  });

  it("heredado de otro controlador del proyecto, abstracto, con su ruta y sus acciones", async () => {
    const files = {
      "base.cs": `${mvc}namespace N;
[ApiController, Route("api/[controller]")]
public abstract class CrudController : ControllerBase {
  [HttpGet] public virtual void List() {}
  [HttpDelete("{id}")] public void Delete(int id) {}
}`,
      "books.cs":
        "namespace N;\npublic class BooksController : CrudController { public override void List() {} }",
    };
    expect((await run(files)).lines).toEqual([
      "GET /api/Books exact BooksController.List",
      "DELETE /api/Books/:id exact CrudController.Delete",
    ]);
  });

  it("sin [Route] en ningún sitio no sale nada y se avisa (R15)", async () => {
    const source = `${mvc}public class HomeController : Controller { public void Index() {} [HttpPost] public void Save() {} }`;
    const found = await run({ "a.cs": source });
    expect(found.lines).toEqual([]);
    // 3.9, fallo 149: no son demasiadas, son de las que no se leen.
    expect(found.unread).toBe(true);
    expect(found.missing).toBe(false);
  });

  it("sin [Route] de clase, la plantilla del método vale", async () => {
    const source = `${mvc}[ApiController] public class A : ControllerBase { [HttpGet("ping")] public void Ping() {} }`;
    expect(await lines(source)).toEqual(["GET /ping exact A.Ping"]);
  });

  it("lo que no se lee sale inferred, nunca inventado", async () => {
    const source = `${mvc}
static class Paths { public const string Base = "api/" + Version; public const string Version = "v1"; }
[Route(Paths.Base)]
public class AController : ControllerBase {
  [HttpGet(Unknown.Path)] public void A() {}
  [HttpGet(nameof(B))] public void B() {}
  [HttpGet($"x/{Paths.Version}")] public void C() {}
  [AcceptVerbs(Verb)] public void D() {}
}`;
    expect(await lines(source)).toEqual([
      "GET /api/v1/{Unknown.Path} inferred AController.A",
      "GET /api/v1/B exact AController.B",
      "GET /api/v1/x/v1 exact AController.C",
      "ANY /api/v1 inferred AController.D",
    ]);
  });

  describe("falsos amigos", () => {
    const body = `[Route("x")] public class A : ControllerBase { [HttpGet] public void F() {} }`;

    it("sin el espacio de nombres del marco", async () => {
      expect(await lines(`using Other.Web;\n${body}`)).toEqual([]);
    });

    it("atributos o base que son del proyecto", async () => {
      const own = "class HttpGetAttribute : System.Attribute {}\n";
      expect(await lines(`${mvc}${body}\n${own}`)).toEqual([]);
      expect(await lines(`${mvc}${body}\nclass ControllerBase {}`)).toEqual([]);
    });

    it("con un using global o escrito entero, sí", async () => {
      const files = {
        "u.cs": "global using Microsoft.AspNetCore.Mvc;",
        "a.cs": body,
      };
      expect((await run(files)).lines).toEqual(["GET /x exact A.F"]);
      const full = `[Microsoft.AspNetCore.Mvc.Route("x")] public class A : Microsoft.AspNetCore.Mvc.ControllerBase { [Microsoft.AspNetCore.Mvc.HttpGet] public void F() {} }`;
      expect(await lines(full)).toEqual(["GET /x exact A.F"]);
    });
  });

  it("herencia en círculo termina", async () => {
    const source = `${mvc}[Route("x")] class A : B { } class B : A { [HttpGet] public void F() {} }`;
    expect(await lines(source)).toEqual([]);
  });
});

describe("Minimal APIs (R16 y R18)", () => {
  const app = "var builder = WebApplication.CreateBuilder(args);\nvar app = builder.Build();\n";

  it("los verbos, MapMethods y MapGroup en varios niveles", async () => {
    const source = `${app}
app.MapGet("/a", () => 1);
app.MapPost("/b/{id}", Create);
app.MapMethods("/m", new[] { "PUT", "PATCH" }, () => 1);
app.MapMethods("/n", verbs, () => 1);
var api = app.MapGroup("/api").WithTags("x");
var v1 = api.MapGroup("v1").RequireAuthorization();
v1.MapDelete("/c", () => 1);
app.MapGroup("/g").MapGet("/h", () => 1).WithName("h");
app.Run();
void Create() {}`;
    expect(await lines(source)).toEqual([
      "GET /a exact -",
      "POST /b/:id exact Create",
      "PUT /m exact -",
      "PATCH /m exact -",
      "ANY /n inferred -",
      "DELETE /api/v1/c exact -",
      "GET /g/h exact -",
    ]);
  });

  it("en una función de otro archivo que recibe el sitio", async () => {
    const files = {
      "Program.cs": `using N;\n${app}var api = app.MapGroup("/api");\napi.MapGroup("/users").MapUsers();\nOrders.Map(app);\n`,
      "u.cs": `namespace N;
public static class Users {
  public static RouteGroupBuilder MapUsers(this RouteGroupBuilder g) { g.MapGet("/{id}", One); return g; }
  static void One() {}
}
public static class Orders {
  public static void Map(IEndpointRouteBuilder routes) { routes.MapGet("/orders", () => 1); }
  public static void Never(IEndpointRouteBuilder routes) { routes.MapGet("/never", () => 1); }
}`,
      "p.cs": "global using N;",
    };
    expect((await run(files)).lines).toEqual([
      "GET /api/users/:id exact Users.One",
      "GET /orders exact -",
      "GET /never inferred -",
    ]);
  });

  it("falsos amigos: HttpClient, un diccionario y un MapGet propio", async () => {
    const source = `class Mapper { public void MapGet(string k, object v) {} }
class A { void M(HttpClient http, Mapper m, IDictionary<string, int> d) {
  http.GetAsync("/x"); m.MapGet("/y", 1); d.Add("/z", 1); Other().MapGet("/w", 1);
} }`;
    expect(await lines(source)).toEqual([]);
  });

  it("un WebApplication del proyecto no es el de ASP.NET", async () => {
    const source = `class WebApplication { public void MapGet(string a, object b) {} }
class A { void M(WebApplication app) => app.MapGet("/x", 1); }`;
    expect(await lines(source)).toEqual([]);
  });

  it("builder que llega como parámetro", async () => {
    const source = `static class S { public static void Run(WebApplicationBuilder builder) {
  var app = builder.Build(); app.MapGet("/x", () => 1); } }`;
    expect(await lines(source)).toEqual(["GET /x exact -"]);
  });

  it("con los argumentos por su nombre y en otro orden", async () => {
    const source = `${app}app.MapGet(handler: () => 1, pattern: "/n");`;
    expect(await lines(source)).toEqual(["GET /n exact -"]);
  });

  it("dentro de UseEndpoints, el sitio es la aplicación", async () => {
    const source = `${app}app.UseEndpoints(e => { e.MapGet("/u", () => 1); });
app.UseEndpoints((IEndpointRouteBuilder b) => b.MapPost("/v", () => 1));`;
    expect(await lines(source)).toEqual(["GET /u exact -", "POST /v exact -"]);
  });

  it("un grupo al que se le asigna otro no es seguro", async () => {
    const source = `${app}var g = app.MapGroup("a"); g.MapGet("/y", () => 1);
g = app.MapGroup("b"); g.MapGet("/x", () => 1); g.MapGroup("c").MapGet("/z", () => 1);`;
    expect(await lines(source)).toEqual([
      "GET /a/y exact -",
      "GET /b/x inferred -",
      "GET /b/c/z inferred -",
    ]);
  });

  it("app.Map reparte la aplicación en ramas: no es una ruta", async () => {
    expect(await lines(`${app}app.Map("/admin", branch => branch.UseAuth());`)).toEqual([]);
  });
});

describe("lo que encontró la revisión", () => {
  it("las rutas de un proyecto de pruebas no son del proyecto", async () => {
    const found = await analyze({
      "Api/A.cs": `var app = WebApplication.Create(); var g = app.MapGroup("/real"); Ext.Map(g);`,
      "Api/E.cs": `static class Ext { public static void Map(RouteGroupBuilder g) { g.MapGet("/x", () => 1); } }`,
      "Api.Tests/T.cs": `var app = WebApplication.Create(); app.MapGet("/fake", () => 1);
Ext.Map(app.MapGroup("/test"));`,
      "Api.IntegrationTests/U.cs": `var app = WebApplication.Create(); app.MapGet("/other", () => 1);`,
    });
    expect(found.model.endpoints.map(({ path }) => path)).toEqual(["/real/x"]);
  });

  it("una clase del dominio que se llama Route no anula el atributo", async () => {
    const source = `${mvc}public class Route { } public class Area { }
[Route("api/orders")] public class OrdersController : ControllerBase { [HttpGet("{id}")] public void Get() {} }`;
    expect((await run({ "a.cs": source })).lines).toEqual([
      "GET /api/orders/:id exact OrdersController.Get",
    ]);
  });
});

describe("prefijos que llegan solo por el nombre del método", () => {
  it("no son seguros", async () => {
    const source = `class S { public void Setup(RouteGroupBuilder g) { g.MapGet("/x", () => 1); } }
var app = WebApplication.Create();
Find().Setup(app.MapGroup("/a"));`;
    expect((await run({ "a.cs": source })).lines).toEqual(["GET /a/x inferred -"]);
  });
});

describe("métodos del marco que se sustituyen", () => {
  it("los filtros de Controller no son acciones", async () => {
    const source = `${mvc}[Route("[controller]/[action]")] public class AController : Controller {
  public override void OnActionExecuting(ActionExecutingContext c) {}
  public override Task OnActionExecutionAsync(ActionExecutingContext c, ActionExecutionDelegate n) => null;
  public void Index() {} }`;
    expect((await run({ "a.cs": source })).lines).toEqual(["ANY /A/Index exact AController.Index"]);
  });
});

describe("nameof en una plantilla", () => {
  it("su valor es el nombre: se conoce", async () => {
    const source = `${mvc}[Route("r")] public class AController : ControllerBase {
  [HttpGet(nameof(Get))] public void Get() {} }`;
    expect((await run({ "a.cs": source })).lines).toEqual(["GET /r/Get exact AController.Get"]);
  });
});

describe("constantes de ruta que pueden ser otra cosa (L2)", () => {
  const paths = 'static class Paths { public const string Base = "/wrong"; }\n';
  const run_ = async (source: string) => (await run({ "a.cs": source })).lines;

  it("un miembro que se llama como la clase de la constante la tapa", async () => {
    const source = `${paths}class Settings { public string Base; }
class A { Settings Paths; void M(WebApplication w) { w.MapGet(Paths.Base, () => 1); } }`;
    expect(await run_(source)).toEqual(["GET /{Paths.Base} inferred -"]);
  });

  it("con una base de fuera, la de la clase que la contiene no es segura", async () => {
    const source = `class Outer { const string Path = "/outer";
  class A : External { void M(WebApplication w) { w.MapGet(Path, () => 1); } } }`;
    expect(await run_(source)).toEqual(["GET /outer inferred -"]);
  });

  it("la propia y la calificada siguen siendo seguras", async () => {
    const source = `${paths}class A : External { const string Own = "/own";
  void M(WebApplication w) { w.MapGet(Own, () => 1); w.MapGet(Paths.Base, () => 1); } }`;
    expect(await run_(source)).toEqual(["GET /own exact -", "GET /wrong exact -"]);
  });
});

describe("qué método sustituye a cuál", () => {
  const base = (members: string, derived: string, head = "B<T>", used = "B<Book>") => `${mvc}
[ApiController][Route("[controller]/[action]")]
public abstract class ${head} : ControllerBase { ${members} }
public class CController : ${used} { ${derived} }
public class Book {}`;

  it("dos que podrían ser la sustituida: ninguna sale segura ni se quita", async () => {
    const source = base(
      "[HttpGet] public virtual void G(T a) {} [HttpPost] public virtual void G(U a) {}",
      "[NonAction] public override void G(Book a) {}",
      "B<T, U>",
      "B<Book, Book>",
    );
    expect(await lines(source)).toEqual(["GET /C/G inferred B.G", "POST /C/G inferred B.G~1"]);
  });

  it("con el tipo escrito de otra forma no es segura", async () => {
    const source = base(
      "[HttpGet] public virtual void G(Models.Book a) {}",
      "public override void G(Book a) {}",
    );
    expect(await lines(source)).toEqual(["GET /C/G inferred CController.G"]);
  });

  it("la que coincide gana a la que solo podría", async () => {
    const source = base(
      "[HttpGet] public virtual void G(T a) {} [HttpPost] public virtual void G(int a) {}",
      "[NonAction] public override void G(int a) {}",
    );
    expect(await lines(source)).toEqual(["GET /C/G exact B.G"]);
  });

  it("int y int? son dos firmas si la base tiene las dos", async () => {
    const source = base(
      "[HttpGet] public virtual void G(int a) {} [HttpPost] public virtual void G(int? a) {}",
      "[NonAction] public override void G(int? a) {}",
    );
    expect(await lines(source)).toEqual(["GET /C/G exact B.G"]);
  });

  it("sustituir a través de una clase intermedia genérica", async () => {
    const source = `${mvc}
[ApiController][Route("[controller]")]
public abstract class A<T> : ControllerBase { [HttpPut] public virtual void G(T a) {} }
public abstract class M : A<Book> { public override void G(Book a) {} }
public class CController : M { public override void G(Book a) {} }
public class Book {}`;
    expect(await lines(source)).toEqual(["PUT /C exact CController.G"]);
  });

  it("solo los de object y los filtros de Controller no son acciones", async () => {
    const source = `${mvc}
[Route("a/[action]")] public class XController : Controller {
  public override bool Equals(object? o) => true;
  public override int GetHashCode() => 1;
  public override string ToString() => "";
  public override void OnActionExecuting(ActionExecutingContext c) {}
  public void Equals(int a, int b) {}
  public void OnActionExecuted(int id) {} }`;
    expect(await lines(source)).toEqual([
      "ANY /a/Equals exact XController.Equals~1",
      "ANY /a/OnActionExecuted exact XController.OnActionExecuted",
    ]);
  });
});
