// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// La 3.10, bloque A. Las claves son falsas: `K` se cambia por una montada por trozos.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { hideSecrets, redactCode, redactComment } from "../src/security/redact";
import { expectDoor, hidden, K, kept, key } from "./secrets-review-helpers";

/** En un comentario y en un texto suelto, que es donde valen R1 y R2. */
function loose(marked: string): void {
  expectDoor(redactSecrets, marked);
  expectDoor(redactComment, marked);
}

describe("R1: una clave con letras y cifras tras su etiqueta, esté donde esté", () => {
  it.each([
    "Database password: K",
    "**Admin token**: K",
    "**DB password**: K",
    ":password: K",
    "a) password: K",
    "(password: K)",
    "Password (admin): K",
    "user: admin, password: K",
    "Database password = K",
    "La **password**: K",
    "_**password**_: K",
    "__**password**__: K",
    "_`API_KEY`_: K",
    "password **:** K",
    "[ ] password: K",
    "[password](url): K",
    "<b>password</b>: K",
    "Database password: K (solo en desarrollo)",
    "Database password: **K**",
    "**Admin token**: `K`",
    'Database password: "K"',
  ])("%s", (text) => loose(key(text)));

  it("R1: entre etiquetas, que se quedan en un texto suelto", () => {
    expectDoor(redactSecrets, key("Password: <b>K</b>"));
  });

  it("R1: con un año en medio, como `Verano-2024`", () => {
    loose("Database password: «Verano-2024»");
    loose("user: admin, password: «Summer2024Pass»");
  });

  it.each([
    "Database password: ver el gestor de claves",
    "# Admin token: ${TOKEN}",
    "the secret: sha256 hash",
    "Admin token: $ADMIN_TOKEN_2",
    "the token: %TOKEN_V2%",
    "Set the password: process.env.DB_PASSWORD_2",
    "the password: hashPassword2(input)",
    "f(token: InjectionToken)",
    "the password = hashedPassword1;",
    "const token = accessToken2;",
    "the token: DB_TOKEN_2",
    "GET /v1/{token:minlength(8)}",
    "the password: req.body['password1']",
    "Version=6.0.0.0, PublicKeyToken=adb9793829ddae60",
    "{ token: FixtureDep2, optional: true },",
  ])("R1: se queda %s", (text) => kept(text));
});

describe("R2: solo hasta el final de la línea, como `password: valor`", () => {
  it.each([
    "Database password: «hunterzorro»",
    "**Admin token**: «hunterzorro»",
    ":password: «hunterzorro»",
    "a) password: «hunterzorro»",
    "(password: «hunterzorro»)",
    "Password (admin): «hunterzorro»",
    "user: admin, password: «hunterzorro»",
    "◦ password: «hunterzorro»",
    "‣ password: «hunterzorro»",
    "– password: «hunterzorro»",
    "# Database password: «hunterzorro».",
  ])("%s", (text) => loose(text));

  it.each([
    "Database password: ver el gestor de claves",
    "Database password: string",
    "the token: InjectionToken",
    "- **token**: Token",
    "if not password: raise",
    "class Password: pass",
    "for password in passwords: check(password)",
    "with open(path) as token: pass",
    "Database password: ${DB_PASSWORD}",
    "Confirm your password: confirm_password",
  ])("R2: se queda %s", (text) => kept(text));
});

describe("R3: más nombres de clave", () => {
  it.each([
    'DB_PASS = "K"',
    'smtp_pass: "K"',
    'mail = { user: "a", pass: "K" }',
    'pass_word = "K"',
    'SECRET_KEY_BASE = "K"',
    'ENCRYPTION_KEY = "K"',
    'encryptionKey: "K"',
    '"SigningKey": "K"',
    'secretOrKey: "K"',
    'privateKey: "K"',
    'const privateKey = "K";',
    'contraseña = "K"',
    'const c = { "API key": "K" };',
    'if (privateKey === "K") {}',
    'key = process.env.SECRET_KEY_BASE || "K"',
    "DB_PASS=K",
    '<add key="SigningKey" value="K"/>',
  ])("%s", (text) => hidden(key(text)));

  it("R3: en una orden", () => {
    loose(key("-e SMTP_PASS=K"));
    expectDoor(redactCode, key("-e SMTP_PASS=K"));
  });

  it("R3: tras una contraseña con nombre nuevo, también la de solo letras", () => {
    hidden('DB_PASS = "«dev-secret»"');
    hidden('contraseña = "«hunterzorro»"');
  });

  it.each([
    "bypass: true",
    'compass: "north2024"',
    "pass: true",
    'test.pass("case 2024 works")',
    'render_pass("shadow2024")',
    'passport = "google2024"',
    'bypass = "north2024"',
    'privateKeyPath = "keys2024"',
    "private_key_id: string",
    "DB_PASS=$DB_PASS",
    "privateKey: fs.readFileSync(path)",
  ])("R3: se queda %s", (text) => kept(text));
});

