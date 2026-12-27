// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// R14 de la 3.6: la clave escrita en una orden o una petición, en texto suelto y en las cadenas y
// comentarios de los cuatro lenguajes.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { hideSecrets, maskHidden } from "../src/security/redact";
import { expectKept, expectMasked } from "./secrets-helpers";

const SHAPES: [string, string][] = [
  ["`-e`", "docker run -e PASSWORD=«hunter2!» app"],
  ["`-e` con prefijo", "docker run -e DB_PASSWORD=«abcd» -p 80:80 app"],
  ["`--env`", "docker run --env API_KEY=«k3y-v4lue» app"],
  ["`--env=`", "docker run --env=SECRET_KEY=«k3y-v4lue» app"],
  ["cabecera", 'curl -H "X-Api-Key: «k3y-v4lue»" https://a.test'],
  ["cabecera sin cifras", 'curl -H "X-Auth-Token: «abcdefgh»" https://a.test'],
  ["cabecera de una palabra", 'curl -H "apikey: «abcdefgh»" https://a.test'],
  ["cabecera con apóstrofos", "enviar 'X-Api-Key: «k3y-v4lue»' siempre"],
  ["parámetro", "https://a.test/v1?api_key=«k3y-v4lue»&page=2"],
  ["parámetro corto", "https://a.test/v1?page=2&token=«abcd»#ancla"],
  ["parámetro con punto final", "Abre https://a.test/?access_token=«k3y-v4lue»."],
  ["Basic suelta", "Authorization: Basic «dXNlcjpwYXNz»"],
  ["Basic en objeto", 'headers: { Authorization: "Basic «dXNlcjpwYXNz»" }'],
  ["Basic en clave y valor", 'headers["Authorization"] = "Basic «dXNlcjpwYXNz»"'],
  ["Basic como argumento", 'headers.Add("Authorization", "Basic «YWRtaW46aHVudGVyMg==»")'],
  ["`curl -u`", "curl -u admin:«hunter2!» https://a.test"],
  ["`curl --user`", "curl -s --user admin:«abcd» https://a.test"],
  ["`curl -u` entre comillas", 'curl -u "admin:«hunter2!»" https://a.test'],
  ["`curl -u` en otra línea", "curl https://a.test \\\n  -u admin:«hunter2!»"],
];

/** Cada forma dentro de una cadena y de un comentario de cada lenguaje. */
const WRAPPERS: [string, (text: string) => string][] = [
  ["suelta", (text) => text],
  ["comentario de TypeScript", (text) => `// ${text.replaceAll("\n", "\n// ")}`],
  ["comentario de JSDoc", (text) => `/**\n * ${text.replaceAll("\n", "\n * ")}\n */`],
  ["comentario de Python", (text) => `# ${text.replaceAll("\n", "\n# ")}`],
  ["docstring de Python", (text) => `"""Ejemplo:\n    ${text}\n"""`],
  [
    "comentario XML de C#",
    (text) => `/// <code>\n/// ${text.replaceAll("\n", "\n/// ")}\n/// </code>`,
  ],
  ["plantilla de JavaScript", (text) => `const cmd = \`${text}\`;`],
];

describe.each(WRAPPERS)("R14: %s", (_, wrap) => {
  it.each(SHAPES)("R14: %s", (_name, marked) => {
    expectMasked(wrap(marked), 1);
  });
});

