// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// Las correcciones del lote 1 del repaso de la 3.9 que las pruebas del probador no cubrían. Cada
// tabla lleva el número de su fila. Las claves son falsas y van partidas.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { hideSecrets, redactCode, redactComment } from "../src/security/redact";
import { expectDoor, expectHidden, hidden, K, kept, outputs } from "./secrets-review-helpers";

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

/** En un texto suelto, en un comentario y en una firma. */
const inProse = (marked: string) => {
  for (const redact of [redactSecrets, redactComment, redactCode]) expectDoor(redact, marked);
};
/** Lo mismo, sin cambiar nada. */
const unchanged = (text: string) => {
  kept(text);
  expect(redactComment(text)).toEqual({ text, count: 0 });
};

describe("Fallo 216: en un comentario, la clave con texto detrás en su línea", () => {
  it.each([
    "password: «K» (solo en desarrollo)",
    "token: «K» para pruebas",
    "password: «K» - cámbiala",
    "password: «K» // cambiar",
    "password: «K» # cambiar",
    "password: «K», user: admin",
    "password=«K» para pruebas",
    "DB_PASSWORD=«K» (solo en desarrollo)",
    "- password: «K» (admin)",
    "  * **Password:** «K» (admin)",
    "api_key: «K» (sandbox)",
    "Acceso:\npassword: «K» (solo en desarrollo)\nDetrás.",
  ])("Fallo 216: %s", (marked) => {
    expectDoor(redactComment, filled(marked));
  });

  it.each([
    "password: base64 encoded string",
    "token: sha256 hash of the body",
    "secret: utf8 text",
    "password: at least 8 characters",
    "@param token: oauth2 access token",
    "password: Uint8Array value",
    "token: Float32Array of samples",
    "secret: base64-encoded string",
    "secret: ed25519 (por defecto)",
    "token: $API_TOKEN2 del entorno",
    "password: getPassword2(user) al entrar",
    "const x = {\n  token: Interceptor1,\n};",
    "token: getToken2(user, id) al entrar",
    "tokens: all.tokens.slice(0, 3),",
  ])("Fallo 216: %s no cambia", (line) => {
    unchanged(line);
  });

  // Cambiado por la 3.10 (R1): en un texto suelto, la clave se tapa esté donde esté en su línea.
  it("Fallo 216: en el código no cambia; en un texto suelto, se tapa (3.10 R1)", () => {
    const text = `password: ${K} (solo en desarrollo)`;
    expect(redactSecrets(text).text).toBe("password: *** (solo en desarrollo)");
    expect(hideSecrets(text)).toBe(text);
  });

  it("Fallo 216: no sale en el modelo ni en el zip", async () => {
    const { everything } = await outputs({
      "cli.ts": `/**\n * password: ${K} (solo en desarrollo)\n */\nexport function run() {}\n`,
    });
    expect(everything).not.toContain(K);
  });
});

describe("Fallo 217: la variable que ponen `set`, `cross-env` y las opciones", () => {
  const forms = [
    "set DB_PASSWORD=«K»",
    "set DB_PASSWORD=«K» && node server.js",
    "set API_KEY=«K»&& node server.js",
    "cross-env API_KEY=«K» node x",
    "cross-env NODE_ENV=production API_KEY=«K» DB_PASSWORD=«K» node x",
    "docker build --build-arg API_KEY=«K» .",
    "docker build --build-arg=API_KEY=«K» .",
    "kubectl create secret generic x --from-literal=password=«K»",
    "mvn -Ddb.password=«K» test",
    "heroku config:set SECRET_KEY=«K»",
    'dotnet user-secrets set "Jwt:Secret" "«K»"',
    "npm config set //r.test/:_authToken=«K»",
  ];

  it.each(forms)("Fallo 217: %s", (marked) => {
    inProse(filled(marked));
  });

  it.each(forms)("Fallo 217: en una cadena o un comentario del código, %s", (marked) => {
    const quoted = filled(marked).replaceAll('"', "'");
    expectHidden(`const run = \`${quoted}\`;`);
    expectHidden(`// ${quoted}`);
  });

  it.each([
    "set DB_PASSWORD=%DB_PASSWORD%",
    "set API_KEY=$API_KEY && node server.js",
    "cross-env API_KEY=$API_KEY node x",
    "cross-env API_KEY=%API_KEY% node x",
    "docker build --build-arg API_KEY=$API_KEY .",
    "docker build --build-arg API_KEY=<tu-clave> .",
    "kubectl create secret generic x --from-literal=password=$PASSWORD",
    "kubectl create secret generic x --from-literal=token=./token.txt",
    "mvn -Ddb.password=${db.password} test",
    "java -Djavax.net.ssl.trustStorePassword=/etc/pki/store -jar a.jar",
    "cmake -DMAX_TOKEN=4096 -DUSE_TOKEN=ON .",
    "heroku config:set SECRET_KEY=$(openssl rand -hex 32)",
    'dotnet user-secrets set "Jwt:Secret" "$JWT_SECRET"',
    'dotnet user-secrets set "Jwt:Secret" "%JWT_SECRET%"',
    "npm config set //r.test/:_authToken=${NPM_TOKEN}",
    "UPDATE users SET password=excluded.password",
    "UPDATE users SET password=md5(password)",
    "set password=changeme",
  ])("Fallo 217: %s no cambia", (line) => {
    unchanged(line);
  });

  it("Fallo 217: no sale en el modelo ni en el zip", async () => {
    const { everything } = await outputs({
      "package.json": JSON.stringify({
        name: "a",
        scripts: { start: `cross-env API_KEY=${K} node s` },
      }),
      "cli.ts": `/**\n * set DB_PASSWORD=${K}\n */\nexport function run() {}\n`,
    });
    expect(everything).not.toContain(K);
  });
});

