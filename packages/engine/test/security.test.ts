// R19 a R24 y R26 de la 1.5. Las claves falsas se montan por trozos: enteras, GitHub puede
// bloquear el push.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { redactDoc, redactSecrets, redactSymbol } from "../src";
import { extract, find } from "./adapter-helpers";
import { fastest, SECRETS_LIMIT, SECRETS_TIMEOUT } from "./timing";

const chars = "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2Yz3";
const take = (length: number) => chars.repeat(Math.ceil(length / chars.length)).slice(0, length);
const hex = (length: number) => "0a1b2c3d4e5f6789".repeat(8).slice(0, length);

const KEYS: [string, string][] = [
  ["AWS", "AKIA" + "IOSFODNN7EXAMPL2"],
  ["GitHub", `ghp_${take(36)}`],
  ["GitHub fino", `github_pat_${take(22)}_${take(59)}`],
  ["GitLab", `glpat-${take(20)}`],
  ["Slack", `xoxb-123456789012-${take(24)}`],
  ["Stripe", `sk_live_${take(24)}`],
  ["webhook de Stripe", `whsec_${take(32)}`],
  ["OpenAI", `sk-proj-${take(48)}`],
  ["Anthropic", `sk-ant-api03-${take(80)}`],
  ["Google", `AIza${take(35)}`],
  ["OAuth de Google", `GOCSPX-${take(28)}`],
  ["npm", `npm_${take(36)}`],
  ["PyPI", `pypi-AgEIcHlwaS5vcmc${take(60)}`],
  ["SendGrid", `SG.${take(22)}.${take(43)}`],
  ["DigitalOcean", `dop_v1_${hex(64)}`],
  ["Shopify", `shpat_${hex(32)}`],
  ["Telegram", `123456789:AA${take(33)}`],
  ["JWT", `eyJ${take(20)}.eyJ${take(30)}.${take(43)}`],
];

describe("R19: claves con formato conocido", () => {
  it.each(KEYS)("%s", (_, key) => {
    expect(redactSecrets(`antes "${key}" después`)).toEqual({
      text: 'antes "***" después',
      count: 1,
    });
  });

  it("`Bearer` conserva la palabra", () => {
    const header = `Authorization: Bearer ${take(40)}`;
    expect(redactSecrets(header).text).toBe("Authorization: Bearer ***");
  });

  it("una clave privada PEM, línea a línea", () => {
    const begin = "-----BEGIN RSA " + "PRIVATE KEY-----";
    const end = "-----END RSA " + "PRIVATE KEY-----";
    const source = `const k = \`${begin}\r\n${take(64)}\r\n${take(12)}\r\n${end}\`;`;
    expect(redactSecrets(source)).toEqual({
      text: `const k = \`${begin}\r\n***\r\n***\r\n${end}\`;`,
      count: 1,
    });
  });

  it("una clave PEM en una sola línea con `\\n` escritos", () => {
    const begin = "-----BEGIN " + "PRIVATE KEY-----";
    const end = "-----END " + "PRIVATE KEY-----";
    expect(redactSecrets(`"${begin}\\n${take(64)}\\n${end}\\n"`).text).toBe(
      `"${begin}\\n***\\n${end}\\n"`,
    );
  });

  it("sin línea final, tapada hasta el final del texto", () => {
    const begin = "-----BEGIN OPENSSH " + "PRIVATE KEY-----";
    expect(redactSecrets(`${begin}\n${take(70)}\n${take(70)}\nab==`)).toEqual({
      text: `${begin}\n***\n***\n***`,
      count: 1,
    });
  });

  it("la marca sola, en una cadena, no tapa lo que sigue", () => {
    const source = `if (key.includes("-----BEGIN ${"PRIVATE KEY"}-----")) {\n  return key;\n}`;
    expect(redactSecrets(source)).toEqual({ text: source, count: 0 });
  });
});

