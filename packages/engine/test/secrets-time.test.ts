// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// R11 de la 3.6, con 1 MB de cualquier texto en menos de 1 s, y las propiedades que valen para
// cualquiera: no mueve líneas, tapar dos veces es como una y `hideSecrets` mide lo mismo.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { hideSecrets, maskHidden } from "../src/security/redact";
import { KNOWN, RANDOM } from "./secrets-helpers";
import { fastest, SECRETS_LIMIT, SECRETS_TIMEOUT } from "./timing";

const MB = 1_048_576;
const fill = (unit: string) => unit.repeat(Math.ceil(MB / unit.length));

const HOSTILE: [string, string][] = [
  ["corchetes abiertos", `password = ${"[".repeat(MB)}`],
  ["corchetes abiertos con nombre", fill("password = [")],
  ["paréntesis abiertos con nombre", fill("password=(")],
  ["llaves abiertas con nombre", fill("password: {")],
  ["anidados y cerrados", `${"password=[".repeat(50_000)}${"]".repeat(50_000)}`],
  ["sumas", `password = ${fill('"a" + ')}"a"`],
  ["sumas sin nombre", fill('"a" + ')],
  ["textos pegados", `password = ${fill('"a1b2" ')}`],
  ["trozos de un formato", fill('"AKIA" + ')],
  ["comillas sin cerrar", `password = ["${fill("'x ")}`],
  ["comillas escapadas", `password = [${fill('"\\')}`],
  ["comillas sueltas", `password = ${"\"'".repeat(MB / 2)}`],
  ["tres comillas", fill('password = ["""')],
  ["condicionales", `password = ${fill("a ? ")}`],
  ["condicionales completos", fill("password = a ? b : ")],
  ["condicionales de Python", `password = ${fill('"a1b2" if x else ')}`],
  ["lambdas", `password = ${fill("lambda: ")}`],
  ["flechas", `password = ${fill("x => ")}`],
  ["funciones", fill("password = function () { return ")],
  ["new", fill("password = new ")],
  ["comentarios de bloque sin cerrar", `password = [${fill("/* ")}`],
  ["comentarios con nombre", fill("password = /* ")],
  ["auth", fill("auth=(")],
  ["auth de lista", fill("auth: [")],
  ["NetworkCredential", fill("NetworkCredential(")],
  ["parámetros", `https://a.test/?${fill("token=a&")}`],
  ["parámetros seguidos", fill("?token=a")],
  ["opciones -e", fill("-e PASSWORD=")],
  ["-e sin nombre", fill("-e ")],
  ["curl -u", fill("curl -u ")],
  ["muchos curl", fill("curl ")],
  ["-u dentro de una orden", `curl ${fill("-u a:b ")}`],
  ["cabeceras", fill('"X-Api-Key: ')],
  ["Basic", fill("Authorization: Basic ")],
  ["textos al azar", fill(`"${RANDOM.mixed}" `)],
  ["textos al azar sueltos", fill(`${RANDOM.mixed} `)],
  ["una tira enorme", fill(RANDOM.mixed)],
  ["tira entre comillas sin cerrar", `"${fill(`${RANDOM.mixed} `)}`],
  ["cortos sin llegar", fill(`${RANDOM.mixed.slice(0, 31)} `)],
  ["claves partidas", fill(`"${KNOWN.aws[0]}" + "${KNOWN.aws[1]}" `)],
  ["una lista enorme", `PASSWORDS = [${fill('"a1b2c3", ')}]`],
  ["objetos enormes", `password = {${fill('a: "b1c2d3", ')}}`],
  ["paréntesis con una comilla al final", `${fill("password=(")}"a1b2"`],
  ["corchetes con comillas", fill('password=["a1b2",')],
  ["llamadas con comillas", fill('password=a("x",')],
  // Volver atrás por la línea en cada nombre es cuadrático (A2).
  ["índice con nombre y asignación", fill('password: a[token="y"]="x";')],
  ["índice tras índice", fill('password["token"]="x";')],
  ["plantillas de varias líneas", fill("password = [`\n")],
  ["comentarios tras el signo", fill("password = // a\n")],
  ["expresiones regulares", fill('s.replace(/"/g, ""); password = "a1b2";')],
  ["barras de división", fill("password = a / ")],
  ["condiciones encadenadas", `password = ${fill('a > 1 ? "a1b2" : ')}`],
];