describe("R14: dentro de una cadena con comillas", () => {
  it.each([
    'const cmd = "docker run -e PASSWORD=«hunter2!» app";',
    "cmd = 'curl -H \"X-Api-Key: «k3y-v4lue»\" https://a.test'",
    'var cmd = "curl -H \\"X-Api-Key: «k3y-v4lue»\\" https://a.test";',
    'const url = "https://a.test/v1?api_key=«k3y-v4lue»&page=2";',
    'url = f"{BASE}/v1?token=«k3y-v4lue»"',
    'const h = "Authorization: Basic «dXNlcjpwYXNz»";',
    'os.system("curl -u admin:«hunter2!» https://a.test")',
  ])("R14 y R5: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R14 y R7: lo que se queda", () => {
  it.each([
    "docker run -e PASSWORD=$PASSWORD app",
    "docker run -e PASSWORD=${PASSWORD} app",
    "docker run -e PASSWORD app",
    "docker run -e PASSWORD= app",
    "docker run -e PASSWORD=<tu-clave> app",
    "docker run -e PASSWORD_FILE=abc123 app",
    "docker run -e NODE_ENV=production app",
    "docker run -u 1000:1000 app",
    "`https://a.test/?token=${token}`",
    "https://a.test/?token=<tu-token>",
    "https://a.test/?token=:token",
    "https://a.test/?token={token}",
    "https://a.test/?token=$TOKEN",
    'url = "https://a.test/?token=" + token',
    "https://a.test/?page=2&sort=name",
    "https://a.test/?token_type=bearer",
    "curl -u admin https://a.test",
    "curl -u $USER:$PASS https://a.test",
    'curl -u "$USER:$PASS" https://a.test',
    "curl https://a.test\nrsync -u admin:hunter2 x",
    "Usa Basic authentication en el servidor.",
    "Authorization: Basic authentication",
    'WWW-Authenticate: Basic realm="Zona privada"',
    "Authorization: Basic <credenciales>",
    "Authorization: Basic base64(usuario:clave)",
    'headers = { Authorization: "Basic " + btoa(user) }',
    'throw new Error("password: required");',
    'log("token: invalid")',
    'const key = "token:blacklist";',
    '"password: %s"',
  ])("R14: %j", (text) => {
    expectKept(text);
  });
});

describe("R10: de una plantilla se tapan los trozos fijos, no el código", () => {
  it.each([
    ["const token = `abc123${user}`;", "const token = `***${user}`;"],
    ["const password = `abc123${a.b}xyz9`;", "const password = `***${a.b}***`;"],
    ['const token = `abc123${"a1".repeat(20)}`;', 'const token = `***${"a1".repeat(20)}`;'],
  ])("R10: %j", (text, expected) => {
    expect(redactSecrets(text)).toEqual({ text: expected, count: 1 });
    expect(maskHidden(hideSecrets(text, { extended: false }))).toEqual({
      text: expected,
      count: 1,
    });
  });
});

describe("R14 y R10: `hideSecrets` solo toca cadenas y comentarios", () => {
  const hidden = (text: string) => maskHidden(hideSecrets(text, { extended: false })).text;

  it.each([
    "const x = a ? token = b1234 : c;",
    "y = x -e PASSWORD=abc123",
    "curl -u admin:hunter2x",
    'app.get("/cb?token=abc123", handler);',
    '@Get("cb?api_key=abc123")',
  ])("R10: no toca %j", (text) => {
    expect(hidden(text)).toBe(text);
  });

  it.each([
    [
      'const c = "docker run -e PASSWORD=hunter2 app";',
      'const c = "docker run -e PASSWORD=*** app";',
    ],
    ["x = 1  # curl -u a:hunter2x url", "x = 1  # curl -u a:*** url"],
    ['fetch("/v1?api_key=abc123")', 'fetch("/v1?api_key=***")'],
  ])("R14: esconde %j", (text, expected) => {
    expect(hidden(text)).toBe(expected);
  });

  it.each(["curl -u \\password:", "curl -u \\na:b1c2d3"])(
    "R14: una barra suelta tras `-u` no rompe nada: %j",
    (text) => {
      expect(() => redactSecrets(text)).not.toThrow();
      expect(() => hideSecrets(text, { extended: false })).not.toThrow();
    },
  );

  it("R9: tapar dos veces es como una", () => {
    const text = "curl -u admin:hunter2x https://a.test/?token=abc123";
    const once = redactSecrets(text);
    expect(once.count).toBe(2);
    expect(redactSecrets(once.text)).toEqual({ text: once.text, count: 0 });
  });
});
