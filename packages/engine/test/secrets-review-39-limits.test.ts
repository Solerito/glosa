// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// Lo que el probador ha intentado romper del lote 1 de la 3.9 (tapado de claves). Cada prueba lleva
// el número de la fila de `docs/specs/fase-3/3.9-repaso.md`. Las claves son falsas y van partidas.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { newWalk, skipBlank } from "../src/security/literals";
import { hideSecrets, redactCode } from "../src/security/redact";
import { expectDoor, hidden, K, kept, key, outputs } from "./secrets-review-helpers";
import { fastest, SECRETS_LIMIT, SECRETS_TIMEOUT } from "./timing";

const LONG = K + K;
/** Con la forma de las claves secretas de AWS que empiezan por `/`, con un solo grupo de cifras. */
const SLASHED = ["/wJalrXUtnFEMI", "/K7MDENG", "/bPxRfiCYzzKEY"].join("");
const PEM = (edge: string) => `-----${edge} RSA ${"PRIVATE"} KEY-----`;

describe("Fallo 20: en un texto enorme con muchas claves", () => {
  // Con más de 100.000 caracteres cambiados, las líneas no se vuelven a leer.
  const V = ["Verano", "2024!"].join("");
  const filler = 'password = "Abc12345x"\n'.repeat(6_000);
  const text = `passwords:\n- ${V}--password="x ${V}`;

  it("Fallo 20: la primera clave no queda a la vista", () => {
    expect(redactSecrets(text).text).not.toContain(V);
    expect(redactSecrets(filler + text).text).not.toContain(V);
  });

  it("Fallo 20: tapar dos veces es como una", () => {
    const once = redactSecrets(filler + text).text;
    expect(redactSecrets(once).count).toBe(0);
  });
});

describe("Fallo 50: una clave que empieza por `/`", () => {
  it("Fallo 50: con un solo grupo de cifras y su nombre delante", () => {
    expect(redactSecrets(`aws_secret_access_key=${SLASHED}`).text).not.toContain(SLASHED);
  });
});

describe("Fallo 99: dos veces `Bearer` seguidas", () => {
  // Con el mínimo de 4, la primera coincidencia se lleva el segundo `Bearer` (se tapaba antes).
  it("Fallo 99: el texto tras el segundo se tapa", () => {
    expect(redactSecrets(`Authorization: Bearer Bearer ${LONG}`).text).not.toContain(LONG);
  });
});

describe("Fallo 63: la excepción de la llamada entre acentos graves", () => {
  // No son llamadas hechas de palabras: llevan cifras de argumento, o un `!`. La 3.6 las tapaba.
  it.each(["// password=`Summer(2024)`", "# password=`Winter(2025)`", "// pwd=`hunter2!()`"])(
    "Fallo 63: %s sigue tapada",
    (line) => {
      expect(redactSecrets(line).text).toContain("***");
    },
  );
});

describe("Fallo 58: una clave privada montada con llamadas encadenadas", () => {
  it("Fallo 58: en `.AppendLine(…)` al empezar la línea, ninguna línea a la vista", () => {
    const body = ["MIIEowIBAAKCAQEA7Kq9Lm2v", "Rt8wXk9qLm2vRt8w"].join("");
    const source = [
      "var k = new StringBuilder()",
      `    .AppendLine("${PEM("BEGIN")}")`,
      `    .AppendLine("${body}")`,
      `    .AppendLine("${K}==")`,
      `    .AppendLine("${PEM("END")}")`,
      "    .ToString();",
    ].join("\n");
    expect(redactSecrets(source, { extended: true }).text).not.toContain(K);
  });
});

describe("Límites de otras filas", () => {
  it.each([
    ["Fallo 21", 'headers.set("x-api-key", "Token " + (x ?? "K"));'],
    ["Fallo 26", "password: ${X:-K}${Y:-z}"],
    ["Fallo 96", 'passwords[users[0]] = "K"'],
    ["Fallo 97", 'password, *rest = "K", "a"'],
    ["Fallo 118", 'if (password.slice(0, 20) === "K") {}'],
    ["Fallo 171", 'const c = process.env.DB_PASSWORD\n  // por defecto\n  || "K";'],
  ])("%s: %s", (_, line) => {
    expect(redactSecrets(key(line)).text).not.toContain(K);
  });
});

