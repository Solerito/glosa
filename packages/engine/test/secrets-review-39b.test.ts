// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// El resto del tapado de claves en el repaso de la 3.9: una tabla por fallo, con su número. Las tres
// primeras chocan entre sí y van juntas: el 51 pide tapar más en YAML, y el 63 y el 100, menos.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { hideSecrets, redactCode } from "../src/security/redact";
import { KNOWN, RANDOM } from "./secrets-helpers";
import { expectDoor, expectHidden, hidden, K, kept, outputs } from "./secrets-review-helpers";

const AWS = ["/K7MDENG+bPx", "RfiCYz2Kq8Lm4wJalr9XUtnF3", "EMIx"].join("");
const R = RANDOM.mixed;
const GH = KNOWN.github.join("");

/** En un texto suelto: es el único sitio donde una línea sin comillas puede ser de configuración. */
const inText = (marked: string) => expectDoor(redactSecrets, marked);

/** La clave en una línea que ya va marcada. */
const filled = (marked: string) => marked.replace(/\bK\b/g, K);

describe("Fallo 51: un solo signo en un valor sin comillas", () => {
  it.each(["(", ")", "[", "]", "{", "}", "<", ">", ",", ";", "|"])(
    "Fallo 51: password: Xk9q%sLm2v",
    (sign) => {
      inText(`password: «Xk9q${sign}Lm2vRt8w»`);
      inText(`database:\n  db_password: «Xk9q${sign}Lm2vRt8w»\n  port: 5432`);
    },
  );

  it.each([
    "password: «K(x)»",
    "password: «K[1]»",
    "password: «K<x»",
    "password: «K,x»",
    "password: «K;x»",
    "password: «K|x»",
    "- password: «K(x)»",
    "secret: «K(x)» # producción",
    "api_key: «K(x)»",
    "DB_PASSWORD=«K(x)»",
  ])("Fallo 51: %s", (line) => {
    inText(filled(line));
  });

  it.each([
    "password: hash(x)",
    "password: hash(password)",
    "password: getPassword()",
    "password: Joi.string().required()",
    "password: z.string().min(8)",
    "password: string[]",
    "password: List<String>",
    "password: Optional[str]",
    "password: str|None",
    "token: Array<Token>",
    "secret: Secret<string>",
    "password: config.passwords[0]",
    "password: {password}",
    "password: [REDACTED]",
    "password: <tu-clave>",
    "DB_PASSWORD=get_random_secret_key()",
    "const a = {\n  password: hash(x),\n};",
  ])("Fallo 51: %s no cambia", (line) => {
    kept(line);
  });
});

describe("Fallo 63: en un comentario, una llamada entre acentos graves no es una clave", () => {
  it.each([
    "// `pwd=readPassword()`",
    '// auth_token: `req.headers.get("x")`',
    "/** El `pwd=readPassword()` de antes. */",
    "Usa `password=getPassword()` al arrancar.",
    '# `api_key=os.getenv("API_KEY")`',
    "x = 1 // `token=getToken()`",
    "// password: `vault.read()`",
  ])("Fallo 63: %s no cambia", (line) => {
    kept(line);
  });

  it.each([
    "// `pwd=«Verano2024»`",
    "// `pwd=«Xk9qLm2vRt8w(x)»`",
    "// auth_token: `«Xk9qLm2vRt8w»`",
    '// auth_token: `req.headers.get("«Xk9qLm2vRt8w»")`',
    "// `password=hash(«Xk9qLm2vRt8w»)`",
  ])("Fallo 63: %s sigue tapada", (marked) => {
    expect(redactSecrets(marked.replace(/[«»]/g, "")).text).not.toContain(K);
  });
});