describe("R20: solo la parte secreta", () => {
  it.each([
    ["postgres://app:s3cr3t@localhost:5432/db", "postgres://app:***@localhost:5432/db"],
    ["redis://:p4ss@cache:6379", "redis://:***@cache:6379"],
    ["mongodb+srv://u:p%40ss@host/db?x=1", "mongodb+srv://u:***@host/db?x=1"],
    ["https://user:a@b@host/x", "https://user:***@host/x"],
    [
      `DefaultEndpointsProtocol=https;AccountName=x;AccountKey=${take(44)}==;Suffix=y`,
      "DefaultEndpointsProtocol=https;AccountName=x;AccountKey=***;Suffix=y",
    ],
    ['"Server=db;User Id=sa;Password=Pa55w0rd;"', '"Server=db;User Id=sa;Password=***;"'],
    [
      `https://hooks.slack.com/services/T00000000/B00000000/${take(24)}`,
      "https://hooks.slack.com/services/***",
    ],
  ])("%s", (text, expected) => {
    expect(redactSecrets(text)).toEqual({ text: expected, count: 1 });
  });
});

describe("R21: texto fijo asignado a un nombre secreto", () => {
  it.each([
    ['const password = "hunter2!";', 'const password = "***";'],
    ["DB_PASSWD=hunter2", "DB_PASSWD=***"],
    ["export API_TOKEN=abc123def", "export API_TOKEN=***"],
    ['apiKey: "0123456789abcdef"', 'apiKey: "***"'],
    ["client-secret: s3cr3t-v4lue", "client-secret: ***"],
    ['  "client_secret": "abc123"', '  "client_secret": "***"'],
    ["password: hunter", "password: ***"],
    ["const token: string = 'abc123';", "const token: string = '***';"],
    ['process.env["API_KEY"] = "abc123";', 'process.env["API_KEY"] = "***";'],
    ["SECRET_KEY = `abc123xyz`", "SECRET_KEY = `***`"],
    ['aws_secret_access_key = "wJalrXUtnFEMI/K7MDENG"', 'aws_secret_access_key = "***"'],
    ['login(password="pa55")', 'login(password="***")'],
    ['x = { csrfToken: "9f8e7d" }', 'x = { csrfToken: "***" }'],
  ])("%s", (text, expected) => {
    expect(redactSecrets(text)).toEqual({ text: expected, count: 1 });
  });
});

describe("R22: lo que no es un secreto", () => {
  it.each([
    "const password = process.env.DB_PASSWORD;",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: es el texto que se comprueba.
    "password: ${DB_PASSWORD}",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: es el texto que se comprueba.
    'token: "${TOKEN}"',
    'apiKey = "<tu-clave>"',
    'password = "changeme"',
    'const secret = "no se comparte con nadie";',
    "password: string;",
    "  token: string | null",
    "function f(password: string) {}",
    'const tokenType = "bearer";',
    `const commit = "${hex(40)}";`,
    `token: "550e8400-${"e29b"}-41d4-a716-446655440000"`,
    'secret: "/etc/keys/app.pem"',
    'type Token = "access" | "refresh";',
    'const passwordField = "password";',
    'const TOKEN = "auth_token";',
    '{ password: "auth.errors.password" }',
    "const token = getToken();",
    "  token: accessToken",
    "  password: z.string().min(8),",
    "password = $1",
    "password: <your password>",
    "API_KEY=",
    "API_KEY=your-api-key",
    'password = ""',
    'if (token === "(") {',
    "Bearer YOUR_TOKEN_HERE",
    "// Usa Bearer authentication",
    ".sk-fading-circle-animation-wrapper {}",
    "task-manager-for-the-whole-team-1",
    "npm_config_user_agent",
    "http://localhost:3000/a:b@c",
    "git@github.com:org/repo.git",
  ])("%s", (text) => {
    expect(redactSecrets(text)).toEqual({ text, count: 0 });
  });

  it("`***` no cambia ni se cuenta", () => {
    expect(redactSecrets('password = "***"')).toEqual({ text: 'password = "***"', count: 0 });
  });
});

describe("R23: lo demás queda igual", () => {
  const secret = fc.constantFrom(...KEYS.map(([, key]) => key), 'password = "abc123"');
  const piece = fc.oneof(
    secret,
    fc.constantFrom(" ", "\n", "\r\n", "\uFEFF", "🙂", '"', "'", ";", "=", ":", "@", "://", "*"),
    fc.constantFrom("password", "token", "Bearer ", "-----BEGIN PRIVATE KEY-----", "eyJ", "sk-"),
    fc.string({ maxLength: 8 }),
  );

  it("el número de líneas no cambia, y tapar dos veces es como una", async () => {
    await fc.assert(
      fc.property(fc.array(piece, { maxLength: 20 }), (pieces) => {
        const text = pieces.join("");
        const once = redactSecrets(text);
        expect(once.text.split("\n")).toHaveLength(text.split("\n").length);
        expect(redactSecrets(once.text)).toEqual({ text: once.text, count: 0 });
        if (once.count === 0) expect(once.text).toBe(text);
      }),
      { numRuns: 500 },
    );
  });

  it("lo de alrededor no cambia, ni el BOM, ni CRLF, ni los emoji", async () => {
    const around = fc.stringMatching(/^[ \n\r.,()🙂é\uFEFF]{0,10}$/u);
    await fc.assert(
      fc.property(around, secret, around, (before, key, after) => {
        const { text, count } = redactSecrets(`${before} ${key} ${after}`);
        const expected = key.startsWith("password") ? 'password = "***"' : "***";
        expect(text).toBe(`${before} ${expected} ${after}`);
        expect(count).toBe(1);
      }),
    );
  });
});