describe("R11: 1 MB en menos de 1 s", () => {
  it.each(HOSTILE)("R11: %s", { timeout: SECRETS_TIMEOUT }, (_, text) => {
    expect(fastest(() => redactSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
    expect(fastest(() => hideSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
  });
});

/** Las formas de la 3.8, repetidas sin fin. */
const HOSTILE_38: [string, string][] = [
  ["comparaciones", fill("password == ")],
  ["comparaciones con comillas", fill('password == "')],
  ["comparaciones al revés", fill('"a1" == password')],
  ["solo signos de comparar", fill("==")],
  ["signos entre comillas", fill('=="')],
  ["is", fill("password is ")],
  ["cadena de campos", `a == ${fill("password.")}`],
  ["Equals", fill("password.Equals(")],
  ["string.Equals", fill("string.Equals(")],
  ["opción --password", fill("--password ")],
  ["opción --password=", fill("--password=")],
  ["opción en lista", fill('"--password", ')],
  ["listas de órdenes", fill('"sshpass", ')],
  ["mysql", fill("mysql ")],
  ["mysql -p", fill("mysql -p ")],
  ["una orden con muchas -p", `mysql ${fill("-pa1b2 ")}`],
  ["docker login", fill("docker login ")],
  ["sshpass -p", fill("sshpass -p ")],
  ["mysql con comillas", fill('mysql -p"')],
  ["elemento XML", fill("<password>")],
  ["elemento XML sin cerrar", `<password>${fill("a ")}`],
  ["blancos en XML", fill(`<password>${" ".repeat(500)}`)],
  ["CDATA", fill("<password><![CDATA[")],
  ["atributos", fill('<add key="')],
  ["atributos seguidos", `<add ${fill('key="ApiKey" ')}`],
  ["etiquetas", fill('<add key="ApiKey" value="a1b2"/>')],
  ["ángulos", fill("<a ")],
  ["listas de YAML", fill("passwords:\n- ")],
  ["una lista de YAML enorme", `passwords:\n${fill("- a1b2c3\n")}`],
  ["nombres de lista", fill("passwords:\n")],
  ["bloque de 10.000 líneas", `password: |\n${"  a1b2c3d4 e5f6\n".repeat(10_000)}`],
  ["bloque enorme", `password: |\n${fill("  a1b2\n")}`],
  ["bloques", fill("password: |\n")],
  [
    "bloques cada vez más sangrados",
    fill(Array.from({ length: 40 }, (_, i) => `${" ".repeat(i)}password: |\n`).join("")),
  ],
  ["blancos al empezar línea", fill(`${" ".repeat(60)}\n`)],
  ["setPassword", fill("setPassword(")],
  ["setPassword con comillas", fill('setPassword("')],
  ["setPassword con textos", fill('setPassword("a1", ')],
  ["nombre como argumento", fill('"password", ')],
  ["llamada con nombre", fill('set("password", "a1b2", ')],
  ["comillas delante de un nombre", fill('\'"password","a1b2")')],
  ["un identificador enorme", fill("password_")],
  ["host=a", fill("host=a ")],
  ["pares de conexión", fill("host=a password=b ")],
  ["pares con comillas", fill("password='")],
  ["nombres con número", fill("password1 = ")],
  ["números", `password${fill("1")}`],
  ["mayúsculas tras contraseña", `password = "${"A".repeat(MB)}secret"`],
  ["webhooks", fill("https://discord.com/api/webhooks/")],
  ["webhook enorme", `https://discord.com/api/webhooks/123456789012345678/${fill("a-")}`],
  ["NetworkCredential con tipo", fill("NetworkCredential c = new(")],
  ["HTTPDigestAuth", fill("HTTPDigestAuth(")],
  ["genéricos sin cerrar", fill('>("pwd","a1b2") ')],
  ["funciones flecha", fill('a => ("password","hunter2!"),\n')],
  ["string.Equals", fill('string.Equals("a") ')],
  ["órdenes entre comillas", fill('"mysql -pab12" ')],
  ["usuarios llamados mysql", fill("-u mysql ")],
  ["registros de docker", fill("docker login a.test/docker ")],
  ["comillas que no abren", fill('a"), "password", ')],
  ["blancos antes de comparar", fill(`${" ".repeat(400)}== "a1b2"`)],
  ["líneas de configuración", fill("password: SuperSecret\n")],
  ["líneas sangradas", fill("  password: SuperSecret\n")],
  ["comentarios entre argumentos", fill('"password", /* */ ')],
  ["selectores", fill(`'input[name="password"]', `)],
  ["listas de YAML", fill("- --password\n")],
  ["listas de sshpass", fill("- sshpass\n- -p\n")],
  ["concatenados comparados", fill('password == "a" + ')],
];

describe("R12 de la 3.8: 1 MB de las formas nuevas en menos de 1 s", () => {
  it.each(HOSTILE_38)("R12 de la 3.8: %s", { timeout: SECRETS_TIMEOUT }, (_, text) => {
    for (const extended of [false, true]) {
      const options = { extended };
      expect(fastest(() => redactSecrets(text, options), SECRETS_LIMIT)).toBeLessThan(
        SECRETS_LIMIT,
      );
      expect(fastest(() => hideSecrets(text, options), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
    }
  });
});

/** Las formas del repaso de la 3.9: huecos, respaldos, declaraciones y lo que se lee entero. */
const HOSTILE_39: [string, string][] = [
  ["huecos sin cerrar", fill("${")],
  ["huecos con respaldo", fill("password: ${X:-a1b2c}\n")],
  ["huecos en una línea", fill("${a:-abcd1}")],
  ["huecos con guiones", fill("${a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a-a")],
  ["expresiones en huecos", fill('${a ?? "abcd1"} ')],
  ["plantillas sin cerrar", fill("{{")],
  ["plantillas con respaldo", fill("password: {{ x | default('abcd1') }}\n")],
  ["cadenas interpoladas sin cerrar", fill('f"{')],
  ["cadenas interpoladas", fill("password = f\"{a or 'abcd1'}\" ")],
  ["respaldos", fill('password || "abcd1" ')],
  ["respaldos sin valor", fill("password || ")],
  ["respaldos con paréntesis", fill("password || (")],
  ["lecturas por constante", fill("get(password, ")],
  ["ternarios del mismo nombre", fill("password ? password : ")],
  ["or tras paréntesis", fill('PASSWORD")) or ')],
  ["decoradores sin cerrar", fill("@a(default password ")],
  ["decoradores seguidos", fill('@a(default: "password") ')],
  ["atributos sin cerrar", fill("[DefaultValue( password ")],
  ["opciones sin cerrar", fill('option("--password", ')],
  ["opciones encadenadas", fill('option("--password").a(')],
  ["argumentos enteros", fill("set_password(x, ")],
  ["argumentos compuestos", fill('set("password", (')],
  ["comparado entre paréntesis", fill("password == (")],
  ["métodos comparados", fill("password.a()")],
  ["tipos anotados", fill("token: Annotated[")],
  ["Equals con respaldo", fill("password.Equals(x ?? ")],
  ["comentarios de bloque en una declaración", fill("option( /* password default")],
  // Cada comilla de un bloque de comentarios lo volvía a recorrer entero (3,5 s antes del repaso).
  ["comentarios seguidos con comillas", fill("# 'a' +\n")],
  // Fallo 176: tras cada valor se recorría entero el bloque de comentarios y se volvía atrás.
  ["comentarios de línea con un valor", fill('/// <a> password="abcd1"\n')],
  ["comentarios con un valor antiguo", fill('# old password: "abcd1x"\n')],
  ["comentarios con una lectura", fill('// <a> env("password") or "abcd1"\n')],
  // Y dentro de unos corchetes con otro comentario más abajo, la lectura de fuera borraba la memoria.
  ["comentarios en corchetes", `password = [\n${fill('# old password: "abcd1x"\n')}"x",\n# e\n]`],
  [
    "comentarios en una llamada",
    `password = f(\n${fill('# old password: "abcd1x"\n')}"x",\n# e\n)`,
  ],
  [
    "comentarios en un objeto",
    `const password = {\n${fill('// old password: "abcd1x"\n')}a: "x",\n// e\n};`,
  ],
  [
    "dos tramos de comentarios",
    `password = [\n${fill('# old password: "abcd1x"\n').slice(0, MB / 2)}\n"x",\n${fill(
      '# old password: "abcd1x"\n',
    ).slice(0, MB / 2)}\n"y",\n# e\n]`,
  ],
  [
    "tramos alternos de comentarios",
    fill(
      `password = [\n${'# old password: "abcd1x"\n'.repeat(200)}"x",\n# e\n${'# old password: "abcd1x"\n'.repeat(200)}]\n`,
    ),
  ],
];

describe("3.9: 1 MB de las formas del repaso en menos de 1 s", () => {
  it.each(HOSTILE_39)("3.9: %s", { timeout: SECRETS_TIMEOUT }, (_, text) => {
    expect(fastest(() => redactSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
    expect(fastest(() => hideSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
  });
});

const half = (unit: string) => fill(unit).slice(0, MB / 2);

/** Las parejas más lentas de dos formas de esta prueba, media cada una. */
const WORST_PAIRS: [string, string][] = [
  [
    "corchetes y comillas sueltas",
    half('password=["a1b2",') + half(`password = ${"\"'".repeat(MB / 4)}`),
  ],
  ["corchetes y comparaciones comentadas", half('password=["a1b2",') + half('// pwd=="a1b2"\n')],
  ["llamadas y genéricos sin cerrar", half('password=a("x",') + half('>("pwd","a1b2") ')],
  // La de arriba pasaba también antes del repaso; esta tardaba entonces 1,9 s.
  ["llamadas sin cerrar y comentarios", half('password=a("x",') + half("# 'a' +\n")],
  ["comparaciones comentadas y sumas", half('// pwd=="a1b2"\n') + half('pwd="a1b2"+')],
];

describe("Fallo 19 (R12 de la 3.8): las peores parejas de formas en menos de 1 s", () => {
  it.each(WORST_PAIRS)("Fallo 19: %s", { timeout: SECRETS_TIMEOUT }, (_, text) => {
    expect(fastest(() => redactSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
    expect(fastest(() => hideSecrets(text), SECRETS_LIMIT)).toBeLessThan(SECRETS_LIMIT);
  });
});

const piece = fc.oneof(
  fc.constantFrom("password", "tokens", "auth", "api_key", "curl", " -u ", "-e ", "a:b1c2d3"),
  fc.constantFrom("=", ":", " = ", "?", "?token=", "&", "+", " + ", ",", "=>", " if ", " else "),
  fc.constantFrom("(", ")", "[", "]", "{", "}", "<", ">", ".", ".join(", "new ", "lambda "),
  fc.constantFrom('"', "'", "`", '"""', "\\", "\\n", "\n", "\r\n", " ", "// ", "# ", "/* ", "*/"),
  fc.constantFrom("abc123", "hunter2!", "letmein", RANDOM.mixed, RANDOM.hex32, KNOWN.aws[0]),
  fc.constantFrom(KNOWN.aws[1], "Authorization: Basic ", "dXNlcjpwYXNz", "-----BEGIN ", "***"),
  fc.constantFrom("${X:-", "${", "{{", "}}", " | default(", 'f"{', "process.env.DB_PASSWORD"),
  fc.constantFrom(" || ", " ?? ", " or ", "Annotated[", "@Column(", "default: ", '"--password"'),
  fc.constantFrom(".option(", "add_argument(", "setPassword(", ".FirstOrDefault()", " == "),
  fc.string({ maxLength: 4 }),
);
const source = fc.array(piece, { maxLength: 30 }).map((pieces) => pieces.join(""));

describe("R5, R9 y R10: con cualquier texto", () => {
  it("R9: los saltos no cambian y tapar dos veces es como una", async () => {
    await fc.assert(
      fc.property(source, fc.boolean(), (text, extended) => {
        const once = redactSecrets(text, { extended });
        expect(redactSecrets(once.text, { extended })).toEqual({ text: once.text, count: 0 });
        expect(once.text.split("\n")).toHaveLength(text.split("\n").length);
        if (once.count === 0) expect(once.text).toBe(text);
      }),
      { numRuns: 4_000 },
    );
  });

  it("R10: `hideSecrets` mide lo mismo y no mueve líneas ni barras", async () => {
    await fc.assert(
      fc.property(source, fc.boolean(), (text, extended) => {
        const hidden = hideSecrets(text, { extended });
        expect(hidden).toHaveLength(text.length);
        for (let at = 0; at < text.length; at += 1) {
          if (hidden[at] !== text[at]) expect("\r\n\\").not.toContain(text[at]);
        }
        const masked = maskHidden(hidden);
        expect(redactSecrets(masked.text, { extended }).text.split("\n")).toHaveLength(
          text.split("\n").length,
        );
      }),
      { numRuns: 2_000 },
    );
  });
});