describe("Fallo 100: una referencia con `!` o `?.` no es una clave", () => {
  it.each([
    "password: process.env.DB_PASSWORD!",
    "password: config?.password",
    "const o = {\n  password: process.env.DB_PASSWORD!\n};",
    "const o = {\n  password: config?.password\n};",
    "password: this.config?.password",
    "apiKey: env?.API_KEY!",
    "secret: options!.secret",
    "const u = { token: user?.token! };",
    "new Options {\n  Password = options?.Password\n}",
  ])("Fallo 100: %s no cambia", (line) => {
    kept(line);
  });

  it.each([
    "password: «Verano2024!»",
    "password: «Xk9q.Lm2v!»",
    "password: «secret.Verano2024!»",
    "password: «Pa55?.w0rd»",
  ])("Fallo 100: %s sigue tapada", (line) => {
    inText(line);
  });

  it("Fallo 100: ni en la firma ni en los avisos", async () => {
    const { everything, warned } = await outputs({
      "src/a.ts": [
        "export function connect({ password = process.env.DB_PASSWORD! } = {}) {}",
        "export const options = {\n  password: config?.password\n};",
        "export class Db {\n  secret = this.config?.secret!;\n}",
      ].join("\n"),
    });
    expect(warned).toEqual([]);
    expect(everything).toContain("process.env.DB_PASSWORD!");
    expect(everything).not.toContain("***");
  });
});

/** Más de lo que se volvía a leer entero. */
const FILLER = "x = 1\n".repeat(20_000);

describe("Fallo 20: en un texto enorme, lo que queda a la vista al tapar también se tapa", () => {
  it.each([
    'passwords:\n- Verano2024!--password="x Verano2024!',
    "passwords:\n- Verano2024!--password='x Verano2024!",
    'db:\n  passwords:\n    - Verano2024!--password="x Verano2024!',
  ])("Fallo 20: %j, con y sin relleno", (text) => {
    for (const redact of [redactSecrets, redactCode]) {
      const alone = redact(text).text;
      expect(alone).not.toContain("Verano2024");
      const filled = redact(FILLER + text).text;
      expect(filled.slice(FILLER.length)).toBe(alone);
      expect(redact(filled)).toEqual({ text: filled, count: 0 });
    }
    expect(hideSecrets(FILLER + text).slice(FILLER.length)).toBe(hideSecrets(text));
  });
});

describe("Fallo 27: una comilla sin cerrar no esconde lo que hay antes", () => {
  it.each([
    'passwords:\n[\nsecret = "«a»" + "«K»"\n"\n',
    'passwords:\n(\nsecret = "«a»" + "«K»"\n"\n',
    'passwords:\n{\nsecret = "«a»" + "«K»"\n"\n',
    "passwords:\n[\nsecret = '«a»' + '«K»'\n'\n",
    'passwords:\n[\nvar secret = "«a»" + "«K»";\n"\n',
  ])("Fallo 27: %j", (marked) => {
    hidden(filled(marked));
  });
});

describe("Fallo 29: la clave delante de una orden", () => {
  it.each([
    "PGPASSWORD=«K» psql",
    "PGPASSWORD=«K» psql -h db -U app",
    "$ export DB_PASSWORD=«K»",
    "$ PGPASSWORD=«K» pg_dump db",
    "> DB_PASSWORD=«K» npm start",
    "sudo PGPASSWORD=«K» psql",
    "env DB_PASSWORD=«K» ./run.sh",
    "PGUSER=app PGPASSWORD=«K» psql",
    "cd /srv && PGPASSWORD=«K» psql",
    "RUN PGPASSWORD=«K» psql -f init.sql",
    "API_KEY=«K» node server.js",
  ])("Fallo 29: %s", (line) => {
    // Una orden suelta no es un archivo de código: ahí solo se miran cadenas y comentarios.
    expectDoor(redactSecrets, filled(line));
    expectDoor(redactCode, filled(line));
  });

  it.each([
    'os.system("PGPASSWORD=«K» pg_dump db")',
    "run(`MYSQL_PWD=«K» mysql -h db`);",
    "# PGPASSWORD=«K» psql",
  ])("Fallo 29: %s", (line) => {
    hidden(filled(line));
  });

  it.each([
    "PGPASSWORD=$PGPASSWORD psql",
    'PGPASSWORD="$DB_PASS" psql',
    "PGPASSWORD=${DB_PASSWORD} psql",
    "PGPASSFILE=~/.pgpass psql",
    "PASSWORD=changeme npm start",
    "TOKEN_URL=https://a.test/x npm start",
    "Set PGPASSWORD=<password> before running psql",
    "DEBUG=1 npm start",
    // Lo que se ve es solo el prefijo: lo demás lo rellena la orden de al lado.
    "$ export PAYMENTS_WEBHOOK_SECRET=whsec_$(openssl rand -base64 32)",
    "CARRIER_WEBHOOK_SECRET=carrier_test_`openssl rand -hex 6` npm start",
  ])("Fallo 29: %s no cambia", (line) => {
    kept(line);
  });
});

