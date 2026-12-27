// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// La 3.8: las formas habituales que la 3.6 dejaba a la vista. Lo marcado con «…» se tiene que tapar.
// Las claves son falsas y se montan por trozos: el repositorio es público y tiene escáner.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { hideSecrets, maskHidden } from "../src/security/redact";
import { expectKept, expectMasked, written } from "./secrets-helpers";

const join = (...parts: string[]) => parts.join("");

/** Con letras, cifras y signo. */
const P = join("hunt", "er2!");
/** Con pinta de clave: 8 o más, con letras y cifras. */
const K = join("k3y", "v4lue99");
/** Solo letras, con la palabra dentro. */
const S = join("super", "secret");
const D = join("dev", "-", "secret");
const T = join("test", "-", "token");

/** Una orden suelta solo puede estar, en un archivo de código, en una cadena o un comentario. */
const asComment = (text: string) => `"""\n${text}\n"""`;

/** En un archivo entero tampoco queda, y no se mueven líneas. */
function expectHidden(marked: string): void {
  const isLoose = /^(?:docker |curl |https:|mysql|sshpass |app |\/usr\/|host=|password=«| +- run:)/;
  const text = written(isLoose.test(marked) ? asComment(marked) : marked);
  const hidden = hideSecrets(text);
  expect(hidden).toHaveLength(text.length);
  const masked = maskHidden(hidden).text;
  expect(masked.split("\n")).toHaveLength(text.split("\n").length);
  for (const [, secret = ""] of marked.matchAll(/«([^»]*)»/g)) {
    expect(masked).not.toContain(secret);
  }
}

describe("R1: tras contraseña o secreto, los valores de solo letras con la palabra", () => {
  it.each([
    [`password = "«${S}»"`, 1],
    [`const passwd = '«${D}»';`, 1],
    [`pwd: "«${T}»"`, 1],
    [`passphrase = "«${S}»"`, 1],
    [`SECRET_KEY = "«${D}»"`, 1],
    [`const clientSecret = "«${D}»";`, 1],
    [`var password = "«${S}»";`, 1],
    [`{"db_password": "«${S}»"}`, 1],
    [`DB_PASSWORD = "«${"changeMe" + "Password"}»"`, 1],
    [`client_secret: «${D}»`, 1],
    [`DB_PASSWORD=«${S}»`, 1],
    [`SECRET_KEY = os.getenv("SECRET_KEY", "«${D}»")`, 1],
    [`secret: process.env.JWT_SECRET ?? "«${D}»"`, 1],
    [`{ password: isDev ? "«${D}»" : "«prod-${S}»" }`, 2],
    [`secrets = ["«${D}»", "«${join("test-", "secret")}»"]`, 2],
    [`password = {"admin": "«${S}»"}`, 1],
    [`auth=("bob", "«${S}»")`, 1],
    [`docker run -e DB_PASSWORD=«${S}» app`, 1],
    [`https://a.test/login?password=«${S}»&page=2`, 1],
    [`curl -u admin:«${S}» https://a.test`, 1],
    [`password = "«${join("Secret", "Sauce")}»"`, 1],
  ])("R1 de la 3.8: %j", (marked, count) => {
    expectMasked(marked, count);
    // En un archivo de código, un valor sin comillas es un identificador y no se toca.
    const isUnquoted = /^(?:client_secret: |DB_PASSWORD=)/.test(marked);
    if (isUnquoted) expect(hideSecrets(written(marked))).toBe(written(marked));
    else expectHidden(marked);
  });
});

