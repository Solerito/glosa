// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// R9 de la 3.10: nada de lo que tapaba la 3.9 puede verse. El juez es una copia congelada de sus
// reglas (`frozen/3.9/`, las del commit 817e2ab). Los textos cruzan lo que va delante, el nombre, el
// signo, el valor y el final. Lo que la 3.10 deja de tapar (R6 y R8) no está entre las claves.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { hideSecrets, redactCode, redactComment, redactSecrets } from "../src/security/redact";
import * as judge from "./frozen/3.9/redact";

/** Los trozos tapados por el juez que ahora se ven; vacío si no hay ninguno. */
function lost(text: string, extended: boolean): number[] {
  const before = judge.hideSecrets(text, { extended });
  const after = hideSecrets(text, { extended });
  expect(after).toHaveLength(text.length);
  const positions: number[] = [];
  for (let at = 0; at < text.length; at += 1) {
    if (before[at] !== text[at] && after[at] === text[at]) positions.push(at);
  }
  return positions;
}

const secret = fc.constantFrom(
  ["Zq7", "hunter2!", "x"].join(""),
  ["k3y", "v4lue99"].join(""),
  ["super", "secret"].join(""),
  ["let", "mein"].join(""),
  ["My", "Password123"].join(""),
  ["Verano", "-2024"].join(""),
  ["AKIA", "IOSFODNN7EXAMPL2"].join(""),
);
const context = fc.constantFrom(
  ...["", "  ", "# ", "// ", "- ", "* ", "Database ", "**", "a) ", "(", "export ", "ENV ", "-e "],
  ...["app --", "helm --set ", "setx ", "?", "{ ", 'x = "', "`", "if ", "user: a, ", "f(", "<"],
);
const name = fc.constantFrom(
  ...["password", "DB_PASSWORD", "client_secret", "token", "api_key", "password2", "secrets"],
  ...['"password"', "id-token", "DB_PASS", "pass", "SigningKey", "privateKey", "API key"],
  ...["contraseña", "SECRET_KEY_BASE", "currentToken"],
);
const sign = fc.constantFrom(
  ...["=", " = ", ": ", ":", " == ", "**: ", " ", "(", ' value="', "?: "],
);
const wrap = fc.constantFrom<(value: string) => string>(
  (v) => v,
  (v) => `"${v}"`,
  (v) => `'${v}'`,
  (v) => `\`${v}\``,
  (v) => `["get", "${v}"]`,
  (v) => `['word', '${v}']`,
  (v) => `i<n|0>{} || "${v}"`,
  (v) => `\`?token=\${t}&${v}\``,
);
const ending = fc.constantFrom(
  ...["", ")", ",", ";", " (dev)", "\n", " y más", "`", '"', "}", " + x", " |", "**"],
);
const line = fc
  .tuple(context, name, sign, wrap, secret, ending)
  .map(([a, n, s, w, v, e]) => a + n + s + w(v) + e);
const planted = fc.array(line, { minLength: 1, maxLength: 4 }).map((lines) => lines.join("\n"));

describe("R9 de la 3.10: nada de lo que tapaba la 3.9 se ve", () => {
  it("R9: en `hideSecrets`, posición a posición", async () => {
    let judged = 0;
    await fc.assert(
      fc.property(planted, fc.boolean(), (text, extended) => {
        judged += judge.redactSecrets(text, { extended }).count > 0 ? 1 : 0;
        expect(lost(text, extended)).toEqual([]);
      }),
      { numRuns: 6_000, seed: 310 },
    );
    expect(judged).toBeGreaterThan(3_000);
  }, 120_000);

  it.each([
    ["redactSecrets", redactSecrets, judge.redactSecrets],
    ["redactCode", redactCode, judge.redactCode],
    ["redactComment", redactComment, judge.redactComment],
  ])(
    "R9: en `%s`, la clave que la 3.9 quitaba sigue quitada",
    async (_, now, before) => {
      await fc.assert(
        fc.property(line, secret, line, fc.boolean(), (first, key, last, extended) => {
          const text = `${first}\npassword = "${key}"\n${last}`;
          for (const each of [first, last, text]) {
            const old = before(each, { extended }).text;
            const fresh = now(each, { extended }).text;
            for (const value of secretsIn(each)) {
              if (!old.includes(value)) expect(fresh).not.toContain(value);
            }
          }
        }),
        { numRuns: 3_000, seed: 39 },
      );
    },
    120_000,
  );
});

/** Las claves plantadas que hay en `text`. */
function secretsIn(text: string): string[] {
  const all = [
    ["Zq7", "hunter2!", "x"],
    ["k3y", "v4lue99"],
    ["super", "secret"],
    ["let", "mein"],
    ["My", "Password123"],
    ["Verano", "-2024"],
    ["AKIA", "IOSFODNN7EXAMPL2"],
  ].map((parts) => parts.join(""));
  return all.filter((value) => text.includes(value));
}
