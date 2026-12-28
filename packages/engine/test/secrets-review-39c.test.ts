// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// Las correcciones del lote 1 del repaso de la 3.9 que las pruebas del probador no cubrían. Cada
// tabla lleva el número de su fila. Las claves son falsas y van partidas.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { hideSecrets, redactCode } from "../src/security/redact";
import { expectDoor, hidden, K, kept } from "./secrets-review-helpers";

/** La clave en una línea que ya va marcada. */
const filled = (marked: string) => marked.replace(/\bK\b/g, K);

/** En un texto suelto: es el único sitio donde una línea sin comillas puede ser de configuración. */
const inText = (marked: string) => expectDoor(redactSecrets, marked);

describe("Fallo 99: un `Bearer` de cifras y puntos, y dos `Bearer` seguidos", () => {
  it.each([
    "Authorization: Bearer «12345678901234567890»",
    "Authorization: Bearer «2024.10.01.123456»",
    "Authorization: Bearer «v2024.100000000000»",
    "Authorization: Bearer Bearer «12345abcdef»",
    "Authorization: Bearer xbearer «12345abcdef»",
  ])("Fallo 99: %s", (marked) => {
    hidden(marked);
  });

  it.each(["Bearer authentication", "Bearer RFC6750", "Bearer v1.2.3", "Bearer Bearer token"])(
    "Fallo 99: %s no cambia",
    (line) => {
      kept(line);
    },
  );
});

describe("Fallos 48 y 171: un nombre de opción o un selector no es un respaldo", () => {
  it.each([
    'const k = config.get(Keys.Password, "smtp.password");',
    'password = settings.get(OPTION, "dbPassword")',
    'password = config.get(SECTION, "auth:client_secret")',
    'const s = selectors.password || ".password-input";',
    'const s = selectors.token ?? "#csrf_token";',
  ])("Fallo 48: %s no cambia", (line) => {
    kept(line);
  });

  it.each([
    'password = config.get("db", "«smtp_pass»")',
    'password = os.environ.get(ENV_VAR, "«dev-secret»")',
    'password = os.environ.get(ENV_VAR, "«SuperSecretPassword»")',
    'password = os.environ.get(ENV_VAR, "«Passw0rd_2024»")',
    'password = config.get(SECTION, fallback="«smtp_pass»")',
    'const p = env.DB_PASSWORD || "«dev-secret»";',
    // Tras `||`, un identificador no se distingue de una clave débil.
    'const p = env.DB_PASSWORD || "«dev_secret»";',
    'const p = env.DB_PASSWORD ?? "«superSecret»";',
    'p = os.environ.DB_PASSWORD or "«smtp_pass»"',
    // Lo que sigue al nombre en una variable de entorno es su valor, no una opción.
    'password = os.environ.get(ENV_VAR, "«dev_secret»")',
    'p = os.getenv(Keys.DbPassword, "«dev_secret»")',
    'const p = env.DB_PASSWORD || "«#Passw0rd»";',
    // No se distingue de una clave débil, así que se tapa.
    'db.get(PASSWORD, "«users»")',
  ])("Fallo 48: %s", (line) => {
    hidden(line);
  });
});

describe("Fallo 51: un único `;` o `,` al final de un valor sin comillas", () => {
  it.each([
    "password=«K»;",
    "password=«K»,",
    "spring.datasource.password=«K»;",
    "password=«supersecret»;",
    "password: «K»,",
    "password: «K»;",
    "database:\n  db_password: «K»,\n\n  port: 5432",
    "password=«Xk9q(Lm2v»;",
  ])("Fallo 51: %s", (marked) => {
    inText(filled(marked));
  });

  it.each([
    "password: userPassword,",
    "token: string;",
    "password: string,",
    "password=string;",
    "password=config.password;",
    "password=hash(x);",
    "const a = {\n  password: userPassword1,\n};",
    "interface A {\n  password: Secret2Value;\n}",
  ])("Fallo 51: %s no cambia", (line) => {
    kept(line);
  });

  it.each([`password=${K};`, `password: ${K},`])("Fallo 51: en el código, %s no cambia", (line) => {
    expect(redactCode(line)).toEqual({ text: line, count: 0 });
    expect(hideSecrets(line)).toBe(line);
  });
});

