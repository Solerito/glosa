// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// El tapado de claves en el repaso de la 3.9: una tabla por cada fallo apuntado, con su número. Lo
// marcado con «…» se tiene que tapar, por las tres puertas: `redactSecrets`, `redactCode` y
// `hideSecrets`. Las claves son falsas y van partidas, para que nadie las tome por buenas.
import { describe, expect, it } from "vitest";
import { createSectionRenderer, redactSecrets } from "../src";
import { hideSecrets, redactCode } from "../src/security/redact";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";
import { masked, written } from "./secrets-helpers";

const K = ["Xk9q", "Lm2v", "Rt8w"].join("");
const URL = ["https:", "//a.test"].join("");

/** `text` con la clave marcada donde pone `K`. */
const key = (text: string) => text.replace(/\bK\b/g, `«${K}»`);

/** Lo marcado, tapado en las tres puertas, y el resto igual; tapar dos veces es como una. */
function hidden(marked: string, extended = true): void {
  const plain = written(marked);
  const expected = masked(marked);
  for (const redact of [redactSecrets, redactCode]) {
    const { text } = redact(plain, { extended });
    expect({ door: redact.name, text }).toEqual({ door: redact.name, text: expected });
    expect(redact(text, { extended })).toEqual({ text, count: 0 });
  }
  const code = hideSecrets(plain, { extended });
  expect(code).toHaveLength(plain.length);
  // Los trozos impares son los marcados: esos cambian, y lo demás no.
  let at = 0;
  for (const [index, part] of marked.split(/«([^»]*)»/).entries()) {
    const now = code.slice(at, at + part.length);
    if (index % 2 === 0) expect(now).toBe(part);
    else expect(now).not.toBe(part);
    at += part.length;
  }
}

/** Nada cambia por ninguna puerta. */
function kept(text: string, extended = true): void {
  for (const redact of [redactSecrets, redactCode]) {
    expect({ door: redact.name, ...redact(text, { extended }) }).toEqual({
      door: redact.name,
      text,
      count: 0,
    });
  }
  expect(hideSecrets(text, { extended })).toBe(text);
}

/** El zip entero y las fichas de un proyecto, en un solo texto, y sus avisos. */
async function outputs(files: Record<string, string>) {
  const project = await analyze(files);
  const { model } = project;
  const render = createSectionRenderer(model);
  const sheets = model.symbols.map((symbol) => render({ symbol: symbol.id }));
  return {
    model,
    everything: [...pages(project).values(), ...sheets, JSON.stringify(model)].join("\n"),
    warned: model.diagnostics.filter(({ code }) => code === "secret-redacted"),
  };
}

describe("Fallo 26: el respaldo escrito dentro de `${…}`", () => {
  it.each([
    "DB_PASSWORD=${DB_PASSWORD:-K}",
    "password: ${X:-K}",
    'password: "${X-K}"',
    'password = "${X:=K}"',
    "password: ${X:?K}",
    "password: ${X?K}",
    "password: ${X:+K}",
    "password: ${X+K}",
    "password: ${X=K}",
    "password: ${db.password:K}",
    "dsn: ${DB_PASSWORD:-K}",
    'dsn = "postgres://admin:${PW:-K}@db/shop"',
    'url = "https://a.test/x?api_key=${WHO:-K}&page=2"',
    "# docker run -e PASSWORD=${WHO:-K} app",
    "password: ${A:-${B:-K}}",
  ])("Fallo 26: %s", (line) => {
    hidden(key(line));
  });

  it.each([
    "password: ${X}",
    "password: ${X:-}",
    "password: ${X:-changeme}",
    "password: ${X:-${Y}}",
    "password: ${DB_PASSWORD:?required}",
    "region: ${AWS_REGION:-eu-west-1}",
    "password: ${env:DB_PASSWORD}",
    "password: ${ssm:/app/db/password}",
    'dsn = "postgres://admin:${PW}@db/shop"',
    "const token = `${user?.apiToken}`;",
    "const password = `${password}`;",
  ])("Fallo 26: %s no cambia", (line) => {
    kept(line);
  });

  it("Fallo 26: el zip no lleva la clave y el aviso la cuenta", async () => {
    const { everything, warned } = await outputs({
      "package.json": JSON.stringify({
        name: "demo",
        scripts: { start: `DB_PASSWORD=\${DB_PASSWORD:-${K}} node .` },
      }),
      "src/db.ts": `export const url = "postgres://admin:\${PW:-${K}}@db/shop";\n`,
    });
    expect(everything).not.toContain(K);
    expect(warned.length).toBeGreaterThan(0);
  });
});