describe("Tapado de más que trae el repaso", () => {
  // El segundo texto es el nombre de una opción, de una columna o de un campo, no un respaldo.
  it.each([
    ["Fallo 48", 'password = config.get(SECTION, "smtp_pass")'],
    ["Fallo 48", 'password: config.get(Keys.Password, "Database:Password")'],
    ["Fallo 171", 'selectors.password || "#password"'],
  ])("%s: %s no cambia", (_, line) => {
    kept(line);
  });

  // `users` no se distingue de una clave débil, como `admin` en el mismo sitio: se queda tapado.
  it('Fallo 48: db.get(PASSWORD, "users") se tapa', () => {
    hidden('db.get(PASSWORD, "«users»")');
  });
});

describe("Lo que aguanta, con otras formas", () => {
  it.each([
    ["Fallo 26", "DB_PASSWORD=${DB_PASS:-K} # x\r\nUSER=a"],
    ["Fallo 47", "const u=`${a.password??`K`}`"],
    ["Fallo 48", 'password = os.environ.get(\r\n    ENV_VAR,\r\n    "K",\r\n)'],
    [
      "Fallo 49",
      'password: typing.Annotated[\n    str,\n    Field(\n        default="K",\n    ),\n]',
    ],
    ["Fallo 52", "password: \"{{ x | d('K') }}\""],
    ["Fallo 65", 'password: &p !!str "K"'],
    ["Fallo 96", 'passwords["a"]["b"] ??= "K"'],
    ["Fallo 97", 'const [password, user] = ["K", "bob"];'],
    ["Fallo 115", 'yargs.options({ password: { default: "K" } })'],
    ["Fallo 172", '@Column({ default: "K" })\n  // c\n  password: string;'],
  ])("%s: %j", (_, line) => {
    hidden(key(line));
  });

  it.each([
    'requests.get("https://a.test/x?api_key=«K»")',
    "axios.get(`https://a.test/x?token=«K»`)",
  ])("Fallo 116: %s", (marked) => {
    expectDoor(redactCode, key(marked.replace("«K»", "K")));
  });

  const SHAPES = [
    (k: string) => `x(process.env.DB_PASSWORD || "${k}")`,
    (k: string) => `x(env.DB_PASSWORD ?? '${k}')`,
    (k: string) => `password = os.environ.get(NAME, "${k}")`,
    (k: string) => `if password == (x or "${k}"):`,
    (k: string) => `parser.add_argument("--password", default="${k}")`,
    (k: string) => `@Column({ default: "${k}" }) password`,
    (k: string) => `passwords[0] = "${k}"`,
    (k: string) => `password, user = "${k}", "bob"`,
  ];

  it("3.6 R10: el respaldo se tapa, sin mover líneas, igual de largo y dos veces como una", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.nat(SHAPES.length - 1), { minLength: 1, maxLength: 5 }),
        fc.constantFrom("\n", "\r\n", ";\n", "\n\n  "),
        (picked, join) => {
          const text = picked.map((at) => (SHAPES[at] as (k: string) => string)(K)).join(join);
          const once = redactSecrets(text).text;
          expect(once).not.toContain(K);
          expect(redactSecrets(once)).toEqual({ text: once, count: 0 });
          expect(once.split("\n")).toHaveLength(text.split("\n").length);
          const code = hideSecrets(text);
          expect(code).toHaveLength(text.length);
          expect(code).not.toContain(K);
          expect(hideSecrets(code)).toBe(code);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("3.6 R10: tapar no cambia símbolos, relaciones ni endpoints", async () => {
    const files = (value: string): Record<string, string> => ({
      "src/a.ts": [
        'import { b } from "./b";',
        "export class User {",
        `  @Column({ default: "${value}" })`,
        "  password!: string;",
        "  check(password: string) {",
        `    passwords["a"] = process.env.DB_PASSWORD || "${value}";`,
        `    return password === (x ?? "${value}") && b(\`\${process.env.P ?? "${value}"}\`);`,
        "  }",
        "}",
        `app.get("/users", () => connect(env.DB_PASSWORD ?? "${value}"));`,
      ].join("\n"),
      "src/b.ts": "export const b = (x: string) => x;\n",
      "c.py": [
        `def connect(password=os.environ.get(ENV, "${value}")):`,
        `    token = f"{os.getenv('P') or '${value}'}"`,
        "    return password",
        "",
        `parser.add_argument("--password", default="${value}")`,
      ].join("\n"),
      "D.cs": [
        "public class D {",
        `  [DefaultValue("${value}")] public string Password { get; set; }`,
        `  public string Get() => $"{Cfg["Db:Password"] ?? "${value}"}";`,
        "}",
      ].join("\n"),
    });
    // Sin la clave, las mismas líneas con un relleno que mide lo mismo.
    const plain = await outputs(files("x".repeat(K.length)));
    const secret = await outputs(files(K));
    const shape = ({ model }: typeof plain) => ({
      symbols: model.symbols.map(({ name, kind, span }) => [name, kind, span]),
      relations: model.relations.length,
      endpoints: model.endpoints.map(({ method, path }) => [method, path]),
      problems: model.diagnostics
        .map(({ code }) => code)
        .filter((code) => code !== "secret-redacted"),
    });
    expect(shape(secret)).toEqual(shape(plain));
    expect(secret.everything).not.toContain(K);
  });
});

describe("3.8 R12: comentarios de documentación con etiquetas sin cerrar", () => {
  // Con 128 KB tarda unos 3 s y crece al cuadrado. Ya pasaba antes del repaso.
  it("R12 de la 3.8: 128 KB en menos de 1 s", { timeout: SECRETS_TIMEOUT }, () => {
    const line = '/// <a> password="abcd1"\n';
    const text = line.repeat(Math.ceil(131_072 / line.length));
    expect(fastest(() => redactSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
  });
});

describe("Segunda pasada: la regla de los selectores tras `||` y `??`", () => {
  // Una clave débil que empieza por `#` o `.` y no va a un destino con nombre de clave.
  it.each([
    'connect(process.env.DB_PASSWORD || "«#SuperSecret»")',
    'const p = process.env.DB_PASSWORD ?? "«.my-secret»";',
    'const p = process.env.DB_PASSWORD || "«#Password12»";',
  ])("Fallo 171: %s sigue tapada", (marked) => {
    hidden(marked);
  });
});

describe("Segunda pasada: una ayuda que lee el entorno, con el nombre en una constante", () => {
  it.each([
    'const p = getEnv(DB_PASSWORD, "«super_secret_password»");',
    'const p = Env.get(Keys.DB_PASSWORD, "«dev_secret»");',
  ])("Fallo 48: %s sigue tapada", (marked) => {
    hidden(marked);
  });
});

describe("Segunda pasada: nombres de opción en PascalCase o con guiones", () => {
  it.each(['password = config.get(SECTION, "smtp-password")'])("Fallo 48: %s no cambia", (line) => {
    kept(line, true);
  });

  // Con tipo, el segundo texto es siempre el respaldo: solo `get(sección, "nombre")` es ambiguo.
  it('Fallo 48: config.GetValue<string>(section, "SmtpPassword") se tapa', () => {
    hidden('var password = config.GetValue<string>(section, "«SmtpPassword»");');
  });
});

describe("Segunda pasada: el resto de una asignación múltiple, en último lugar", () => {
  it('Fallo 97: first, *password = "a", "K"', () => {
    expect(redactSecrets(key('first, *password = "a", "K"')).text).not.toContain(K);
  });
});

describe("Segunda pasada: la memoria de `skipBlank`", () => {
  const finderOf = (text: string, needle: string) => (from: number) => text.indexOf(needle, from);

  it("3.8 R12: con memoria llega al mismo sitio que sin ella, en cualquier orden", async () => {
    const source = fc
      .array(fc.constantFrom("\n", "\r\n", " ", "/*", "*/", "// ", "# ", "a", "\\\n", ";"), {
        maxLength: 60,
      })
      .map((pieces) => pieces.join(""));
    const reads = fc.array(fc.tuple(fc.nat(200), fc.nat(200), fc.boolean()), { maxLength: 30 });
    await fc.assert(
      fc.property(source, reads, (text, calls) => {
        const walk = newWalk();
        const finders = { commentEnd: finderOf(text, "*/"), lineEnd: finderOf(text, "\n") };
        for (const [a, b, lines] of calls) {
          const from = a % (text.length + 1);
          const stop = from + (b % (text.length - from + 1));
          const blank = { lines, stop, ...finders };
          expect(skipBlank(text, from, { ...blank, walk })).toBe(skipBlank(text, from, blank));
        }
      }),
      { numRuns: 20_000 },
    );
  });
});

describe("Segunda pasada: en un texto grande, lo destapado por una línea de al lado", () => {
  // La línea de `mysql` no cambia en la primera vuelta, así que no se relee. Ya pasaba antes.
  const lines = [
    '(secrets = "dev_secret" + "dev_secret"  ',
    `[// api_key=\`${["9f8c2a71b3e64d05", "a1c7f2839e0b6d4c"].join("")}()\`:`,
    `\`mysql -p2024#${K} auth?`,
  ];
  const part = [...lines, ...lines].join("\n");

  it("Fallo 20: `hideSecrets` tapa lo mismo con relleno que sin él", () => {
    const filler = "x = 1\n".repeat(17_000);
    expect(hideSecrets(part)).not.toContain(K);
    expect(hideSecrets(filler + part)).not.toContain(K);
  });
});