describe("Fallo 218: la prosa que habla de `--password`", () => {
  it.each([
    "Set --password before running.",
    "Use the --username and --password options instead of via the URL.",
    "Ver las opciones: --password opciones disponibles.",
    "The --password flags are deprecated.",
    "Both --password arguments work.",
    "Both --password parameters work.",
    "See --password above.",
    "See --password below.",
    "Use --password prompts.",
    "The --password prompt.",
    "The --password switch.",
    "--password    Database password",
    "  -p, --password    Database password (default: none)",
  ])("Fallo 218: %s no cambia", (line) => {
    unchanged(line);
  });

  it.each([
    "mysql --password «K»",
    "app --password «K» before running",
    "--password    «K»",
    "app --password «Verano» mydb",
    "app --password  «Verano» mydb",
    "--password    «hunterzorro» database",
    "--password=before",
  ])("Fallo 218: %s", (marked) => {
    inProse(filled(marked.replace("=before", "=«before»")));
  });
});

describe("Fallo 220: tras tapar, la orden que sigue se queda", () => {
  it.each(["PGPASSWORD=«K» psql", "PGPASSWORD=«K» psql -h db", "PGPASSWORD=«K» pg_dump"])(
    "Fallo 220: %s",
    (marked) => {
      expectDoor(redactComment, filled(marked));
    },
  );

  it("Fallo 220: `***` tras un nombre en negrita y cursiva es su cierre", () => {
    expectDoor(redactComment, filled("***Password:*** «K»"));
  });

  it.each(["PGPASSWORD=*** psql", "PGPASSWORD=***\nabc12345xyz"])(
    "Fallo 220: %j no cambia",
    (line) => {
      expect(redactComment(line)).toEqual({ text: line, count: 0 });
    },
  );
});

describe("Fallo 217: el `set` de SQL, los parámetros y las referencias no son claves", () => {
  it.each([
    '"UPDATE Users SET Password=@Password WHERE Id=@Id"',
    "UPDATE users SET password=:password",
    "UPDATE users SET password=?",
    "UPDATE users SET password=%s",
    "UPDATE users SET password=$1",
    "ON CONFLICT DO UPDATE SET password=EXCLUDED.password",
    "SET password=NEW.password",
    "SET password=encrypted_password",
    "SET password=sha2(?, 256)",
    "SET password=sha256(?, 256)",
    "// set secret=process.env.JWT_SECRET",
    "# set token=settings.API_TOKEN",
    "set password=@Password",
    "set token=config?.apiToken",
    '# set secret=process.env["JWT_SECRET"]',
    '# set token=os.environ["API_TOKEN"]',
    "# set password=sys.argv[1]",
    '# set password=data["password"]',
    "# set password=row['password']",
    '# set token=ENV["API_TOKEN"]',
    "# set password=values[0]",
    'q = "UPDATE Users SET Name=@Name, Password=@NewPassword2"',
    'q = "UPDATE users\nSET password=old_password2\nWHERE id=1"',
    "update users set password=password_hash where id = ?",
  ])("Fallo 217: %j no cambia", (line) => {
    unchanged(line);
  });

  it.each([
    "set password=«K»",
    "SET DB_PASSWORD=«K»",
    "UPDATE users SET password=«K» WHERE id=1",
    "set password=«hunterzorro»",
    "set JWT_SECRET=«dev_secret»",
    "set password=«@dminPass123»",
    "set password=«Ab(Xk9qLm2v»",
    "sudo apt update && set password=«hunterzorro»",
    "# update\n\nset password=«hunterzorro»",
    "heroku config:set SECRET_KEY=«K»",
  ])("Fallo 217: %j", (marked) => {
    inProse(filled(marked));
  });
});