describe("Fallo 47: un literal dentro del hueco de una cadena interpolada", () => {
  it.each([
    'const password = `${process.env.P ?? "K"}`;',
    // El trozo fijo `pre-` ya se tapaba antes: va marcado.
    'const password = `«pre-»${flag ? "K" : other}`;',
    'setPassword(`${process.env.P ?? "K"}`);',
    'if (password === `${process.env.P ?? "K"}`) {}',
    "password = f\"{os.getenv('P') or 'K'}\"",
    "set_password(f\"{os.getenv('P') or 'K'}\")",
    "if password == f\"{os.getenv('P') or 'K'}\":",
    'var password = $"{cfg["Db"] ?? "K"}";',
    'SetPassword($"{cfg["Db"] ?? "K"}");',
    'if (password == $"{cfg["Db"] ?? "K"}") {}',
    "password = f\"{os.environ.get('P', 'K')}\"",
  ])("Fallo 47: %s", (line) => {
    hidden(key(line));
  });

  it.each([
    "const password = `${x}`;",
    'password = f"{user}"',
    "password = f\"{data['password']}\"",
    "const token = `${a} ${b}`;",
    'var password = $"{cfg["Db:Password"]}";',
    "password = f\"{os.getenv('DB_PASSWORD', '')}\"",
  ])("Fallo 47: %s no cambia", (line) => {
    kept(line);
  });

  it("Fallo 47: el zip no lleva la clave", async () => {
    const { everything } = await outputs({
      "src/a.ts": `export const password = \`\${process.env.P ?? "${K}"}\`;\n`,
      "b.py": `def connect(password=f"{os.getenv('P') or '${K}'}"):\n    pass\n`,
      "C.cs": `public class C { public const string Password = $"{Cfg["Db"] ?? "${K}"}"; }\n`,
    });
    expect(everything).not.toContain(K);
  });
});

describe("Fallo 48: el respaldo de una lectura cuyo nombre no es un literal", () => {
  it.each([
    'password = os.environ.get(ENV_VAR, "K")',
    'password = getattr(settings, name, "K")',
    'const password = configService.get<string>(Keys.DB, "K");',
    'var password = config.GetValue<string>(Keys.Db, "K");',
    'password = config.get(section, option, fallback="K")',
    'password = config.get("db", "pw", fallback="K")',
    'password = os.environ.get(ENV_VAR, fallback="K")',
    'password = kwargs.pop(field, "K")',
    'conn = os.environ.get(DB_PASSWORD_ENV_PASSWORD, "K")',
    'const conn = configService.get<string>(Keys.DB_PASSWORD, "K");',
    'var conn = config.GetValue<string>(Keys.DbPassword, "K");',
  ])("Fallo 48: %s", (line) => {
    hidden(key(line));
  });

  it.each([
    'password = request.form.get("password")',
    'password = get("password")',
    "password = os.environ.get(ENV_VAR)",
    'password = getattr(settings, name, "")',
    'const password = screen.getByRole(role, { name: "Submit" });',
  ])("Fallo 48: %s no cambia", (line) => {
    kept(line);
  });
});

describe("Fallo 49: la clave dentro de un tipo anotado", () => {
  it.each([
    'token: Annotated[str, Field(default="K")]',
    'token: Annotated[SecretStr, Field("K")]',
    'def f(api_key: Annotated[str, Field(default="K")]):',
    'password: typing.Annotated[str, Field(min_length=3, default="K")]',
    'secret: Optional[Annotated[str, Field("K")]]',
  ])("Fallo 49: %s", (line) => {
    hidden(key(line));
  });

  it.each([
    'token: Annotated[str, Header(alias="X-Token")]',
    'password: Annotated[str, Field(description="The password")]',
    'password: Annotated[str, "password"]',
  ])("Fallo 49: %s no cambia", (line) => {
    kept(line);
  });

  it("Fallo 49: tampoco en la firma ni en los tipos del zip", async () => {
    const { everything } = await outputs({
      "a.py": [
        "class Settings:",
        `    token: Annotated[str, Field(default="${K}")]`,
        "",
        `def f(api_key: Annotated[SecretStr, Field("${K}")]):`,
        "    pass",
        "",
      ].join("\n"),
    });
    expect(everything).not.toContain(K);
  });
});

