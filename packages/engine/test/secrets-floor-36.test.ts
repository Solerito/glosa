// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// R10 de la 3.8: nada de lo que tapaba la 3.6 puede verse. El juez es una copia congelada de sus
// reglas (`frozen/3.6/`, las del commit 4988a94). Se comparan posición a posición, con textos hechos
// por combinaciones de las formas de la 3.6 y de las nuevas.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { hideSecrets, redactSecrets } from "../src/security/redact";
import { redactSecrets as judge, hideSecrets as judgeHide } from "./frozen/3.6/redact";

/** Los trozos tapados por el juez que ahora se ven; vacío si no hay ninguno. */
function lost(text: string, extended: boolean): number[] {
  const before = judgeHide(text, { extended });
  const after = hideSecrets(text, { extended });
  expect(after).toHaveLength(text.length);
  const positions: number[] = [];
  for (let at = 0; at < text.length; at += 1) {
    if (before[at] !== text[at] && after[at] === text[at]) positions.push(at);
  }
  return positions;
}

/** La clave que se planta, por trozos: con palabra, con cifras o de solo letras. */
const secret = fc.constantFrom(
  ["Zq7", "hunter2!", "x"].join(""),
  ["k3y", "v4lue99"].join(""),
  ["super", "secret"].join(""),
  ["dev", "-", "secret"].join(""),
  ["let", "mein"].join(""),
  ["AKIA", "IOSFODNN7EXAMPL2"].join(""),
  ["9f8c2a71b3e64d05", "a1c7f2839e0b6d4c"].join(""),
);

const name = fc.constantFrom(
  ...["password", "DB_PASSWORD", "client_secret", "secretKey", "token", "api_key", "apiKey"],
  ...["password2", "API_KEY_1", "passwords", "secrets", "tokens", '"password"', 'env["API_KEY"]'],
);

const shape = fc.constantFrom<(name: string, key: string) => string>(
  (n, k) => `${n} = "${k}"`,
  (n, k) => `${n}: ${k}`,
  (n, k) => `${n}=${k}`,
  (n, k) => `${n} == "${k}"`,
  (n, k) => `"${k}" !== ${n}`,
  (n, k) => `${n}.Equals("${k}")`,
  (n, k) => `set(${n}, "${k}")`,
  (n, k) => `headers.set("x-api-key", ${n}, "${k}")`,
  (n, k) => `set_${n}("${k}")`,
  (n, k) => `${n} = f"{x or '${k}'}"`,
  (n, k) => `${n} = \`\${x}${k}\``,
  (n, k) => `${n} = f"dev-secret{'${k}'}"`,
  (n, k) => `${n} = \`dev-secret\${"${k}"}\``,
  (n, k) => `mysql -p${k} ${n}`,
  (n, k) => `app --password ${k} ${n}`,
  (n, k) => `${n}:\n  - ${k}\n  - "${k}"`,
  (n, k) => `${n}: |\n  ${k}\n`,
  (n, k) => `<${n}>${k}</${n}>`,
  (n, k) => `<add key="${n}" value="${k}"/>`,
  (n, k) => `host=db password=${k} ${n}`,
  (n, k) => `-e ${n}=${k}`,
  (n, k) => `?${n}=${k}`,
  (n, k) => `${n} = ["${k}", "${k}"]`,
  (n, k) => `${n} = "${k}" + "${k}"`,
);

const noise = fc.constantFrom(
  ...["", " ", "\n", ";", 's.replace(/"/g, ""); ', "const re = /`/; ", "// ", "# ", '"', "'"],
  ...["`", "${", "{", "}", 'f"', 'x = "', "(", ")", ",", " + ", " || ", "?", ":", "docker login "],
  ...["password: |\n", "passwords:\n", "- ", "  ", "curl -u a:", "https://a.test/?", "=="],
);

const planted = fc
  .array(fc.tuple(noise, shape, name, secret, noise), { minLength: 1, maxLength: 4 })
  .map((parts) =>
    parts.map(([before, write, n, key, after]) => before + write(n, key) + after).join("\n"),
  );

const piece = fc.oneof(
  fc.constantFrom("password", "tokens", "auth", "api_key", "password2", "secret", "curl", " -u "),
  fc.constantFrom(
    "=",
    ":",
    " = ",
    " == ",
    "!=",
    " is ",
    ".Equals(",
    "?token=",
    "&",
    "+",
    ",",
    "=>",
  ),
  fc.constantFrom(
    "(",
    ")",
    "[",
    "]",
    "{",
    "}",
    "<",
    ">",
    "</",
    "new ",
    "lambda ",
    " if ",
    " else ",
  ),
  fc.constantFrom('"', "'", "`", '"""', "\\", "\n", "\r\n", " ", "// ", "# ", "/* ", "*/", "${"),
  fc.constantFrom(
    'f"',
    "- ",
    "|",
    " -p ",
    "-p",
    "--password ",
    "mysql ",
    "docker login ",
    "host=a ",
  ),
  fc.constantFrom("abc123", "hunter2!", "dev-secret", "k3yv4lue99", "***", "Authorization: Basic "),
  fc.constantFrom("https://discord.com/api/webhooks/", "123456789012345678/", "aB3_cD4-".repeat(8)),
  fc.constantFrom(
    ["AKIA", "IOSFODNN7EXAMPL2"].join(""),
    "dXNlcjpwYXNz",
    "-----BEGIN ",
    "passwords:",
  ),
  fc.string({ maxLength: 4 }),
);
const soup = fc.array(piece, { maxLength: 40 }).map((pieces) => pieces.join(""));

describe("R10 de la 3.8: nada de lo que tapaba la 3.6 se ve", () => {
  it("R10 de la 3.8: con claves plantadas en las formas de antes y en las nuevas", async () => {
    let judged = 0;
    await fc.assert(
      fc.property(planted, fc.boolean(), (text, extended) => {
        judged += judge(text, { extended }).count > 0 ? 1 : 0;
        expect(lost(text, extended)).toEqual([]);
      }),
      { numRuns: 6_000, seed: 38 },
    );
    // Si el juez no tapara nada, la propiedad no comprobaría nada.
    expect(judged).toBeGreaterThan(3_000);
  }, 120_000);

  it("R10 de la 3.8: con cualquier mezcla de signos", async () => {
    await fc.assert(
      fc.property(soup, fc.boolean(), (text, extended) => {
        expect(lost(text, extended)).toEqual([]);
      }),
      { numRuns: 12_000, seed: 3_8 },
    );
  }, 120_000);

  it("R10 de la 3.8: en el texto tapado, las claves que la 3.6 quitaba siguen quitadas", async () => {
    await fc.assert(
      fc.property(
        secret,
        name,
        shape,
        noise,
        noise,
        fc.boolean(),
        (key, n, write, a, b, extended) => {
          const text = a + write(n, key) + b;
          if (judge(text, { extended }).text.includes(key)) return;
          expect(redactSecrets(text, { extended }).text).not.toContain(key);
        },
      ),
      { numRuns: 8_000, seed: 36 },
    );
  }, 120_000);

  it("R9 y R10 de la 3.8: con las formas nuevas, tapar dos veces es como una", async () => {
    await fc.assert(
      fc.property(fc.oneof(planted, soup), fc.boolean(), (text, extended) => {
        const once = redactSecrets(text, { extended });
        expect(redactSecrets(once.text, { extended })).toEqual({ text: once.text, count: 0 });
        expect(once.text.split("\n")).toHaveLength(text.split("\n").length);
        if (once.count === 0) expect(once.text).toBe(text);
      }),
      { numRuns: 6_000, seed: 25 },
    );
  }, 120_000);
});
