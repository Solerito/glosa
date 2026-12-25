// Ninguna clave escrita al estilo de C# llega al modelo ni a lo que se exporta (R21 y R24 de la
// 1.5). Se mira cada forma suelta y, además, el proyecto entero ya analizado.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";

const KEY = "Zq7-k3y";

describe("cada forma de escribir una clave", () => {
  it.each([
    `const string ApiKey = "${KEY}";`,
    `private readonly string? password = "${KEY}";`,
    `var user = new User { Password = "${KEY}" };`,
    `var password = @"${KEY}";`,
    `var password = @"C\\${KEY}\\";`,
    `var password = @"a""${KEY}";`,
    `var password = $"${KEY}";`,
    `var password = $@"${KEY}";`,
    `var password = @$"${KEY}";`,
    `var password = """${KEY}""";`,
    `var password = $"""${KEY}""";`,
    `var password = """\n    ${KEY}\n    """;`,
    `var secret = configured ?? "${KEY}";`,
    `var apiKey = Environment.GetEnvironmentVariable("API_KEY") ?? "${KEY}";`,
    `var apiKey = Environment.GetEnvironmentVariable("API_KEY")?.Trim() ?? "${KEY}";`,
    `var key = Environment.GetEnvironmentVariable("JWT_SECRET") ?? "${KEY}";`,
    `var key = Configuration["Jwt:Secret"] ?? "${KEY}";`,
    `var key = builder.Configuration["Auth:ApiKey"] ?? "${KEY}";`,
    `var secret = _config.GetValue<string>("Jwt:Secret") ?? "${KEY}";`,
    `var secret = configuration.GetValue("ClientSecret", "${KEY}");`,
    `[Auth(Key = "${KEY}")]`,
    `[Auth(Name = "a", Key="${KEY}")]`,
    `[ApiKeyAuth(Key = "${KEY}")]`,
    `[Some(Password = "${KEY}")]`,
    `var cs = "Server=db;Database=app;User Id=sa;Password=${KEY};";`,
    `var cs = "Server=db;Pwd=${KEY}";`,
    `var cs = "Password=${KEY};User Id=sa";`,
    `var cs = "Data Source=.;Initial Catalog=x;Password = ${KEY}; Encrypt=True";`,
    `var cs = @"Server=.\\SQLEXPRESS;Password=${KEY};";`,
    `var cs = $"Server={host};User Id={user};Password=${KEY}";`,
    `services.Add("Host=localhost;Username=postgres;Password=${KEY}");`,
    `"DefaultConnection": "Server=db;Password=${KEY};",`,
    `Foo(password: "${KEY}");`,
    `["Password"] = "${KEY}",`,
    `/// password = "${KEY}"`,
    `[Obsolete("Usa password = \\"${KEY}\\"")]`,
  ])("%s", (written) => {
    const { text, count } = redactSecrets(written);
    expect(text).not.toContain(KEY);
    expect(count).toBeGreaterThan(0);
  });

  it.each([
    'var cs = "Server=localhost;Database=app;Trusted_Connection=True";',
    'var cs = $"Server={host};Password={password};";',
    'var password = "{0}";',
    'var url = $"token={token}";',
    'const string PasswordKey = "Auth:Password";',
    'const string TokenName = "access_token";',
    '[Display(Name = "Password")]',
    '[Required(ErrorMessage = "La contraseña es obligatoria")]',
    '[Column(Key = "user_id")]',
    'var password = @"C:\\Users\\data\\file.txt";',
    'var secret = Configuration["Jwt:Secret"];',
    'var key = Configuration["Jwt:Secret"] ?? throw new InvalidOperationException("Falta");',
    'var a = "x"; password = userInput;',
    "public string Password { get; set; } = string.Empty;",
  ])("no tapa nada en %s", (written) => {
    expect(redactSecrets(written)).toEqual({ text: written, count: 0 });
  });

  it("de una cadena de conexión solo tapa la clave", () => {
    expect(redactSecrets(`"Password=${KEY};User Id=sa"`).text).toBe('"Password=***;User Id=sa"');
    expect(redactSecrets(`"Server=db;Password=${KEY}"`).text).toBe('"Server=db;Password=***"');
  });
});

describe("el proyecto entero ya analizado", () => {
  let next = 0;
  const found: string[] = [];
  const key = () => {
    next += 1;
    found.push(`Zq${next}-k3y`);
    return found.at(-1) as string;
  };

  const source = () => `namespace App;

/// <summary>
/// password = "${key()}"
/// Server=db;User Id=sa;Password=${key()};
/// </summary>
/// <remarks>Con <c>token = @"${key()}"</c>.</remarks>
/// <example>
/// <code>
/// var apiKey = Environment.GetEnvironmentVariable("API_KEY") ?? "${key()}";
/// var cs = "Server=db;Password=${key()}";
/// var secret = Configuration["Jwt:Secret"] ?? "${key()}";
/// </code>
/// </example>
[Auth(Key = "${key()}")]
[Some(Password = @"${key()}", Token = $"${key()}")]
[Connection("Server=db;Database=x;Password=${key()};")]
[Obsolete("Usa password = \\"${key()}\\"")]
public class Client(
  string password = "${key()}",
  string token = @"${key()}",
  string apiKey = """${key()}""",
  string secret = $"${key()}",
  string conn = "Server=db;User Id=sa;Password=${key()}")
  : Base(password: "${key()}", "Server=db;Password=${key()}")
{
  /** <param name="pwd">pwd: "${key()}"</param> */
  public void F([Secret(Key = "${key()}")] string pwd = "${key()}") { }

  /// <exception cref="Exception">Si secret = "${key()}".</exception>
  [ApiKey(ApiKey = "${key()}")] public string ApiKey { get; set; } = "${key()}";

  public const string Secret = "${key()}";
}

public record Settings(string Password = "${key()}");
public enum Kind { [Meta(ClientSecret = "${key()}")] One }
public delegate void D(string password = "${key()}");
`;

  it("ni en el modelo ni en las páginas", async () => {
    const project = await analyze({ "src/Client.cs": source() });
    const model = JSON.stringify(project.model);
    expect(found.filter((value) => model.includes(value))).toEqual([]);
    const exported = JSON.stringify([...pages(project)]);
    expect(found.filter((value) => exported.includes(value))).toEqual([]);
    expect(project.model.diagnostics.map(({ code }) => code)).toEqual(["secret-redacted"]);
    expect(project.model.symbols.map(({ qualifiedName }) => qualifiedName)).toContain("Client.F");
  });
});