describe("Fallo 100: en una línea de configuración, un `!` suelto es de la clave", () => {
  it.each(["DB_PASSWORD=«os.Winter2024!»", "export API_KEY=«env.Ab12cd34!»"])(
    "Fallo 100: %s",
    (line) => {
      hidden(line);
    },
  );

  it.each([
    "password: «conf.MyP4ss!»",
    "password: «os.Winter!»",
    "  password: «my.Password!»",
    "password=«conf.MyP4ss!»",
  ])("Fallo 100: %s", (marked) => {
    inText(marked);
  });

  it.each(["apiKey: options!.apiKey", "password: settings.password!"])(
    "Fallo 100: %s no cambia",
    (line) => {
      kept(line);
    },
  );
});

describe("Fallo 113: con un texto delante, la comparación no depende de leer lo demás", () => {
  it.each([
    'if (password.Equals("«admin_»" + suffix)) {}',
    'if (string.Equals(password, "«admin_»" + suffix)) {}',
  ])("Fallo 113: %s", (line) => {
    hidden(line);
  });
});

describe("Fallo 58: cada línea de la clave en una cadena de C#", () => {
  it('Fallo 58: `$"…"` sumadas en líneas sueltas', () => {
    const edge = (name: string) => `-----${name} RSA ${"PRIVATE"} KEY-----`;
    const source = [
      "var k =",
      `    $"${edge("BEGIN")}\\n" +`,
      `    $"«${K}${K}»\\n" +`,
      `    @$"«${K}==»\\n" +`,
      `    $"${edge("END")}";`,
    ].join("\n");
    hidden(source);
  });
});

describe("Fallo 118 y vecinas: métodos que devuelven la clave, y al revés", () => {
  it.each([
    'if (password.substring(0) === "«K»") {}',
    'if (password.padEnd(8) === "«K»") {}',
    'if (password.concat("") === "«K»") {}',
    'if ("«K»" === password.slice(0, 20)) {}',
    'if (password.Substring(0).Equals("«K»")) {}',
  ])("Fallo 118: %s", (line) => {
    hidden(filled(line));
  });

  it.each(['if (password.charAt(0) === "#") {}', "if (password.slice(0, 20).length === 12) {}"])(
    "Fallo 118: %s no cambia",
    (line) => {
      kept(line);
    },
  );
});

describe("Fallos 171 y 96: la condición negada y el índice tras `!`", () => {
  it.each([
    'const p = !process.env.DB_PASSWORD ? "«K»" : process.env.DB_PASSWORD;',
    'const p = !env.DB_PASSWORD ? "«K»" : other;',
    'passwords!["a"] = "«K»"',
    'const [password, ...rest] = ["«K»", "a"];',
    '*rest, password = "a", "«K»"',
    'const c = env.DB_PASSWORD // por defecto\n  ?? "«K»";',
  ])("Fallo 171: %s", (line) => {
    hidden(filled(line));
  });

  it.each([
    'const c = !password ? "input-error" : "input";',
    'const c = !this.password ? "is-invalid-2" : "";',
  ])("Fallo 171: %s no cambia", (line) => {
    kept(line);
  });
});