describe("Fallo 52: `{{` en una plantilla con un valor por defecto", () => {
  it.each([
    "password: \"{{ db | default('K') }}\"",
    "password: \"{{ db_password | default('K', true) }}\"",
    'password: {{ .Values.db.password | default "K" | quote }}',
    'password: {{ default "K" .Values.pw | quote }}',
    "password: ${{ secrets.DB || 'K' }}",
    'password: {{ "K" | b64enc }}',
    "dsn: \"{{ db_password | default('K') }}\"",
    'password = "ab{{K"',
  ])("Fallo 52: %s", (line) => {
    hidden(key(line).replace("ab{{«", "«ab{{"));
  });

  it.each([
    'password: "{{ db_password }}"',
    "password: {{ .Values.password }}",
    "password: \"{{ lookup('env', 'DB_PASSWORD') }}\"",
    'password: {{ required "A password is needed" .Values.pw }}',
    "password: \"{{ db | default('') }}\"",
    "region: \"{{ r | default('eu-west-1') }}\"",
  ])("Fallo 52: %s no cambia", (line) => {
    kept(line);
  });
});

describe("Fallo 61: un valor por defecto que es un nombre no es una clave", () => {
  it.each([
    ["a.py", "def f(token=sentinel):\n    pass\n"],
    ["a.py", "def f(\n    token=sentinel\n):\n    pass\n"],
    ["a.py", "def f(\n    password=hunter2,\n    token=sentinel\n) -> None:\n    pass\n"],
    ["a.ts", "export function f({\n  token = sentinel\n}: Options) {}\n"],
    [
      "a.cs",
      "public class C { public void F(CancellationToken cancellationToken = default) {} }\n",
    ],
    [
      "a.cs",
      "public class C {\n  public void F(\n    CancellationToken cancellationToken = default\n  ) {}\n}\n",
    ],
  ])("Fallo 61: %s, %j", async (path, source) => {
    const { model, warned, everything } = await outputs({ [path]: source });
    expect(warned).toEqual([]);
    expect(everything).not.toContain("***");
    const defaults = model.symbols.flatMap(
      ({ callable }) => callable?.parameters.map(({ defaultValue }) => defaultValue) ?? [],
    );
    expect(JSON.stringify(defaults)).not.toContain("*");
  });

  it("Fallo 61: un literal sigue tapado", async () => {
    const { everything, warned } = await outputs({
      "a.py": 'def f(password = "abc123x"):\n    pass\n',
    });
    expect(everything).not.toContain("abc123x");
    expect(warned).toHaveLength(1);
  });
});

describe("Fallo 115: el valor por defecto de una opción declarada", () => {
  it.each([
    '@click.option("--password", default="K")',
    '@click.option("-p", "--db-password", default="K", help="Database password")',
    '@click.option("--pw", "password", default="K")',
    'parser.add_argument("--password", default="K")',
    'parser.add_argument("--api-key", dest="api_key", default="K")',
    'program.option("--password <v>", "Database password", "K");',
    'program.requiredOption("-p, --password <password>", "Database password", "K");',
    'program.addOption(new Option("--token <t>", "Access").default("K"));',
    'yargs.option("password", { default: "K" });',
    'yargs.option("api-key", { type: "string", default: "K" });',
    'var o = new Option<string>("--password", () => "K", "Database password");',
    'password: str = typer.Option("K", "--password")',
    'program.argument("<password>", "The password to hash", "K");',
    'var o = new Option<string>(aliases: new[]{"--password"}, getDefaultValue: () => "K");',
  ])("Fallo 115: %s", (line) => {
    hidden(key(line));
  });

  it.each([
    'program.option("--password", "Database password");',
    'program.option("--password <v>", "Database password");',
    'parser.add_argument("--password", help="Database password")',
    'parser.add_argument("--password", default=None, metavar="PASSWORD")',
    '@click.option("--password", default="", envvar="DB_PASSWORD")',
    'yargs.option("password", { type: "string", describe: "Database password" });',
    'parser.add_argument("--port", default="8080")',
    'parser.add_argument("--password-file", default="secrets.txt")',
    'program.argument("<password>", "The password to hash");',
  ])("Fallo 115: %s no cambia", (line) => {
    kept(line);
  });

  it("Fallo 115: ni en la ficha ni en el zip", async () => {
    const { everything } = await outputs({
      "a.py": `@click.option("--password", default="${K}")\ndef main(password):\n    pass\n`,
    });
    expect(everything).not.toContain(K);
  });
});