// El 219 pide dejar `?token=` a la vista. Los dos intentos destapaban claves: queda pendiente.
describe("Fallo 219: lo que un arreglo no puede destapar", () => {
  it.each([
    'const p = env.DB_PASSWORD || "«Xk9qLm2vRt8w=»";',
    'const p = env.DB_PASSWORD || "«?Xk9qLm2vRt8w=»";',
    'const p = env.DB_PASSWORD || "«SuperSecret:»";',
    'const p = env.DB_PASSWORD || "«Xk9qLm2vRt8wpassword=»";',
    'const p = password ? `«?Xk9qLm2vRt8w=»${password}` : "";',
    'const p = password ? `«hunterzorropassword:»${password}` : "";',
    'const u = token ? `«?token=»${token}«&pin=a8K2x9q»` : "";',
    'const u = token ? `«?token=»${token}«&secret=K»` : "";',
    "const p = env.DB_PASSWORD || `«token=»${x}«&k=hunterzorro»`;",
  ])("Fallo 219: %s", (marked) => {
    hidden(filled(marked));
  });
});

describe("Fallo 229: el acento grave que cierra no empieza una sustitución", () => {
  it.each([
    "Run `export API_KEY=«K»` first.",
    "Run `export API_KEY=«K»`.",
    "// Run `export API_KEY=«K»` first.",
    "const run = `export DB_PASSWORD=«K»`;",
    "Run `$ API_KEY=«K»` first.",
    "Run `a` and `export API_KEY=«K»` first.",
    "Run `API_KEY=«K» node x` first.",
    "Run ``export API_KEY=«K»`` first.",
    "Run ``export DB_PASSWORD=«K»``.",
    "Run ``a`` and ``export API_KEY=«K»`` first.",
    "Run `set API_KEY=«K»` first.",
    "Run `docker run -e API_KEY=«K»` first.",
    "Run `docker build --build-arg API_KEY=«K»` first.",
  ])("Fallo 229: %s", (marked) => {
    inProse(filled(marked));
  });

  it.each([
    "Run `export API_KEY=$X` first.",
    "Run `export API_KEY=$(cat key.txt)` first.",
    "Run `export API_KEY=${X}` first.",
    "export API_KEY=`cat key.txt`",
    "Run `a` then export API_KEY=whsec_`cat key.txt`",
  ])("Fallo 229: %s no cambia", (line) => {
    unchanged(line);
  });
});

describe("Fallo 230: el `ref` de Vue con su tipo", () => {
  it.each([
    'const password = i<n||k>{} ? "«K»" : "";',
    'const password = ref<string>("«K»");',
    "const password = ref<string>('«K»');",
    'const password = ref<string | null>("«K»");',
    'const apiKey = ref<string>("«K»");',
    'const password = ref<string>("«hunterzorro»");',
    'const password = shallowRef<string>("«K»");',
    'const password = shallowRef<string | null>("«K»");',
    'const [password, setPassword] = useState<string | null>("«K»");',
    'const apiKey = load<string | undefined>("«K»");',
  ])("Fallo 230: %s", (marked) => {
    hidden(filled(marked));
  });

  it.each([
    'const token = db.ref("users/abc123x");',
    'const token = db.ref<string>("users/abc123x");',
    'const password = ref<string>("");',
    "const password = ref<string | null>(null);",
    "const [password, setPassword] = useState<string | null>(null);",
    'const isToken = a < b | c > ("d");',
    'const token = getStorage().ref("images/avatar1.png");',
  ])("Fallo 230: %s no cambia", (line) => {
    unchanged(line);
  });
});