describe("Fallo 20: al releer un texto enorme", () => {
  const V = ["Verano", "2024!"].join("");
  const tail = `passwords:\n- ${V}--password="x ${V}`;

  it("Fallo 20: lo que se ve en una cabecera sin tapar no se cuenta", () => {
    const text = 'class A:\n    password: Xk9q|Lm2v8:\n        token = "Abc12345x"';
    const filler = "x = 1\n".repeat(20_000);
    const alone = redactSecrets(text);
    expect(redactSecrets(filler + text)).toEqual({
      text: filler + alone.text,
      count: alone.count,
    });
  });

  it.each([
    ["líneas iguales", () => 'password = "Abc12345x"\n'],
    ["líneas distintas", (line: number) => `password = "Abc12345x" # ${line}\n`],
  ] as const)("Fallo 20: tras 6.000 %s, la clave no queda a la vista", (_, line) => {
    const filler = Array.from({ length: 6_000 }, (__, at) => line(at)).join("");
    for (const redact of [redactSecrets, redactCode]) {
      const once = redact(filler + tail);
      expect(once.text).not.toContain(V);
      expect(once.count).toBe(6_000 + redact(tail).count);
      expect(redact(once.text)).toEqual({ text: once.text, count: 0 });
    }
    expect(hideSecrets(filler + tail)).not.toContain(V);
  });
});

describe("Segunda ronda", () => {
  it.each([
    // Tras una lectura del entorno no se excluye nada.
    'const p = env.DB_PASSWORD || "«#password»";',
    'password = os.getenv("DB_PASSWORD") or "«.my-secret»"',
    'const p = import.meta.env.VITE_PASSWORD ?? "«#secret»";',
    'const p = process.env["DB_PASSWORD"] || "«#secret»";',
  ])("Fallo 171: %s", (line) => {
    hidden(line);
  });

  it.each([
    'const s = selectors.password || "«#SuperSecret»";',
    'const s = selectors.password || "«#password2»";',
  ])("Fallo 171: un selector no lleva mayúsculas ni cifras: %s", (line) => {
    hidden(line);
  });

  it.each([
    'var password = config.GetValue<string>(section, "«SmtpPassword»");',
    'const password = config.get<string>(Keys.DB, "«smtp_password»");',
    'password = settings.setdefault(KEY_PASSWORD, "«dev_secret»")',
  ])("Fallo 48: el segundo texto es el respaldo: %s", (line) => {
    hidden(line);
  });

  it.each([
    'connect(dsn=(\n    os.environ.get("DB_PASSWORD")  # de la base\n    or "«dev-secret»"\n))',
    'connect(dsn=(\n    os.environ.get("DB_PASSWORD")\n    # por defecto\n    or "«dev-secret»"\n))',
  ])("Fallo 171: un comentario antes de `or`: %s", (line) => {
    hidden(line);
  });

  it.each([
    "password = «hunter22»;",
    "password = «hunter22»,",
    "password: «abc123»;",
    "password: «abc123»,",
    "password: «hunter2»;",
    "  password: «abc123»,",
  ])("Fallo 51: una palabra corta con cifras: %s", (marked) => {
    inText(marked);
  });

  it.each([
    "token: oauth2Token;",
    "password: Base64String;",
    "password: oauth2Token,",
    "password = password1;",
    "password = userPassword;",
    "const password = hash256;",
    "user.password = result2;",
    "password: abc1,",
  ])("Fallo 51: %s no cambia", (line) => {
    kept(line);
  });

  // La clave está debajo de una línea que sí cambia, y solo cae al releer las dos juntas.
  it.each([
    ["17.000 líneas sin cambios delante", 17_000, () => "x = 1\n"],
    ["6.000 líneas cambiadas delante", 6_000, (at: number) => `password = "Abc12345x" # ${at}\n`],
  ] as const)("Fallo 20: una clave solo de letras bajo lo tapado, con %s", (_, count, line) => {
    const V = ["super", "secreta"].join("");
    const lines = [
      '(secrets = "dev_secret" + "dev_secret"  ',
      `[// api_key=\`${["9f8c2a71b3e64d05", "a1c7f2839e0b6d4c"].join("")}()\`:`,
      `\`mysql -p${V} auth?`,
    ];
    const part = [...lines, ...lines].join("\n");
    const filler = Array.from({ length: count }, (__, at) => line(at)).join("");
    expect(hideSecrets(part)).not.toContain(V);
    expect(hideSecrets(filler + part)).not.toContain(V);
  });
});