describe("Fallo 21: la clave como argumento, aunque no vaya sola", () => {
  it.each([
    'headers.set("x-api-key", "K1a" + "K2b");',
    'headers.set("x-api-key", process.env.P ?? "K");',
    'headers.set("x-api-key", flag ? "K" : other);',
    'headers.set("x-api-key", "K".trim());',
    'form.append("password", value || "K");',
    'headers.set("x-api-key", value or "K")',
    'headers.Add("x-api-key", value ?? "K");',
    'setPassword("K1a" + "K2b");',
    'setPassword(process.env.P ?? "K");',
    'setPassword(flag ? "K" : other);',
    'setPassword("K".trim());',
    'set_password(value or "K")',
    'set_password(user, "K" if debug else None)',
    'SetPassword(value ?? "K");',
    'client.setApiKey(\n  process.env.P || "K",\n);',
  ])("Fallo 21: %s", (line) => {
    hidden(
      line.includes("K1a") ? line.replace("K1a", "«Xk9qLm»").replace("K2b", "«2vRt8w»") : key(line),
    );
  });

  it.each([
    'headers.set("x-api-key", process.env.API_KEY || "");',
    'headers.set("Authorization-Token", "Bearer " + token);',
    'storage.setItem("token", "user-" + user.id);',
    'setPassword(user.password || "");',
    'setToken(response.data["access_token"]);',
    't("password", flag ? "Confirm" : "Contraseña");',
    'form.append("password", value || "password");',
  ])("Fallo 21: %s no cambia", (line) => {
    kept(line);
  });
});

describe("Fallo 113: la clave comparada como respaldo o como rama", () => {
  it.each([
    'if (password === (process.env.X || "K")) {}',
    'if (password === (dev ? "K" : other)) {}',
    'if ((process.env.X ?? "K") !== password) {}',
    'if password == (os.getenv("X") or "K"):',
    'if password == ("K" if dev else other):',
    'if password == os.environ.get("X", "K"):',
    'if (password == (Environment.GetEnvironmentVariable("X") ?? "K")) {}',
    'if (password.Equals(value ?? "K")) {}',
    'if (string.Equals(password, value ?? "K")) {}',
  ])("Fallo 113: %s", (line) => {
    hidden(key(line));
  });

  it.each([
    'if (password === (x || "")) {}',
    "if (password === (confirm || other)) {}",
    'if password == other or "K":',
    'if (token === (kind || "identifier")) {}',
  ])("Fallo 113: %s no cambia", (line) => {
    kept(line.replace("K", "abc123x"));
  });
});

describe("Fallo 116: la dirección de una petición no es la ruta de un endpoint", () => {
  it.each([
    `requests.get("${URL}/x?api_key=K")`,
    `axios.get("${URL}/x?api_key=K&page=2");`,
    `axios.post("${URL}/x?token=K", body);`,
    'axios.get("/x?token=K");',
    'requests.get("//a.test/x?token=K")',
  ])("Fallo 116: %s, en `hideSecrets`", (line) => {
    const code = line.replace("K", K);
    expect(hideSecrets(code)).not.toContain(K);
    expect(hideSecrets(code)).toHaveLength(code.length);
  });

  it.each(['app.get("/x?token=K")', 'router.post("/x?api_key=K", handler);', '@Get("x?token=K")'])(
    "Fallo 116: %s no cambia en `hideSecrets`",
    (line) => {
      const code = line.replace("K", K);
      expect(hideSecrets(code)).toBe(code);
    },
  );
});

describe("Fallo 117: un respaldo vacío y otro detrás", () => {
  it.each([
    'conn = os.environ.get("DB_PASSWORD", "") or "K"',
    'const conn = get("DB_PASSWORD", "") || "K";',
    'const conn = get("DB_PASSWORD", "") ?? "K";',
    'conn = os.getenv("DB_PASSWORD", None) or "K"',
    'conn = os.getenv("DB_PASSWORD") or "" or "K"',
    'const conn = process.env.DB_PASSWORD || "" || "K";',
    'var conn = Environment.GetEnvironmentVariable("DB_PASSWORD") ?? "" ?? "K";',
  ])("Fallo 117: %s", (line) => {
    hidden(key(line));
  });
});

describe("Fallo 118: un método sobre la clave comparada", () => {
  it.each([
    'if (Request.Headers["X-Api-Key"].FirstOrDefault() != "K") {}',
    'if ("K" != Request.Headers["X-Api-Key"].FirstOrDefault()) {}',
    'if password.encode() == b"K":',
    'if password.encode("utf-8") == b"K":',
    'if (password.normalize() === "K") {}',
    'if (secret.ToLowerInvariant() == "K") {}',
    'if (headers["x-api-key"].First().Value == "K") {}',
    'if (password.valueOf() === "K") {}',
  ])("Fallo 118: %s", (line) => {
    hidden(key(line));
  });

  it.each([
    "if (password.length === 12) {}",
    'if (password.getStrength() === "weak") {}',
    'if (password.GetType() == "string") {}',
    'if (token.split(".").length === 3) {}',
  ])("Fallo 118: %s no cambia", (line) => {
    kept(line);
  });
});