/** Dieciséis caracteres, sin formato conocido. */
const LONG = `${K}q7Rz`;

describe("Fallo 50: una clave que empieza por `/` o `./`, o lleva `://`, no es una ruta", () => {
  it.each([
    `aws_secret_access_key: «${AWS}»`,
    `AWS_SECRET_ACCESS_KEY=«${AWS}»`,
    `const secretAccessKey = "«${AWS}»";`,
    `secret_access_key = '«${AWS}»'`,
    `string SecretKey = "«${AWS}»";`,
    `DB_PASSWORD=«./${LONG}»`,
    `password = "«/${LONG}»"`,
    'password = "«Ab3://xY9zQ»"',
    'password = "«Xk9q://Lm2v»"',
  ])("Fallo 50: %s", (marked) => {
    inText(marked);
  });

  it.each([
    `const signing = "«${AWS}»";`,
    // El `.` no entra en lo que se lee como texto al azar: queda a la vista, y no es de la clave.
    `signing = '.«/${LONG}${LONG}»'`,
  ])("Fallo 50: sin nombre que lo diga, %s", (marked) => {
    hidden(marked);
  });

  it("Fallo 50: en un bloque de YAML", () => {
    inText(`password: |\n  «/${LONG}/${LONG}»`);
  });

  it.each([
    'password = "/run/secrets/db_password"',
    "SECRET_KEY_FILE=/etc/app/secret.key",
    'token_url = "https://a.test/oauth/token"',
    'const passwordResetPath = "/auth/reset-password/confirm";',
    'secret: "./config/secrets.json"',
    'tokenPath: "~/.config/app/token"',
    'password = "//cdn.a.test/assets/reset"',
    'app.get("/users/:id/tokens/123e4567-e89b-12d3-a456-426614174000", h);',
    'const tokenEndpoint = "/api/v2/OAuth2/Token";',
    'const p = "/Users/JohnDoe2/Projects/MyApp3/appsettings.json";',
    'const commit = "/repos/{owner}/commits/3f2b9c1a8e7d6f5a4b3c2d1e0f9a8b7c6d5e4f3a";',
    'const chunk = "/_next/static/chunks/main-3fA9bC2dE8fG1hJ4kL6mN8pQ0.js";',
    'password = "%s://db.internal/app"',
  ])("Fallo 50: %s no cambia", (line) => {
    kept(line);
  });
});

const COMMENT = `# ${"rotar cada trimestre ".repeat(16)}`;

describe("Fallo 53: el tope de un valor no cuenta el comentario", () => {
  it.each(["DB_PASSWORD=«K»", "password: «K»", "API_KEY=«K»", "  api_key: «K»"])(
    "Fallo 53: %s y un comentario largo",
    (line) => {
      inText(`${filled(line)} ${COMMENT}`);
    },
  );
});

describe("Fallo 54: una contraseña que empieza por cifras no es un puerto", () => {
  it.each([
    "postgres://admin:«2024#K»@db/x",
    "postgres://admin:«2024?K»@db/x",
    "redis://:«1#K»@cache:6379",
    "amqp://u:«12345#K»@host/v",
    'const url = "mysql://root:«99999#K»@db";',
  ])("Fallo 54: %s", (line) => {
    hidden(line.replace("K", K));
  });

  it.each([
    "http://host:8080?to=a@b",
    "https://example.test:443?email=a@b.test",
    "http://host:3000?x=1&user=a@b",
    "http://localhost:5173#tab=a@b",
  ])("Fallo 54: %s no cambia", (line) => {
    kept(line);
  });
});