describe("R24: símbolos y comentarios", () => {
  const key = `ghp_${take(36)}`;

  it("firma, decoradores, tipos, valores por defecto y comentario, sin tocar el original", async () => {
    const source = `/** Usa ${key}. @param a ${key} @returns ${key} @deprecated ${key} */
@auth("${key}")
export class C {
  /** Entra. */
  login(password = "hunter2!", kind: "${key}" = x): "${key}" { return x; }
}`;
    const result = await extract(source);
    // `hashText` no es del modelo: solo sirve para resumir el código.
    const symbols = ["C", "C.login"].map((name) => {
      const { hashText, ...symbol } = find(result, name);
      return symbol;
    });
    const before = JSON.stringify(symbols);
    const [type, method] = symbols.map((symbol) => redactSymbol(symbol));
    expect(JSON.stringify(symbols)).toBe(before);
    expect(JSON.stringify([type?.value, method?.value])).not.toContain(key);
    expect(JSON.stringify(method?.value)).not.toContain("hunter2");
    expect(method?.value.callable?.parameters[0]?.defaultValue).toBe('"***"');
    expect(type?.count).toBeGreaterThanOrEqual(5);
    expect(method?.value.name).toBe("login");
  });

  it("sin secretos devuelve lo mismo y cuenta 0", async () => {
    const symbol = find(await extract("/** Suma. */\nexport function add(a: number) {}"), "add");
    expect(redactSymbol(symbol)).toEqual({ value: symbol, count: 0 });
  });

  it("`redactDoc`", () => {
    const doc = {
      format: "jsdoc" as const,
      summary: key,
      description: key,
      params: [{ name: "a", text: key }],
      returns: key,
      throws: [{ type: "Error", text: key }],
      examples: [key],
      deprecated: key,
      tags: [{ name: "see", text: key }],
      span: {
        startLine: 1,
        startColumn: 0,
        endLine: 1,
        endColumn: 1,
        startOffset: 0,
        endOffset: 1,
      },
    };
    const { value, count } = redactDoc(doc);
    expect(count).toBe(8);
    expect(JSON.stringify(value)).not.toContain(key);
    expect(doc.summary).toBe(key);
  });
});

const MB = 1_048_576;
const fill = (unit: string) => unit.repeat(Math.floor(MB / unit.length));