describe("R2: los que solo nombran un campo se quedan", () => {
  it.each([
    'password = "password"',
    'password = "secret"',
    'secret_key = "secret_key"',
    'secret = "client_secret"',
    'password: "confirm_password"',
    'password: "confirmPassword"',
    'const password = "newPassword";',
    'password: "Password"',
    '"password": "New-Password"',
    'password: "current-password"',
    'forgotPassword: "forgot-password"',
    'resetPassword: "reset-password"',
    'changePassword: "ChangePasswordPage"',
    'password: "PasswordInput"',
    'secret: "access-token"',
    'password = "user_password"',
    'password: "api-secret-key"',
    'secret: "X-Client-Secret"',
    'const jwtSecretKey = "JWT_SECRET";',
    "PASSWORD=password",
    "secret: auth-token",
  ])("R2 de la 3.8: %j", (text) => {
    expectKept(text);
  });
});

describe("R3: tras token o clave de API no cambia nada", () => {
  it.each([
    'token = "access-token"',
    'API_KEY_HEADER = "x-api-key"',
    'const token = "my-secret-token";',
    `api_key = "${D}"`,
    `apiKey: "${S}"`,
    'token: "password-reset-token"',
    `TOKEN=${T}`,
    `secretToken = "${D}"`,
  ])("R3 de la 3.8: %j", (text) => {
    expectKept(text);
  });
});

