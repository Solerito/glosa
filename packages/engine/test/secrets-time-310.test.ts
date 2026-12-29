// 1 MB de cada forma de la 3.10 en menos de 1 s.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { hideSecrets, redactComment } from "../src/security/redact";
import { fastest, SECRETS_LIMIT, SECRETS_TIMEOUT } from "./timing";

const MB = 1_048_576;
const fill = (unit: string) => unit.repeat(Math.ceil(MB / unit.length));

const HOSTILE: [string, string][] = [
  ["etiqueta corta", fill("a password: b1 ")],
  ["etiqueta en cada línea", fill("Database password: abc\n")],
  ["etiqueta que se tapa", fill("a password: b1c2d3e4 ")],
  ["nombres pegados", fill("password:")],
  ["énfasis sin fin", fill("password**")],
  ["paréntesis tras el nombre", fill("password (")],
  ["_PASS", fill("DB_PASS = ")],
  ["_PASS con corchetes", fill("DB_PASS = [")],
  ["privateKey", fill('privateKey: "a1b2" ')],
  ["API key", fill("API key: ")],
  ["contraseña", fill("contraseña = (")],
  ["tipos con |", fill("a<b|c>{ ")],
  ["--token", fill("--token ")],
  ["--a-a-a", fill("--a-")],
  ["--set", fill("--set a=1,")],
  ["npm", fill("npm ")],
  ["npm --", fill("npm x -- A=")],
  ["setx", fill("setx API_KEY ")],
  ["redis-cli", fill("redis-cli ")],
  ["gh secret set", fill("gh secret set ")],
  ["_authToken", fill("_authToken=")],
  ["ENV", fill("ENV A_TOKEN x\n")],
  ["name y value", fill("name: DB_PASSWORD\nvalue: ")],
  ["permisos", fill("id-token: write\n")],
  ["listas de permisos", fill('secrets: ["get", ')],
  ["listas de un analizador", fill("aToken = ['word', x]\n")],
  ["my", fill('password = "my1" ')],
  // Una forma de las de antes y, al final, un nombre nuevo: no se lee todo dos veces.
  ["corchetes y un nombre nuevo", `${fill('password=["a1b2",')}\ncontraseña = 1`],
  ["corchetes y un nombre nuevo en la línea", `${fill('password=["a1b2",')} contraseña = 1`],
  ["nombres nuevos y de antes, alternados", fill('password=["a1b2", DB_PASS=["a1b2",')],
  ["lista de un nombre nuevo", fill("- DB_PASS: a\n")],
  ["pass sin fin", fill("pass ")],
  ["pass y user", fill('user=a pass="b" ')],
  ["pass con línea de user", `user: a ${fill("pass ")}`],
  ["opciones en lista", fill("- --token\n  - x\n")],
  ["cierres de comentario", fill("password: x*/ ")],
  ["vercel env add", fill("vercel env add A_TOKEN ")],
  ["echo sin fin", fill("echo ")],
  ["echo con tubería", fill('echo -n "a" | ')],
  ["printf con formato", fill("printf '%s' ")],
  ["comentarios al final sin fin", fill("x # password: a ")],
  ["lista sin sangrar", `contraseña:\n${fill("- a\n")}`],
];

describe("3.10: 1 MB en menos de 1 s", () => {
  it.each(HOSTILE)("%s", { timeout: SECRETS_TIMEOUT }, (_, text) => {
    for (const redact of [redactSecrets, redactComment, hideSecrets]) {
      expect(fastest(() => redact(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
    }
  });
});
