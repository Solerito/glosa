// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// El suelo de la 3.6: lo que `main` tapaba se sigue tapando. El juez es una copia congelada de sus
// reglas (`frozen/`), no `floor.ts`: así una edición de este se ve aquí.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { redactSecrets as judge } from "./frozen/redact";

/** La clave que se planta: con cifras, para que ninguna regla la tome por una palabra. */
const secret = fc
  .string({
    unit: fc.constantFrom(..."abcKQZxyz0123456789!_.-+=$%&*"),
    minLength: 1,
    maxLength: 14,
  })
  .map((tail) => `Zq7${tail}w9`);

const name = fc.constantFrom(
  ...["password", "passwd", "pwd", "passphrase", "secret", "token", "api_key", "apiKey"],
  ...["api-key", "secretKey", "SECRET_ACCESS_KEY", "DB_PASSWORD", "client_secret", "authToken"],
  ...['"password"', "'token'", 'env["API_KEY"]', "self.password", "PASSWORD"],
);

const sign = fc.constantFrom(
  ...[" = ", "=", ": ", ":", " := ", " => ", "?: ", ": str = ", ": string = ", " ?? "],
);

const wrapping = fc.constantFrom<(key: string) => string>(
  (key) => key,
  (key) => `"${key}"`,
  (key) => `'${key}'`,
  (key) => `\`${key}\``,
  (key) => `("${key}")`,
  (key) => `SecretStr("${key}")`,
  (key) => `os.getenv("X", "${key}")`,
  (key) => `process.env.X || "${key}"`,
  (key) => `x ?? '${key}'`,
  (key) => `x or "${key}"`,
  (key) => `"""${key}"""`,
  (key) => `"${key}" + "more"`,
  (key) => `"Kx1" + "${key}"`,
  (key) => `\\"${key}\\"`,
  (key) => `\n  "${key}"`,
  (key) => `$"${key}"`,
  (key) => `@"${key}"`,
);

const before = fc.constantFrom(
  ...["", 's = s.replace(/"/g, ""); ', "const re = /'/; ", "const re = /`/; ", '// say "hi\n'],
  ...['var p = @"C:\\"; ', 'x = "', "- ", "if (a) { ", "'", '"', "`", "/* ", "# don't\n"],
  ...["export ", "    ", "b.", "{ ", "f(", '"', "const x = () => {\n  "],
);

const after = fc.constantFrom(
  ...["", " => {", " => 200 OK", " => ok", '.replace(/[^a-z0-9]+/g, "-")', ";", ",", " }", ")"],
  ...['\n    .replace(/x/g, "-")', "\nif: always()", " # nota", " + x", '"', "'", ");go(b);"],
  ...["\n[database]", "\n};\n", " if debug else None", " ? a : b"],
);

const planted = fc.record({
  key: secret,
  name,
  sign,
  wrapping,
  before,
  after,
  extended: fc.boolean(),
});

describe("el suelo: lo que las reglas de `main` tapaban, se tapa", () => {
  it("con cualquier nombre, signo, envoltorio y ruido alrededor", async () => {
    let judged = 0;
    await fc.assert(
      fc.property(planted, ({ key, name, sign, wrapping, before, after, extended }) => {
        const text = before + name + sign + wrapping(key) + after;
        if (judge(text, { extended }).text.includes(key)) return;
        judged += 1;
        expect(redactSecrets(text, { extended }).text).not.toContain(key);
      }),
      { numRuns: 20_000, seed: 36 },
    );
    // Si el juez dejara de tapar, la propiedad no comprobaría nada.
    expect(judged).toBeGreaterThan(5_000);
  }, 120_000);

  it("en un archivo grande, con miles de claves dentro de una función con nombre de clave", () => {
    const keys = Array.from(
      { length: 4_000 },
      (_, i) => `correct-horse-battery-staple-${i}-correct-horse-battery-staple-ok`,
    );
    const body = keys.map((key) => `  b.password="${key}";go(b) => {};`).join("\n");
    // Varias funciones con nombre de clave, una dentro de otra: el lector gasta su presupuesto de
    // relectura y ya no llega a los valores.
    const text = `const resetToken = () => {\nconst forgotPassword = () => {\nconst secret = () => {\n${body}\n};\n};\n};\n`;
    const judged = judge(text).text;
    const removed = keys.filter((key) => !judged.includes(key));
    expect(removed.length).toBe(keys.length);
    const result = redactSecrets(text).text;
    expect(removed.filter((key) => result.includes(key))).toEqual([]);
  }, 60_000);
});