describe("Fallo 55: `h1` dentro de un nombre no es una suma de comprobación", () => {
  it.each([
    `auth1 = "«${R}»"`,
    `graph1="«${R}»"`,
    `const oauth1 = "«${R}»";`,
    `var Auth1 = "«${R}»";`,
  ])("Fallo 55: %s", (marked) => {
    hidden(marked);
  });

  it.each([
    `sha256="${R}"`,
    `golang.org/x/net v0.1.0 h1:${R}=`,
    `h1: "${R}"`,
    `checksum: "${R}"`,
    `fileSha256 = "${R}"`,
    `contentMd5="${R}"`,
  ])("Fallo 55: %s no cambia", (line) => {
    kept(line);
  });
});

describe("Fallo 56: un texto al azar en `.get(` o `.use(` no es una ruta", () => {
  it.each([
    `cache.get("«${R}»")`,
    `app.use("«${R}»");`,
    `await client.put("«${R}»", value);`,
    `container.register("«${R}»")`,
    `store.get('«${R}»')`,
    `redis.delete("«${R}»")`,
  ])("Fallo 56: %s", (marked) => {
    hidden(marked);
  });

  it.each([
    `app.get("/verify/${R}", handler);`,
    `app.use("/static/${R}");`,
    `router.get("users/:id/${R}")`,
    `@app.route("/reset/<token>/${R}")`,
    'app.get("/users/:id/tokens", handler);',
  ])("Fallo 56: %s no cambia", (line) => {
    kept(line);
  });
});

describe("Fallo 57: una clave de formato conocido pegada a un escape", () => {
  it("Fallo 57: lo que no es de un formato conocido se tapa entero, como lo tapaba la 3.6", () => {
    hidden(`const c = "a%«2B${RANDOM.mixed.slice(0, 30)}»";`);
  });

  it.each(["\\u0022", "\\x3d", "%3D", "%20", "\\u003d", "\\\\u0022", "%22"])(
    "Fallo 57: detrás de %s",
    (sequence) => {
      for (const secret of [GH, KNOWN.aws.join(""), `npm_${"a1B2c3".repeat(6)}`]) {
        hidden(`const q = "a${sequence}«${secret}»";`);
      }
    },
  );
});

const BODY = "A".repeat(64);
const TAIL = "QmFzZTY0==";
const pem = (line: (text: string) => string) =>
  [
    line("-----BEGIN RSA PRIVATE KEY-----"),
    line(`«${BODY}»`),
    line(`«${TAIL}»`),
    line("-----END RSA PRIVATE KEY-----"),
  ].join("\n");

describe("Fallo 58: una clave privada montada línea a línea", () => {
  it.each([
    ['sb.AppendLine("…");', (text: string) => `sb.AppendLine("${text}");`],
    ['lines.append("…")', (text: string) => `lines.append("${text}")`],
    ["  lines.push('…');", (text: string) => `  lines.push('${text}');`],
    ['sb.append("…\\n");', (text: string) => `sb.append("${text}\\n");`],
    ['sw.WriteLine(@"…");', (text: string) => `sw.WriteLine(@"${text}");`],
  ] as const)("Fallo 58: %s", (_, line) => {
    hidden(pem(line));
    expect(redactSecrets(pem(line).replace(/[«»]/g, "")).count).toBeGreaterThan(0);
  });
});

describe("Fallo 68: una clave privada escrita como lista de YAML", () => {
  it.each([
    ["sin comillas", (text: string) => `  - ${text}`],
    ["con comillas", (text: string) => `  - "${text}"`],
    ["con comillas simples", (text: string) => `- '${text}'`],
  ] as const)("Fallo 68: %s", (_, line) => {
    hidden(`key:\n${pem(line)}`);
  });
});

