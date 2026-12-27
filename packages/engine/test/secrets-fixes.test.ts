// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// Primera ronda de correcciones de la 3.6: lo que la revisión vio y no tenía prueba. Ante la duda se
// tapa (R13), y lo que se entiende que no es una clave se queda (R6 y R7).
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { hideSecrets, maskHidden } from "../src/security/redact";
import { expectKept, expectMasked, RANDOM } from "./secrets-helpers";

const long = `k3y${"a1B2".repeat(200)}`;

describe("R1 de la 1.5: una comilla suelta antes en la línea no esconde la clave", () => {
  it.each([
    's = s.replace(/"/g, ""); const password = "«hunter2!x»";',
    "const re = /'/; const password = '«hunter2!x»';",
    'var p = @"C:\\"; var password = "«hunter2!x»";',
    'const t = /`/; const password = "«hunter2!x»";',
    '// say "hi  password = "«hunter2!x»"',
    's = s.replace(/"/g, ""); const password = ["«hunter2!x»"];',
    'const re = /"/; fetch("/v1?api_key=«abc123x»");',
  ])("R1: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it.each([
    'const url = "token=" + token;',
    'const url = "token="+token+"&a=1";',
    'log("password=")',
    'const q = "password=" + user + " and more";',
  ])("R5: %j", (text) => {
    expectKept(text);
  });
});

describe("R1: la clave, aunque el valor no empiece por una cadena", () => {
  it.each([
    'password = 1 if x else "«hunter2!»"',
    'password = -1 or "«hunter2!»"',
    'const password = !ready ? "«hunter2!»" : null;',
    'password => ["«hunter2!»"]',
  ])("R1: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it("R1: una propiedad de C# con `=>` y un condicional", () => {
    expectMasked('public string Password => _debug ? "«d3v-pass»" : "«pr0d-pass»";', 2, [true]);
  });

  it.each([
    'users.map(token => token.type === "bearer2x" ? "a" : "b");',
    'list.filter(secret => secret.name !== "apiKey2x");',
  ])("R6: el parámetro de una flecha, %j", (text) => {
    expectKept(text);
  });
});

describe("R1 y R13: más niveles o líneas de los que se leen", () => {
  it.each([
    'password = (((((((((((("«hunter2!»"))))))))))))',
    'password = [[[[[[[[[[[["«hunter2!»"]]]]]]]]]]]]',
    'const secrets = {\n  help: `\n  1) first\n  `,\n  db: "«pr0d-Pass1!»",\n};',
  ])("R1: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it("R1: diez textos anidados sin cerrar no se llevan las líneas siguientes", () => {
    const text = `password = ${"[".repeat(12)}\nconst other = "abc123xyz";`;
    expectKept(text);
  });
});

describe("R6: textos hechos de palabras, argumentos de una función", () => {
  it.each([
    'password: api.url("v1/auth/reset-password"),',
    'const token = reverse("accounts/v2/reset/");',
    'const secret = load("certs/key2024.pem");',
    'password: intl.message("errors:password.min8"),',
    'const tokens = lengthOf("col_user_id2");',
  ])("R6: %j", (text) => {
    expectKept(text);
  });

  it.each([
    'const password = hash("«pr0d-Pass1»");',
    'const password = isDev ? "«d3v-pass»" : "«pr0d-pass»";',
    'password: isDev ? "«s3cr3t-d3v»" : undefined,',
  ])("R1: %j", (marked) => {
    expectMasked(marked, marked.split("«").length - 1);
  });
});

describe("R6 y R7: código corriente con comparaciones, aritmética, genéricos y JSX", () => {
  it.each([
    'if (token > "a") {}',
    'const label = tokens.length > 0 ? "yes" : "no";',
    '<Input type="password" name="x" />',
    '<Input type="password" value={password} name="x" />',
    'const hint = password.length < 8 ? "short" : "ok";',
    '<Field token={token}> <Label text="abc123xyz" /></Field>',
    "const tokens: Array<string> = [];",
    'if (password.length >= 8 && kind === "n3w-user") {}',
    "const secret = a - b * c / d % e;",
    'const token = x instanceof Foo ? x.value : "none";',
    "password: count > 1 ? plural : singular,",
  ])("R7: %j", (text) => {
    expectKept(text);
  });
});

describe("R1: detrás de un valor, lo que sigue no es el mismo valor", () => {
  it.each([
    'password = "«hunter2!»" // no "abc123xyz"',
    '/* password = "«hunter2!»" */ const other = "abc123xyz";',
    'password = "«hunter2!»"; const other = "abc123xyz";',
    '<add password="«hunter2!»" name="abc123xyz" />',
  ])("R7: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it.each([
    'PASSWORD=\n# the next one\nHOST="db.internal"',
    "PASSWORD=\n\nDEBUG=abc123",
    "password =\n# luego\nname = 'abc123x'",
  ])("R7: un nombre sin valor no se lleva la línea de otro, %j", (text) => {
    expectKept(text);
  });
});

describe("R14: cabeceras largas", () => {
  it("R14: una cabecera de más de 512 caracteres", () => {
    expectMasked(`c = "curl -H 'X-Api-Key: «${long}»' https://a.test"`, 1);
  });
});

describe("R6: las direcciones con la clave ya tachada", () => {
  it.each([
    "https://admin:%5BREDACTED%5D@host/?token=%5BREDACTED%5D",
    "https://a.test/?token=%3Cyour-token%3E",
    "https://a.test/?api_key=%7Bkey%7D",
  ])("R6: %j", (text) => {
    expectKept(text);
  });
});

describe("R10: de una cadena interpolada no se tapa lo de entre llaves", () => {
  it.each([
    ['password = f"ab{make()}12"', 'password = f"***{make()}***"'],
    ['password = rf"ab{x}12"', 'password = rf"***{x}***"'],
  ])("R10: %j", (text, expected) => {
    expect(redactSecrets(text)).toEqual({ text: expected, count: 1 });
    expect(maskHidden(hideSecrets(text, { extended: false }))).toEqual({
      text: expected,
      count: 1,
    });
  });

  it('R10: en C#, `$"…"`', () => {
    const text = 'var password = $"ab{Make()}12";';
    expect(maskHidden(hideSecrets(text)).text).toBe('var password = $"***{Make()}***";');
  });
});

describe("R12: una comilla suelta antes en la línea no esconde un texto al azar", () => {
  it.each(["const re = /'/; ", "const re = /`/; ", 's = s.replace(/"/g, ""); '])("%j", (before) => {
    expectMasked(`${before}run("«${RANDOM.mixed}»");`, 1);
    expectMasked(`${before}const x = "«${RANDOM.hex32}»";`, 1);
  });
});

describe("R1: un nombre de clave que se asigna a otro", () => {
  it.each(['password = db_password = "«hunter2!a»"', 'token = client_id = "«x1y2z3w4»"'])(
    "%j",
    (marked) => {
      expectMasked(marked, 1);
    },
  );
});