describe("R26: 1 MB en menos de 1 s", () => {
  it.each([
    ["eyJ", fill("eyJ")],
    ["eyJ.", fill("eyJa.")],
    ["una ristra de base64", "a".repeat(MB)],
    ["sk-", fill("sk-")],
    ["esquemas de URL", fill("a://:")],
    ["URL sin arroba", fill("://a:b")],
    ["una URL enorme", `http://u:${"p".repeat(MB)}`],
    ["nombres secretos", fill("password")],
    ["asignaciones sin cerrar", fill('password="')],
    ["asignaciones en una línea", fill("token: ")],
    ["comillas escapadas", `token="${fill("\\")}`],
    ["muchos valores", fill('token="a1b2c3d4" ')],
    ["espacios detrás de un nombre", `password${" ".repeat(MB)}x`],
    ["cabeceras PEM", fill("-----BEGIN PRIVATE KEY-----\n")],
    ["guiones", "-".repeat(MB)],
    ["dos puntos", fill("123456789:")],
    ["Bearer", fill("Bearer ")],
    ["SG.", fill("SG.")],
    ["AccountKey", fill("AccountKey=")],
    ["claves seguidas", fill("AKIA" + "IOSFODNN7EXAMPL2 ")],
    ["claves pegadas", fill("AKIA" + "IOSFODNN7EXAMPL2")],
    ["líneas en blanco", fill("\n")],
    ["respaldos", fill('password = a.b || "')],
    ["respaldos sin valor", fill("password = a.a.a.a.a.a.a.a || ")],
    ["cadenas `clave=valor` sin cerrar", fill('"token=')],
    ["valores en la línea de abajo", fill("password:\n")],
    ["cadenas de conexión", fill(";password=")],
    ["cuentas", fill("max_token: 1 ")],
    ["usuarios con arroba", fill("://a@b:c#d")],
    ["anotaciones sin valor", fill("password: str = ")],
    ["anotaciones abiertas", fill("password: Optional[")],
    ["anotaciones enormes", fill("password: a[b[c]] | a[b[c]] | ")],
    ["llamadas sin cadena", fill("password = Column(String(50), ")],
    ["llamadas abiertas", fill("password = a(a(a(a(a(")],
    ["paréntesis", fill("password = (")],
    ["comillas triples", fill('password = """')],
    ["argumentos", fill('"password", ')],
    ["lectores", fill('get("token", default=')],
    ["respaldos con or", fill('password = os.getenv("A", "B") or ')],
    ["cadenas seguidas", `password = (${fill('"a1b2c3d4" ')}`],
  ])("%s", { timeout: SECRETS_TIMEOUT }, (_, text) => {
    expect(fastest(() => redactSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
  });
});

describe("R22: referencias y cuentas, no secretos", () => {
  it.each([
    "api_key=settings.api_key",
    "    api_key=settings.api_key",
    "token=self.token",
    "password = user_input",
    "max_token: 4096",
    '"max_token": 4096,',
    "max_token = 4096",
  ])("%j", (text) => {
    expect(redactSecrets(text)).toEqual({ text, count: 0 });
  });

  it("un número sigue siendo una contraseña", () => {
    expect(redactSecrets("password: 123456").text).toBe("password: ***");
  });
});

describe("R19 y R20: contraseñas con signos y claves tras un salto escrito", () => {
  const key = `ghp_${take(36)}`;

  it.each([
    ["postgres://u:pa#ss1@h/db", "postgres://u:***@h/db"],
    ["postgres://u:pa?ss1@h/db", "postgres://u:***@h/db"],
    ["postgres://admin@srv:S3cret1@host/db", "postgres://admin@srv:***@host/db"],
    [`"línea\\n${key}"`, '"línea\\n***"'],
    [`"a\\t${key}\\r\\n"`, '"a\\t***\\r\\n"'],
  ])("%s", (text, expected) => {
    expect(redactSecrets(text)).toEqual({ text: expected, count: 1 });
  });

  it("un puerto seguido de una consulta con `@` no es una contraseña", () => {
    const text = "http://localhost:8080?email=a@b.com";
    expect(redactSecrets(text)).toEqual({ text, count: 0 });
  });
});

// Como lo escribe Python, y en parte también TypeScript. Cada línea lleva una sola clave.
describe("R21: anotaciones, prefijos, comillas triples y valores de respaldo", () => {
  it.each([
    ['password: str | None = "hunter2!"', 'password: str | None = "***"'],
    ['password: str|None="hunter2!"', 'password: str|None="***"'],
    ['token: Optional[str] = "abc123xyz"', 'token: Optional[str] = "***"'],
    ['token: Union[str, None] = "abc123xyz"', 'token: Union[str, None] = "***"'],
    ['API_KEY: Final = "abc123xyz"', 'API_KEY: Final = "***"'],
    ['API_KEY: t.Final[str] = "abc123xyz"', 'API_KEY: t.Final[str] = "***"'],
    ['password: "str | None" = "hunter2!"', 'password: "str | None" = "***"'],
    [
      'password: Annotated[str, Field(min_length=8)] = "hunter2!"',
      'password: Annotated[str, Field(min_length=8)] = "***"',
    ],
    ["SECRET_KEY = b'abc123xyz'", "SECRET_KEY = b'***'"],
    ['password = r"hunter2!"', 'password = r"***"'],
    ['token = Rb"abc123xyz"', 'token = Rb"***"'],
    ['password = f"hunter2!"', 'password = f"***"'],
    ['password: bytes = b"hunter2!"', 'password: bytes = b"***"'],
    ['password = """hunter2!"""', 'password = """***"""'],
    ["password = '''hunter2!'''", "password = '''***'''"],
    ['password = """\\\nhunter2!\n"""', 'password = """\\\n***\n"""'],
    ['password = ("hunter2!")', 'password = ("***")'],
    ['password = (\n    "hunter2!"\n)', 'password = (\n    "***"\n)'],
    ['password =\n    b"hunter2!"', 'password =\n    b"***"'],
    ['os.getenv("API_KEY", "abc123xyz")', 'os.getenv("API_KEY", "***")'],
    ['os.environ.get("SECRET_KEY", "abc123xyz")', 'os.environ.get("SECRET_KEY", "***")'],
    [
      "os.environ.setdefault('SECRET_KEY', 'abc123xyz')",
      "os.environ.setdefault('SECRET_KEY', '***')",
    ],
    [
      'os.getenv(\n    "API_KEY",\n    "abc123xyz",\n)',
      'os.getenv(\n    "API_KEY",\n    "***",\n)',
    ],
    ['os.getenv("TOKEN") or "abc123xyz"', 'os.getenv("TOKEN") or "***"'],
    ['os.environ["TOKEN"] or "abc123xyz"', 'os.environ["TOKEN"] or "***"'],
    ['os.environ.get("TOKEN") or b"abc123xyz"', 'os.environ.get("TOKEN") or b"***"'],
    ['env.str("API_KEY", default="abc123xyz")', 'env.str("API_KEY", default="***")'],
    ['config("SECRET_KEY", default="abc123xyz")', 'config("SECRET_KEY", default="***")'],
    ['getattr(settings, "SECRET_KEY", "abc123xyz")', 'getattr(settings, "SECRET_KEY", "***")'],
    [
      'SECRET_KEY = os.getenv("DJANGO_KEY", "abc123xyz")',
      'SECRET_KEY = os.getenv("DJANGO_KEY", "***")',
    ],
    ['password = os.getenv("PASS") or "hunter2!"', 'password = os.getenv("PASS") or "***"'],
    [
      'password: str = os.getenv("A", None) or "hunter2!"',
      'password: str = os.getenv("A", None) or "***"',
    ],
    ['password: str = Field("hunter2!")', 'password: str = Field("***")'],
    ['password = Field(..., default="hunter2!")', 'password = Field(..., default="***")'],
    [
      'password = Column(String(50), default="hunter2!")',
      'password = Column(String(50), default="***")',
    ],
    ['password: SecretStr = SecretStr("hunter2!")', 'password: SecretStr = SecretStr("***")'],
    ['def f(password: str = "hunter2!"):', 'def f(password: str = "***"):'],
  ])("%j", (text, expected) => {
    expect(redactSecrets(text)).toEqual({ text: expected, count: 1 });
  });

  it("una clave partida en varias cadenas, entera", () => {
    const { text } = redactSecrets('password = (\n    "hunter2!"\n    b"more123"\n)');
    expect(text).toBe('password = (\n    "***"\n    b"***"\n)');
  });

  it("o sumada con `+`, también con lo que va delante", () => {
    const { text } = redactSecrets('password = "hunter2!" + "more123" + suffix + "x=1"');
    expect(text).toBe('password = "***" + "***" + suffix + "x=1"');
  });

  it("y la cadena de la línea siguiente, que es un docstring, se queda", () => {
    const { text } = redactSecrets('password = "hunter2!"\n"""Doc123."""');
    expect(text).toBe('password = "***"\n"""Doc123."""');
  });
});

describe("R22: lo que se le parece y no es un secreto", () => {
  it.each([
    "password: str = user_input",
    "password: str = None",
    "token: Optional[str] = None",
    "password: str = Field(min_length=8)",
    'password: str = Field(..., alias="password")',
    'password: str = prompt("Password:")',
    'password = input("Enter password: ")',
    'os.getenv("PASSWORD", "")',
    'os.getenv("API_KEY")',
    'os.getenv("API_KEY") or None',
    'request.args.get("token", "")',
    'data.get("password", "Password")',
    'password = """"""',
    'token = f"{prefix}:{suffix}"',
    "const password: Password = createPassword();",
    'const token = z.string().default("x");',
    'const token = map.get("token", defaultValue);',
    'const password = t("password", "Contraseña");',
    'type Props = { token: ("access" | "refresh") };',
  ])("%j", (text) => {
    expect(redactSecrets(text)).toEqual({ text, count: 0 });
  });
});