describe("Fallo 171: el respaldo de una variable de entorno leída con punto", () => {
  it.each([
    'connect(dsn = process.env.DB_PASSWORD || "K");',
    'export function connect(dsn = process.env.DB_PASSWORD ?? "K") {}',
    'export function connect(dsn = env.DB_PASSWORD || "K") {}',
    'export const p = process.env.DB_PASSWORD || "K";',
    'export const p = process.env["DB_PASSWORD"] || "K";',
    'export const o = { dsn: process.env.API_KEY ?? "K" };',
    'export class S { @Use(process.env.JWT_SECRET || "K") m() {} }',
    'export const p = config.apiKey || "K";',
    'export const p = (process.env.DB_PASSWORD as string) || "K";',
    'export const p = process.env.DB_PASSWORD!?.trim() || "K";',
    'export const p = process.env.DB_PASSWORD ||\n  "K";',
    'export const p = process.env.DB_PASSWORD ? process.env.DB_PASSWORD : "K";',
    'p = os.environ.DB_PASSWORD or "K"',
    'p = settings.DB_PASSWORD or "K"',
    'def connect(dsn=os.getenv("DB_PASSWORD") or "K"):',
    'p = os.environ["DB_PASSWORD"] if "DB_PASSWORD" in os.environ else "K"',
    'string p = settings.DbPassword ?? "K";',
    'public void Connect(string dsn = Env("DB_PASSWORD") ?? "K") {}',
  ])("Fallo 171: %s", (line) => {
    hidden(key(line));
  });

  it.each([
    "const a = process.env.X;",
    'const p = process.env.DB_PASSWORD || "";',
    'const port = process.env.PORT || "3000";',
    'const u = process.env.TOKEN_URL || "https://a.test/token";',
    'const e = errors.password || "Contraseña";',
    'const e = errors.password || "Invalid";',
    'const e = errors.password || "Wrong password";',
    'const c = process.env.DB_PASSWORD && "configured";',
    'const icon = isSecret ? "visibility_off" : "visibility";',
    'const icon = "lock" if is_secret else "lock-open"',
    "throw new Error(\"Enter your password or 'skip'\");",
    "// Type your password or 'skip' to go on",
  ])("Fallo 171: %s no cambia", (line) => {
    kept(line);
  });

  it("Fallo 171: el zip no lleva la clave y el aviso la cuenta", async () => {
    const { everything, warned } = await outputs({
      "src/a.ts": `export function connect(dsn = process.env.DB_PASSWORD || "${K}") {}\n`,
      "src/b.ts": `export class S {\n  @Use(process.env.JWT_SECRET ?? "${K}")\n  m() {}\n}\n`,
      "c.py": `def connect(dsn=os.environ.DB_PASSWORD or "${K}"):\n    pass\n`,
    });
    expect(everything).not.toContain(K);
    expect(warned).toHaveLength(3);
  });
});

describe("Fallo 172: el valor por defecto en el decorador de un campo de clave", () => {
  it.each([
    '@Column({ default: "K" }) password: string;',
    '@Column({ type: "text", default: "K" })\n  @IsString()\n  apiKey?: string;',
    '[DefaultValue("K")] public string Password { get; set; }',
    '[DefaultValue("K")]\n  [JsonIgnore]\n  public string? ApiKey { get; set; }',
    '@Prop({ defaultValue: "K" }) readonly secret: string;',
    'public record U([property: DefaultValue("K")] string Password);',
  ])("Fallo 172: %s", (line) => {
    hidden(key(line));
  });

  it.each([
    '@Column({ default: "Xk9qLm2v" }) title: string;',
    '[DefaultValue("Xk9qLm2v")] public string Title { get; set; }',
    '@Column({ name: "password_hash", type: "varchar" }) password: string;',
    '@Column({ default: "" }) password: string;',
  ])("Fallo 172: %s no cambia", (line) => {
    kept(line);
  });

  it("Fallo 172: tapadas en el modelo", async () => {
    const { everything, warned } = await outputs({
      "src/a.ts": `export class User {\n  @Column({ default: "${K}" })\n  password: string;\n}\n`,
      "B.cs": `public class B {\n  [DefaultValue("${K}")]\n  public string Password { get; set; }\n}\n`,
    });
    expect(everything).not.toContain(K);
    expect(warned).toHaveLength(2);
  });
});