describe("Fallo 59: `</` dentro de una clave no la corta", () => {
  it.each([
    'password = "«Xk9</aK»"',
    'var password = "«Xk9</aK»";',
    "password = '«Xk9</aK»'",
    "const password = `«Xk9</aK»`;",
    'password: "«Xk9</a>K»"',
    "# docker run -e PASSWORD=«Xk9</aK» app",
  ])("Fallo 59: %s", (line) => {
    hidden(line.replace("K", K));
  });

  it("Fallo 59: la etiqueta de un comentario XML sigue sin taparse", () => {
    expectDoor(redactSecrets, "/// <c>Server=db;Password=«Zq7-k3y»</c>");
    expectDoor(redactSecrets, "/// <summary>\n/// Server=db;Password=«Zq7-k3y»</summary>");
    expectDoor(redactSecrets, "<c>Server=db;Password=«Zq7-k3y»</c>");
  });
});

describe("Fallo 65: un ancla o una etiqueta de YAML delante del valor", () => {
  it.each([
    "password: &p «K»",
    'password: !!str "«K»"',
    "client_secret: !Ref «K»",
    "password: !!str «K»",
    'password: &db-1 "«K»"',
    "password: !vault «K»",
    "password: &a !!str «K»",
    "  api_key: &k '«K»'",
  ])("Fallo 65: %s", (line) => {
    hidden(filled(line));
  });

  it.each([
    "password: *pw",
    "password: !Ref DbPassword",
    "const a = { password: !isValid };",
    "const a = { secret: !!value };",
    "const b = { token: !token ? 1 : 2 };",
  ])("Fallo 65: %s no cambia", (line) => {
    kept(line);
  });
});

describe("Fallo 96: un índice entre el nombre y el `=`", () => {
  it.each([
    'passwords["admin"] = "«K»"',
    "secrets[0] = '«K»'",
    "self.secrets[name] = '«K»'",
    'apiKeys["prod"] = "«K»";',
    'tokens[i] = "«K»";',
    'config.passwords[user.id] = "«K»";',
    '_secrets[env] = "«K»";',
    'passwords[0][1] = "«K»"',
    'config["password"] = "«K»"',
  ])("Fallo 96: %s", (line) => {
    hidden(filled(line));
  });

  it.each([
    'tokens[i] = "if"',
    "secrets[name] = value",
    'if (passwords[i] == "") {}',
    'password[0] = "a"',
    'token[key] = "keyword"',
  ])("Fallo 96: %s no cambia", (line) => {
    kept(line);
  });

  it("Fallo 96: ni en el modelo ni en el zip", async () => {
    const { everything } = await outputs({
      "a.py": `class A:\n    def run(self, name, value=None):\n        passwords["admin"] = "${K}"\n\nSECRETS = {}\nSECRETS["a"] = "${K}"\n`,
      "b.ts": `export const passwords: Record<string, string> = {};\npasswords["admin"] = "${K}";\n`,
    });
    expect(everything).not.toContain(K);
  });
});

describe("Fallo 97: la clave en una asignación múltiple", () => {
  it.each([
    'password, user = "«K»", "bob"',
    'user, password = "bob", "«K»"',
    'a, password, b = "x", "«K»", "y"',
    '(user, password) = "«admin»", "«K»"',
    '(password, user) = ("«K»", "bob")',
    'const [password, user] = ["«K»", "bob"];',
    '[user, password] = ["bob", "«K»"];',
    'var (password, user) = ("«K»", "bob");',
    '(string user, string password) = ("bob", "«K»");',
    'let [a, password, b] = ["x", "«K»", "y"];',
  ])("Fallo 97: %s", (line) => {
    hidden(filled(line));
  });

  it.each([
    'connect(password, user="admin")',
    'connect(\n    password, host="db.internal"\n)',
    "password, user = get_credentials()",
    "const [password, setPassword] = useState('');",
  ])("Fallo 97: %s no cambia", (line) => {
    kept(line);
  });
});