describe("R4: órdenes y configuración", () => {
  it.each([
    "app --db-password K",
    "app --api-key K",
    "app --token K",
    "app --token=K",
    'run(["app", "--token", "K"])',
    "helm install x --set auth.password=K",
    "helm install x --set user=a,db.password=K",
    'terraform apply -var "db_password=K"',
    "terraform apply -var db_password=K",
    "npm run x -- DB_PASSWORD=K",
    "vercel env add API_TOKEN=K",
    "java -jar a.jar --settings.password=K",
    "setx API_KEY K",
    'setx /M API_KEY "K"',
    "redis-server --requirepass K",
    "redis-cli -h db -a K ping",
    "aws configure set aws_secret_access_key K",
    'gh secret set NAME --body "K"',
    "gh secret set NAME -b K",
    "//registry.npmjs.org/:_authToken=K",
    "ENV DB_PASSWORD K",
    "ENV SMTP_PASS K",
    "  - name: DB_PASSWORD\n    value: K",
    '  - name: DB_PASSWORD\n    value: "K"',
    '{ "name": "API_TOKEN", "value": "K" }',
  ])("%s", (text) => {
    loose(key(text));
    expectDoor(redactCode, key(text));
  });

  it("R4: una palabra tras `--requirepass` también es la clave", () => {
    loose("redis-server --requirepass «hunterzorro»");
    loose("  - name: DB_PASSWORD\n    value: «hunterzorro»");
  });

  it.each([
    "app --token $TOKEN",
    "app --token <token>",
    "app --api-key ${API_KEY}",
    "app --token-file /run/token",
    "Pass --token when calling the API",
    "docker build --secret id=npmrc,src=.npmrc .",
    "helm install x --set auth.password=$PASSWORD",
    "setx API_KEY %NEW_KEY%",
    'gh secret set NAME --body "$VALUE"',
    "//registry.npmjs.org/:_authToken=${NPM_TOKEN}",
    "ENV DB_PASSWORD_FILE /run/secrets/db",
    "ENV PASSWORD is required",
    "  - name: DB_PASSWORD\n    valueFrom:\n      secretKeyRef: db",
    "  - name: DB_PASSWORD\n    value: $(DB_PASSWORD)",
    '{ name: "password", value: "password" }',
    '{ name: "password", value: form.password }',
    "vercel env add API_TOKEN production",
  ])("R4: se queda %s", (text) => kept(text));

  it("R4: en un archivo de código, la orden solo en cadenas y comentarios", () => {
    hidden(key('// setx API_KEY K\nrun("redis-cli -a K");'));
    expect(hideSecrets("app --token abc123")).toBe("app --token abc123");
  });
});

describe("R5: lo que empieza por `my` y lleva cifras", () => {
  it.each([
    'password = "«MyPassword123»"',
    'client_secret: "«mySecret2024»"',
    'secret = "«myKey12345»"',
    "DB_PASSWORD=«MyPassword123»",
  ])("%s", (text) => hidden(text));

  it.each([
    'password = "my-secret"',
    'password = "mySecret"',
    'password = "my_password"',
    'token = "myToken123"',
  ])("R5: se queda %s", (text) => kept(text));
});

describe("R7: una comparación no es un tipo", () => {
  it("R7: `i<n|0>{} || …` se tapa", () => hidden(key('const token = i<n|0>{} || "K"')));
  it("R7: el tipo de `ref` sigue igual", () => hidden(key('const password = ref<string>("K")')));
});

describe("R6: los permisos y los tipos entre acentos graves se quedan", () => {
  it.each([
    "id-token: write",
    "  id-token: read",
    "id-token: none # OIDC",
    'secrets: ["get", "list"]',
    "secrets: [get, list]",
    '{ "id-token": "write" }',
  ])("%s", (text) => {
    kept(text);
    expectDoor(redactComment, text);
  });

  it.each(["- **password**: `string`", "password: `boolean`"])("198: %s", (text) => loose(text));

  it.each([
    "id-token: «write-all»",
    'secrets: ["get", "«hunterzorro»"]',
    'password = "«list»"',
    'client_secrets: "«read»"',
    "- **password**: `«hunterzorro»`",
  ])("R6: no es un permiso suelto: %s", (text) => loose(text));
});