describe("R4: un nombre de clave acabado en número", () => {
  it.each([
    [`password2 = "«${P}»"`, 1],
    [`API_KEY_1 = "«${K}»"`, 1],
    [`const secret3 = "«${D}»";`, 1],
    [`{"password2": "«${P}»"}`, 1],
    [`password_2: «${P}»`, 1],
    [`API_KEY_1=«${K}»`, 1],
    [`connect(user="bob", password2="«${P}»")`, 1],
    [`const config = { apiKey2: "«${K}»" };`, 1],
    [`key = os.getenv("API_KEY_1", "«${K}»")`, 1],
    [`docker run -e DB_PASSWORD2=«${P}» app`, 1],
    [`https://a.test/v1?api_key_2=«${K}»`, 1],
    [`secret1: str = "«${P}»"`, 1],
    [`passwords2 = ["«${P}»", "«${K}»"]`, 2],
    [`curl -H "X-Api-Key-2: «${K}»" https://a.test`, 1],
  ])("R4 de la 3.8: %j", (marked, count) => {
    expectMasked(marked, count);
    expectHidden(marked);
  });

  it("R4 de la 3.8: una propiedad de C# acabada en número", () => {
    expectMasked(`public string Password2 { get; set; } = "«${P}»";`, 1, [true]);
  });

  it.each([
    'password2 = os.environ["P2"]',
    "password2 = password1",
    'password2: ""',
    'password2 = "password"',
    'sha256 = "abc123def456"',
    'password2fa = "abc123def456"',
    'token2: "access-token"',
  ])("R4 de la 3.8, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R5: lo que se compara con un nombre de clave", () => {
  it.each([
    [`if password == "«${P}»":`, 1],
    [`if (password === "«${P}»") {`, 1],
    [`if ("«${P}»" === password) {`, 1],
    [`ok = password != '«${P}»'`, 1],
    [`if (req.body.password !== "«${P}»") return;`, 1],
    [`if (user?.apiKey == "«${K}»") {`, 1],
    [`if password is "«${P}»":`, 1],
    [`if password is not "«${P}»":`, 1],
    [`if "«${P}»" == self.password:`, 1],
    [`if (password.Equals("«${P}»")) {`, 1],
    [`if ("«${P}»".Equals(user.Password)) {`, 1],
    [`if (string.Equals(password, "«${P}»", StringComparison.Ordinal)) {`, 1],
    [`if request.form.get("password") == "«${P}»":`, 1],
    [`if (data["api_key"] == "«${K}»") {`, 1],
    [`if (password === "«${S}»") {`, 1],
    [`if (clientSecret == \`«${P}»\`) {`, 1],
    [`assert password2 == "«${P}»"`, 1],
    [`if (token === "«${K}»") {`, 1],
  ])("R5 de la 3.8: %j", (marked, count) => {
    expectMasked(marked, count);
    expectHidden(marked);
  });

  it.each([
    'if (typeof token === "function") {',
    'if (typeof password !== "undefined") {',
    'if (token === "--port") {',
    'if token == "-p":',
    'if password == "":',
    "if password == confirm_password",
    'if (password === "password") {',
    'if (token === "keyword") {',
    'if token == "else":',
    'if (field.name === "password") {',
    'if (input.type == "password") {',
    'if type(password) == "abc123xyz":',
    'if (secret.kind === "Opaque-v1x") {',
    "The password is 'required1x'",
    'if (token.type === "NumericLiteral") {',
    'if (password === null || password === "null") {',
    'if (apiKey === "api-key") {',
  ])("R5 de la 3.8, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R6: una clave como argumento", () => {
  it.each([
    [`headers.set("x-api-key", "«${K}»")`, 1],
    [`form.append("password", "«${P}»");`, 1],
    [`localStorage.setItem('token', '«${K}»');`, 1],
    [`new Claim("password", "«${P}»")`, 1],
    [`data.append("client_secret", "«${S}»")`, 1],
    [`await page.fill("#password", "«${P}»");`, 1],
    [`headers.set(\n  "x-api-key",\n  "«${K}»",\n);`, 1],
    [`request.SetHeader("X-Auth-Token", "«${K}»");`, 1],
    [`params.set("api_key_2", "«${K}»")`, 1],
    [`user.setPassword("«${K}»")`, 1],
    [`SetApiKey("«${K}»");`, 1],
    [`client.with_token("«${K}»")`, 1],
    [`manager.reset_password(user, "«${K}»")`, 1],
  ])("R6 de la 3.8: %j", (marked, count) => {
    expectMasked(marked, count);
    expectHidden(marked);
  });

  it.each([
    'getQueueToken("audio")',
    'secret("PAYMENTS_WEBHOOK_SECRET")',
    'getToken("S3_SECRET_KEY")',
    'setPassword("letmeinnow")',
    'createSecret("sha256-hmac")',
    'tokenize("abc12345xyz")',
    'form.append("password", "")',
    'form.append("password", "password")',
    'const password = t("password", "Contraseña");',
    'omit(user, "password", "salt")',
    'User.objects.values("password", "email")',
    'select("id", "password", "createdAt")',
    'const fields = ["password", "abc12345"];',
    'FIELDS = ("password", "abc12345")',
    'return ("password", "abc12345")',
    'setError("password", "required")',
    'ModelState.AddModelError("Password", "Invalid");',
    'emit("token", "expired")',
    'highlight.add("token", "comment")',
    'headers.set("x-api-key", apiKey)',
    'headers.set("x-api-key", "x-api-key")',
    'cy.contains("Enter your password", "abc12345")',
  ])("R6 de la 3.8, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R7: las opciones de una orden", () => {
  it.each([
    [`mysql -u root -p«${P}» shop`, 1],
    [`mysqldump -h db -p«${P}» shop > copia.sql`, 1],
    [`/usr/bin/mariadb -uroot -p'«${P}»'`, 1],
    [`docker login -u bob -p «${P}» registry.a.test`, 1],
    [`docker login -p«${P}»`, 1],
    [`docker login a.test/docker -u bob -p «${P}»`, 1],
    [`docker login a.test/mysql -u bob -p «${P}»`, 1],
    [`mysql -h mysql -u root -p«${P}» shop`, 1],
    [`run(["docker", "login", "a.test/docker", "-p", "«${P}»"])`, 1],
    [`sshpass -p «${P}» ssh bob@a.test`, 1],
    [`sshpass -p«${P}» ssh bob@a.test`, 1],
    [`app --password «${P}»`, 1],
    [`app --password=«${P}» --port 80`, 1],
    [`app --password "«${P}»"`, 1],
    [`app --password \\\n  «${P}»`, 1],
    [`app --password «${S}»`, 1],
    [`args = ["--password", "«${P}»"]`, 1],
    [`spawn("app", [\n  '--password',\n  '«${P}»',\n]);`, 1],
    [`subprocess.run(["sshpass", "-p", "«${P}»", "ssh", host])`, 1],
    [`run(["docker", "login", "-u", "bob", "-p", "«${P}»"])`, 1],
    [`run(["mysql", "-uroot", "-p«${P}»"])`, 1],
    [`const cmd = "mysql -uroot -p«${P}» shop";`, 1],
    [`# mysql -u root -p«${P}»`, 1],
    [`      - run: echo ok && docker login -u bob -p «${P}»`, 1],
  ])("R7 de la 3.8: %j", (marked, count) => {
    expectMasked(marked, count);
    expectHidden(marked);
  });

  it.each([
    "docker run -p 8080:80 nginx",
    "docker run --name mysql -p3306:3306 mysql:8",
    "docker run --name mysql -p 3306:3306 mysql:8",
    "app --password $PASSWORD",
    'app --password "${DB_PASSWORD}"',
    "app --password=$$DB_PASSWORD",
    "app --password $env:DB_PASSWORD",
    "app --password ${{ secrets.DB_PASSWORD }}",
    "app --password <password>",
    "app --password PASSWORD",
    "mysql -u root -p shop",
    "mysql -u root -p",
    "mysql -u root -p$MYSQL_ROOT_PASSWORD shop",
    "mysql -P 3306 -h db",
    "sshpass -e ssh -p 2222 bob@a.test",
    "sshpass -f /run/pass ssh -p 2222 bob@a.test",
    "echo $P | docker login -u bob --password-stdin",
    "docker login -u bob && docker run -p 8080:80 nginx",
    "app --password-file /run/secrets/db",
    "Use --password with your account",
    "  --password        Password for the user",
    "mkdir -p dist/assets",
    "ssh -p 2222 bob@a.test",
    "mysql -h db | grep -p1234abcd",
    'args = ["--password", password]',
    'program.option("--password", "password")',
  ])("R7 de la 3.8, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R8: archivos de configuración", () => {
  it.each([
    [`passwords:\n  - «${P}»\n  - "«${K}»"\n  - \${A}\nuser: bob`, 2],
    [`db:\n  passwords:\n  - '«${P}»' # admin\n\n  # otro\n  - «${S}»`, 2],
    [`api_keys:\n  - «${K}»`, 1],
    [`password: |\n  «${P}»\n  «segunda línea»\nuser: bob`, 1],
    [`- password: >-\n      «una frase con espacios»\n  user: bob`, 1],
    [`DB_PASSWORD: |2\r\n    «${P}»\r\nnext: 1`, 1],
    [`<password>«${P}»</password>`, 1],
    [`<DbPassword type="plain">«${P}»</DbPassword>`, 1],
    [`<client_secret>\n    «${S}»\n</client_secret>`, 1],
    [`<password><![CDATA[«${P}»]]></password>`, 1],
    [`<add key="ApiKey" value="«${K}»" />`, 1],
    [`<add value='«${P}»' key='Smtp:Password'/>`, 1],
    [`<property name="hibernate.connection.password" value="«${P}»"/>`, 1],
    [`host=db user=app password=«${P}» dbname=shop`, 1],
    [`password=«${P}» host=db port=5432`, 1],
    [`dsn = "host=db password='«${P}»' user=app"`, 1],
    [`conn = psycopg2.connect("dbname=shop user=app password=«${S}»")`, 1],
  ])("R8 de la 3.8: %j", (marked, count) => {
    expectMasked(marked, count);
    expectHidden(marked);
  });

  it.each([
    "<password></password>",
    "<password>${db.pass}</password>",
    "<password>{{ db_pass }}</password>",
    "<password>$(DbPassword)</password>",
    "<Password>password</Password>",
    "<password>Enter your password</password>",
    "<token>keyword</token>",
    '<add key="ApiKey" value="" />',
    '<add key="ApiKey" value="${API_KEY}" />',
    '<add key="Theme" value="dark1234" />',
    '<input type="password" name="password" value="" />',
    "passwords:\n  - ${A}\n  - <tu-clave>",
    "password: |\n  ${DB_PASSWORD}\nuser: bob",
    "services:\n  app:\n    secrets:\n      - db_password\n      - jwt_secret\n      - server-cert",
    "jobs:\n  a:\n    uses: ./b.yml\n    secrets: inherit",
    "imagePullSecrets:\n  - name: regcred1x",
    "tokens:\n  - if\n  - else",
    "passwords:\n  - name: admin1234\n    length: 12",
    "passwords:\nother:\n  - abc12345",
    "host=db user=app password=$PGPASSWORD",
    "def connect(host=host, password=password)",
  ])("R8 de la 3.8, se queda: %j", (text) => {
    expectKept(text);
  });

  it("R8 de la 3.8: un bloque de 10.000 líneas se tapa entero, como una sola clave", () => {
    const text = `password: |\n${`  ${P}\n`.repeat(10_000)}user: bob`;
    const result = redactSecrets(text);
    expect(result.count).toBe(1);
    expect(result.text).not.toContain(P);
    expect(result.text.split("\n")).toHaveLength(text.split("\n").length);
    expect(result.text.endsWith("user: bob")).toBe(true);
  });
});

/** Por trozos: GitHub puede bloquear el push. */
const SLACK_PATH = join("T0A1B2C3D/", "B0A1B2C3D/", "a1B2c3D4".repeat(3));
const SLACK_TRIGGER = join("T0A1B2C3D/", "1234567890/", "a1B2c3D4".repeat(3));
const DISCORD_PATH = join("123456789012345678/", "aB3_cD4-".repeat(8));

describe("R9: dos sitios más y dos formatos", () => {
  it.each([
    [`auth = HTTPDigestAuth("bob", "«${P}»")`, 1],
    [`requests.get(url, auth=requests.auth.HTTPDigestAuth("bob", "«${S}»"))`, 1],
    [`NetworkCredential c = new("bob", "«${P}»");`, 1],
    [`private readonly NetworkCredential _mail = new ("bob", "«${P}»", "corp");`, 1],
    [`NetworkCredential? c = new(user, "«${P}»");`, 1],
    [`https://hooks.slack.com/services/«${SLACK_PATH}»`, 1],
    [`https://hooks.slack.com/triggers/«${SLACK_TRIGGER}»`, 1],
    [`https://hooks.slack.com/workflows/«${SLACK_TRIGGER}»`, 1],
    [`https://discord.com/api/webhooks/«${DISCORD_PATH}»`, 1],
    [`const url = "https://discordapp.com/api/v10/webhooks/«${DISCORD_PATH}»";`, 1],
    [`# https://canary.discord.com/api/webhooks/«${DISCORD_PATH}»?wait=true`, 1],
  ])("R9 de la 3.8: %j", (marked, count) => {
    expectMasked(marked, count);
    expectHidden(marked);
  });

  it.each([
    'auth = HTTPDigestAuth("bob", password)',
    'NetworkCredential c = new(user, config["Smtp:Password"]);',
    "https://discord.com/api/webhooks/{webhook_id}/{webhook_token}",
    "https://discord.com/api/webhooks/${id}/${token}",
    "https://hooks.slack.com/services/T000/B000/XXXX",
  ])("R9 de la 3.8, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R11: las excepciones de antes siguen valiendo con las formas nuevas", () => {
  it.each([
    "if (password === process.env.ADMIN_PASSWORD) {",
    'if password == "changeme":',
    'form.append("password", "<tu-clave>")',
    'headers.set("x-api-key", "00000000-1111-2222-3333-444444444444")',
    `setToken("${"0123456789".repeat(4)}")`,
    'form.append("password", "/reset/password")',
    'app --password "changeme"',
    "passwords:\n  - changeme",
    "<password>changeme</password>",
    "password2: str",
    "password2: SecretStr",
  ])("R11 de la 3.8: %j", (text) => {
    expectKept(text);
  });
});

describe("R11: sin falsos positivos en archivos corrientes", () => {
  it.each([
    "      PGPASSWORD: $$PGPASSWORD",
    "  password: $db_password",
    '{ "secret": "Secreto" }',
    "kind: ServiceAccount\nsecrets:\n  - default-token-x7k2p\n  - builder-dockercfg-q9z",
    'useSecretStore("auth-storage-v2");',
    'app.UseTokenAuthentication("Bearer-v2");',
    'getTokenExpiry("2024-01-01T00:00:00Z");',
    'container.bind("secret", "SecretService")',
    'rules.add("password", "min:8|confirmed")',
    'rules.add("password", "required|string")',
    'kv.set("refresh_token", "refresh:user:1")',
    'queue.add("reset-password", "send-email")',
    'router.add("change-password", "ChangePasswordController@index")',
    "<PublicKeyToken>b77a5c561934e089</PublicKeyToken>",
  ])("R11 de la 3.8: %j", (text) => {
    expectKept(text);
  });

  it.each([
    [`POSTGRES_PASSWORD: «${S}»`, 1],
    [`secrets:\n  - «${K}»`, 1],
    [`setPassword("«Summer-2024»");`, 1],
  ])("R6 y R8 de la 3.8, se sigue tapando: %j", (marked, count) => {
    expectMasked(marked, count);
  });
});

describe("R12: tapar no mueve líneas, es como una sola vez y una clave partida cuenta una", () => {
  const ALL = [
    `password = "${S}"`,
    `password2 = "${P}"`,
    `if password == "${P}":`,
    `headers.set("x-api-key", "${K}")`,
    // En un comentario: en el código, una orden suelta no se mira.
    `# mysql -p${P} shop`,
    `passwords:\n  - ${P}`,
    `<password>${P}</password>`,
    `HTTPDigestAuth("bob", "${P}")`,
    `https://discord.com/api/webhooks/${DISCORD_PATH}`,
  ].join("\n\n");

  it("R12 de la 3.8: una de cada tipo, contadas", () => {
    for (const extended of [false, true]) {
      const once = redactSecrets(ALL, { extended });
      expect(once.count).toBe(9);
      expect(once.text.split("\n")).toHaveLength(ALL.split("\n").length);
      expect(redactSecrets(once.text, { extended })).toEqual({ text: once.text, count: 0 });
      expect(maskHidden(hideSecrets(ALL, { extended })).count).toBe(9);
    }
  });

  it("R12 de la 3.8: comillas sueltas y texto raro antes no la desactivan", () => {
    const before = ['s.replace(/"/g, ""); ', "const re = /'/; ", "// it's ", '"', "`", "/* "];
    for (const noise of before) {
      for (const text of [
        `${noise}if (password === "${P}") {`,
        `${noise}form.append("password", "${P}")`,
        `${noise}mysql -p${P} shop`,
        `${noise}host=db password=${P}`,
      ]) {
        expect([text, redactSecrets(text).text.includes(P)]).toEqual([text, false]);
      }
    }
  });
});

const Q = join("Zq7ab", "cd34ef");

describe("R6: las excepciones solo valen si el valor no tiene pinta de clave", () => {
  it.each([
    `config.set("sendGridApiKey", "«${K}»")`,
    `params.set("verify_token", "«${K}»")`,
    `vault.put("requestSecret", "«${K}»")`,
    `config.set("check_secret_key", "«${K}»")`,
    `errorTracker.setOption("api_key", "«${K}»")`,
    `ErrorReporter.configure("apiKey", "«${K}»")`,
    `headers.set("x-api-key", "«live:${K}»")`,
    `form.append("password", "«admin:${K}»")`,
    `auth.validate("password", "«${P}»")`,
  ])("R6 de la 3.8: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R1: en una línea de configuración, sin comillas", () => {
  it.each([
    `password: «${join("Super", "Secret")}»`,
    `POSTGRES_PASSWORD: «${join("super", "Secret")}»`,
    `services:\n  db:\n    environment:\n      POSTGRES_PASSWORD: «${join("super", "Secret")}»\n`,
    `services:\n  db:\n    environment:\n      # la de la base\n      password: «${S}»\n      user: ada\n`,
    `\`\`\`yaml\npassword: «${join("Super", "Secret")}»\n\`\`\``,
    `secret: «${join("jwt", "secret")}»`,
  ])("R1 de la 3.8: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

/** Identificadores y tipos sin comillas: ni el adaptador ni quien lee los ve cambiados. */
const CODE = [
  `const c = {\n  user: dbuser,\n  password: ${join("db", "password")}\n};\n`,
  `{\n  user: dbuser,\n  password: ${join("db", "password")}\n}`,
  `const c = {\n  secret: ${join("jwt", "secret")}\n};\n`,
  `class User:\n    name: str\n    password: ${join("default", "password")}\n`,
  `class User:\n    password: ${join("Default", "Password")}\n`,
  `interface User {\n  password: ${join("Secret", "Password")}\n}\n`,
  `def login(\n    user: str,\n    password: ${join("default", "password")}\n):\n    pass\n`,
];

describe("R11: en el código, un valor sin comillas no es una clave", () => {
  it.each([
    ...CODE,
    `password = ${join("db", "password")}\n`,
    `export const c = {\n  DB_PASSWORD: ${join("db", "Password")}\n};\n`,
  ])("R11 de la 3.8: %j", (text) => {
    for (const extended of [false, true]) {
      expect(hideSecrets(text, { extended })).toBe(text);
    }
  });

  it.each(CODE)("R11 de la 3.8, en un texto suelto: %j", (text) => {
    expectKept(text);
  });
});

describe("R2: tras una contraseña, de `EN_MAYUSCULAS` solo se queda lo hecho de palabras", () => {
  it.each([
    `password = "«${join("SUPER_", "SECRET")}»"`,
    `password = "«${join("DEV_", "SECRET")}»"`,
    `ADMIN_PASSWORD: «${join("ADMIN_", "SECRET")}»`,
  ])("R2 de la 3.8: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it.each([
    'jwtSecretKey = "JWT_SECRET"',
    'secret("PAYMENTS_WEBHOOK_SECRET")',
    'password = os.getenv("DB_PASSWORD")',
    'const password = process.env["DB_PASSWORD"];',
    'password = os.environ["DB_PASSWORD"]',
    'SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY")',
    'var password = Environment.GetEnvironmentVariable("DB_PASSWORD");',
    'secret = config["APP_SECRET"]',
    "env:\n  - name: DB_PASSWORD\n    valueFrom:\n      secretKeyRef:\n        name: db-secret\n        key: password",
    "password: ${DB_PASSWORD}",
  ])("R2 de la 3.8, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R8: en una cadena separada por espacios, el valor llega al blanco o a la comilla", () => {
  it.each([
    `host=db user=app password=«${join("Zq7ab;", "cd34ef")}»`,
    `host=db user=app password=«${join("Zq7ab,", "cd34ef")}»`,
    `dsn = "host=db password=«${join("Zq7ab(", "cd34ef")}» user=app"`,
  ])("R8 de la 3.8: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it.each(["connect(host=db, user=app, password=password)", "f(host=h password=password)"])(
    "R8 de la 3.8, se queda: %j",
    (text) => {
      expectKept(text);
    },
  );
});

describe("R8: XML con signos dentro", () => {
  it.each([
    `<password><![CDATA[«${join("Zq7ab<", "cd34ef")}»]]></password>`,
    `<password>«${join("Zq7ab>", "cd34ef")}»</password>`,
  ])("R8 de la 3.8: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R8: YAML con etiquetas y anclas", () => {
  it.each([
    `password: !!str |\n  «${Q}»\n`,
    `password: &pw |\n  «${Q}»\n`,
    `passwords: &p\n  - «${Q}»\n`,
    `passwords: !vault\n  - «${Q}»\n`,
    `password: !vault |\n  «${Q}»\n`,
  ])("R8 de la 3.8: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R5 y R6: la parte fija de una plantilla y los diccionarios de C#", () => {
  it.each([
    `if (password === \`«${P}»\${salt}\`) {}`,
    `var d = new Dictionary<string, string> { { "password", "«${P}»" } };`,
  ])("R5 y R6 de la 3.8: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it("R6 de la 3.8: en un diccionario, sin pinta de clave se queda", () => {
    expectKept('var d = new Dictionary<string, string> { { "password", "Required" } };');
  });
});

describe("R7: la orden y sus argumentos en una lista aparte", () => {
  it.each([
    `spawn("mysql", ["-u", "root", "-p«${K}»"]);`,
    `execFile("sshpass", ["-p", "«${K}»", "ssh", "a@b"]);`,
    `spawn("docker", ["login", "-u", "bob", "-p", "«${K}»"]);`,
  ])("R7 de la 3.8: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

const W = join("Super", "Secret");

describe("R1: en un texto suelto, es configuración salvo señal de código", () => {
  it.each([
    `environment:\n  ConnectionStrings__Db: Server=db;Database=shop;\n  SA_PASSWORD: «${S}»`,
    `environment:\n  JAVA_OPTS: -Da=1;\n  SA_PASSWORD: «${S}»`,
    `db:\n  descripción: servidor\n  password: «${W}»`,
    `db prod:\n  password: «${W}»`,
    `paths:\n  /api/*: x\n  a@b: y\n  password: «${W}»`,
    `db:\n  hosts: [a,\n    b]\n  password: «${W}»`,
    `db:\n  labels: {a: 1,\n    b: 2}\n  password: «${W}»`,
    `{{- if .Values.x }}\n<<: *default\npassword: «${W}»\n{{- end }}`,
    `ENV A=1 DB_PASSWORD=«${S}»`,
    `RUN x\n    export DB_PASSWORD=«${S}»`,
    `Parameters:\n  DBPassword: «${S}»`,
  ])("R1 de la 3.8: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it.each([
    `type Login {\n  password: ${join("Secret", "Password")}\n}`,
    `input Login {\n  user: String!\n  password: ${join("secret", "password")}\n}`,
    `mutation login(\n  password: ${join("Secret", "Password")}\n)`,
    `Args:\n    secret: ${join("Hmac", "Secret")}`,
    `Attributes:\n    password: ${join("Hashed", "Password")}`,
    "password: string",
    "class A:\n    def f(self):\n        pass\n\n    password: defaultpassword",
  ])("R11 de la 3.8, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R6: dos nombres de variable seguidos no son una clave", () => {
  it.each([
    'check("DB_PASSWORD", "SMTP_PASSWORD")',
    'env.require("DB_PASSWORD", "REDIS_URL")',
    "Comprueba (`DB_PASSWORD`, `SMTP_PASSWORD`) antes.",
    "env.require(`DB_PASSWORD`, `REDIS_URL`)",
    'register("password", "Contraseña")',
  ])("R6 de la 3.8, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R6 y R8: restos", () => {
  const dashed = join("ab12-", "cd34-ef56");
  it.each([
    `errorTracker.setHeader("x-api-key", "«${dashed}»")`,
    `config.set("verifyToken", "«${dashed}»")`,
    `host=db options=a,b; password=«${join("Zq7ab;", "cd34ef")}»`,
    `<add key="ApiKey" value="«${join(K, ">x")}»" />`,
    `args:\n  - "--password"\n  # la de la base\n  - "«${P}»"`,
  ])("R6 y R8 de la 3.8: %j", (marked) => {
    expectMasked(marked, 1);
  });
});