const SUM = `sha512-${R}${R}==`;
const LOCK = (name: string) =>
  `{\n  "node_modules/${name}": {\n    "version": "1.0.0",\n    "resolved": "https://registry.a.test/x.tgz",\n    "integrity": "${SUM}"\n  }\n}`;

describe("Fallo 98: la suma de un paquete que se llama `token` o `password`", () => {
  it.each(["@auth/token", "token", "@x/password", "client-secret"])(
    "Fallo 98: %s no cambia",
    (name) => {
      kept(LOCK(name));
    },
  );

  it.each([
    `{ "token": { "value": "«${K}»" } }`,
    `{ "token": "«sha1-${K}»" }`,
    `{ "password": { "integrity": "«${K}»" } }`,
  ])("Fallo 98: %s sigue tapada", (marked) => {
    expect(redactSecrets(marked.replace(/[«»]/g, "")).text).not.toContain(K);
  });
});

describe("Fallo 99: un `Bearer` corto", () => {
  it.each([
    "Authorization: Bearer «Verano.2024»",
    'headers = {"Authorization": "Bearer «Verano.2024»"}',
    "curl -H 'Authorization: Bearer «abc123»' https://a.test",
    "Bearer «K»",
  ])("Fallo 99: %s", (line) => {
    hidden(filled(line));
  });

  it.each([
    "Bearer authentication",
    "Bearer token",
    "Authorization: Bearer <token>",
    "const h = `Bearer ${token}`;",
    "Authorization: Bearer $TOKEN",
    "Bearer your_token_here",
    "Bearer tokens (RFC 6750), see Bearer RFC6750",
    "OAuth Bearer v2.0",
  ])("Fallo 99: %s no cambia", (line) => {
    kept(line);
  });
});

const MIGRATION = "a1b2c3d4e5f6_add_user_table_and_index";

describe("Fallo 109: el nombre de un módulo no es una clave", () => {
  it("Fallo 109: intacto en la referencia y en los diagramas, y sin aviso", async () => {
    const { model, everything, warned } = await outputs({
      [`app/versions/${MIGRATION}.py`]: "def upgrade():\n    pass\n",
      "app/main.py": `from app.versions.${MIGRATION} import upgrade\n\nupgrade()\n`,
    });
    expect(warned).toEqual([]);
    expect(model.modules.map(({ name }) => name).join(" ")).toContain(MIGRATION);
    expect(everything).not.toContain("***");
  });

  it("Fallo 109: las claves de dentro, tapadas como hoy", async () => {
    const { everything, warned } = await outputs({
      [`app/versions/${MIGRATION}.py`]: `def upgrade(password="${K}"):\n    pass\n`,
    });
    expect(warned).toHaveLength(1);
    expect(everything).not.toContain(K);
  });

  it("Fallo 109: una clave de formato conocido como nombre de archivo sigue tapada", async () => {
    const { model } = await outputs({ [`src/${GH}.ts`]: "export const a = 1;\n" });
    expect(model.modules.map(({ name }) => name).join(" ")).not.toContain(GH);
  });
});

describe("Fallo 119: `-p` de mysql en una lista con una lectura de entorno delante", () => {
  it.each([
    '["mysqldump", "-h", os.environ["DB_HOST"], "-p«K»"]',
    '["mysql", "-u", process.env.USER, "-p«K»"]',
    'subprocess.run(["mysql", "-h", os.getenv("H", "db"), "-p«K»"])',
    'spawn("mysql", ["-h", cfg["host"], "-p«K»"]);',
    '["sshpass", env["FILE"], "-p", "«K»", "ssh", "a@b"]',
  ])("Fallo 119: %s", (line) => {
    hidden(filled(line));
  });

  it.each([
    '["mysql", "-h", os.environ["DB_HOST"], "-p", "mydb"]',
    'spawn("mysql", ["-h", process.env.HOST, "-P", "3306"]);',
  ])("Fallo 119: %s no cambia", (line) => {
    kept(line);
  });

  it("Fallo 119: oculta en el código que se analiza", () => {
    expectHidden(filled('run(["mysql", env("H"), "-p«K»"])'));
  });
});