describe("R8", () => {
  it.each([
    "currentToken = ['space', css.slice(pos, next)]",
    "currentToken = ['word', value]",
    "currentToken = ['at-word', content, pos]",
  ])("221: se queda %s", (text) => kept(text));

  it("221: una lista con claves sigue tapada", () => {
    hidden('currentToken = ["«hunterzorro»", value]');
    hidden(key('currentToken = ["«word»", "K"]'));
  });
});

describe("Ronda 1: lo que acaba como un nombre de clave y cifras", () => {
  it("R1: tras una contraseña, un nombre de clave y cifras es una clave", () => {
    loose(`Database password: «${["hunter2", "Token2"].join("")}»`);
  });

  it("R1: en el código se queda", () => {
    kept("const a = {\n  password: userPassword1,\n};");
  });
});

describe("Ronda 1: ante la duda, se tapa", () => {
  it.each(
    [
      ["Abc", "123", "Xyz"],
      ["Summer", "24", "Secret"],
      ["Admin", "-pass", "1"],
      ["Summer", "-Pass", "2024"],
      ["Lat", "in", "12345"],
    ].map((parts) => parts.join("")),
  )("R1: %s", (value) => loose(`Database password: «${value}» (solo pruebas)`));

  it.each([
    "password: SHA-256 hashed",
    "password: Uint8Array value",
    "secret: base64-encoded string",
    "token: Float32Array of samples",
  ])("R1: término técnico, se queda %s", (text) => kept(text));
});

describe("Ronda 1: donde cierra el comentario", () => {
  const word = ["hunter", "zorro"].join("");

  it.each([
    `def f():\n    '''Database password: «${word}»'''\n`,
    `/// <summary>Database password: «${word}»</summary>`,
    `/* password: «${word}»*/`,
    `/* password: «${word}» */ const a = 1;`,
  ])("R2: %s", (text) => expectDoor(redactSecrets, text));
});

describe("Ronda 1: `pass` a secas", () => {
  it.each([
    'auth: { user: "a", pass: "«hunterzorro»" }',
    'user: admin\npass: "«hunterzorro»"',
    'username = "a"\nhost = "h"\npass = "«hunterzorro»"',
    '{ pass: "«hunterzorro»", user: "a" }',
    "pass: K",
  ])("R3: %s", (text) => loose(key(text)));

  it.each([
    "pass: hunterzorro",
    'user: a\n\n\n\npass: "failed"',
    'const currentUser: string = x;\nresult = { pass: "failed" };',
  ])("R3: se queda %s", (text) => kept(text));
});

describe("Ronda 1: listas de YAML", () => {
  it.each(["--requirepass", "--token", "--api-key", "--password", "--db-password"])(
    "R4: %s",
    (option) => loose(`args:\n  - serve\n  - ${option}\n  - «${K}»\n`),
  );

  it.each(["- --token\n  - $TOKEN", "- --password\n  - --verbose", "- --token\n  - production"])(
    "R4: se queda %s",
    (items) => kept(`args:\n  ${items}\n`),
  );
});

describe("Ronda 1: `existing` solo libra a `existingSecret`", () => {
  it("R1: existingPassword", () => loose(key("**existingPassword**: K")));
});

describe("Ronda 1: leves", () => {
  it.each([
    "| Password: «hunterzorro»",
    "Database password: <b>«hunterzorro»</b>",
    "Database password: «Xk9q(Lm2v)Rt8w»",
  ])("%s", (text) => loose(text));

  it.each([
    "helm upgrade x --set auth.existingSecret=my-release-pg1",
    "app deploy --db-password secretref:db-pass-ref1",
    "helm upgrade x --set auth.existingSecret=Xk9qLm2vRt8w",
  ])("se queda %s", (text) => kept(text));
});

// La segunda lectura solo mira alrededor del nombre nuevo, y tiene que llegar hasta su valor.
describe("Ronda 1: el valor de un nombre nuevo, muchas líneas más abajo", () => {
  const lines = (line: string) => `${line}\n`.repeat(12);

  it.each([
    ["con sumas", `DB_PASS = "a1" +\n${lines('"b2" +')}"K"\n`],
    ["con sumas al principio", `DB_PASS = x\n${lines('+ "b2"')}+ "K"\n`],
    ["con barras", `DB_PASS = "a1" \\\n${lines('"b2" \\')}"K"\n`],
    ["con alternativas", `const DB_PASS = a ||\n${lines("b ||")}"K";\n`],
  ])("R3: %s", (_, text) => {
    const written = text.replace('"K"', `"${K}"`);
    for (const redact of [redactSecrets, redactComment]) {
      expect(redact(written).text).not.toContain(K);
    }
    expect(hideSecrets(written)).not.toContain(K);
  });
});
