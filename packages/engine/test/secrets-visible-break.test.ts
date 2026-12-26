// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// La 3.8, puesta a prueba: formas que la especificación promete tapar y siguen a la vista, y textos
// normales que ahora se tapan. Las claves son falsas y se montan por trozos.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { expectKept, expectMasked } from "./secrets-helpers";

const join = (...parts: string[]) => parts.join("");

/** Con letras, cifras y signo. */
const P = join("hunt", "er2!");
/** Con pinta de clave. */
const K = join("k3y", "v4lue99");

describe("R6: función con el nombre de la clave y un valor con letras y cifras", () => {
  it.each([
    `setPassword("«${join("admin", "_123")}»")`,
    `setPassword("«${join("correct-", "horse-9")}»")`,
    `sgMail.setApiKey('«${join("ab12-", "cd34-ef56")}»')`,
  ])("R6: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R6: el nombre justo antes", () => {
  it.each([
    `headers.set(\n  "x-api-key",\n  "«${K}»" // de pruebas\n);`,
    `headers.add(\n  "x-api-key",\n  "«${K}»"  # de pruebas\n)`,
    `headers.set(\n  "x-api-key", // cabecera\n  "«${K}»"\n);`,
    `await page.fill('input[name="password"]', "«${P}»");`,
  ])("R6: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R5: comparaciones habituales", () => {
  it.each([
    `if (req.header("x-api-key") !== "«${K}»") {`,
    `if (config.GetValue<string>("Password") == "«${P}»")`,
    `if os.environ.get("ADMIN_PASSWORD", "") == "«${P}»":`,
    `if (password ===\n  "«${P}»") {`,
  ])("R5: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it("R5: la clave comparada, partida en trozos, se tapa entera", () => {
    expectMasked(`password == "«${join("hunt", "er")}»" + "«${join("2!", "abc")}»"`, 1);
  });
});

describe("R7: listas de argumentos y órdenes de la lista", () => {
  it.each([
    `args:\n  - "--password"\n  - "«${P}»"`,
    `command:\n  - --password\n  - «${P}»`,
    `command: [app, --password, «${P}»]`,
    `command:\n  - sshpass\n  - -p\n  - «${P}»`,
    `mysql.exe -u root -p«${P}»`,
    `docker login \`\n  -u bob \`\n  -p «${P}»`,
    `docker login ^\n  -u bob ^\n  -p «${P}»`,
  ])("R7: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R8: con BOM al principio del archivo", () => {
  it.each([`\uFEFFpasswords:\n  - «${P}»\n`, `\uFEFFpassword: |\n  «${P}»\n`])(
    "R8: %j",
    (marked) => {
      expectMasked(marked, 1);
    },
  );
});

describe("R11: las excepciones de antes, en un bloque de YAML", () => {
  it("R11: una ruta se queda", () => {
    expectKept("secret: |\n  /run/secrets/db\n");
  });
});

describe("R7: la descripción de una opción no es una clave", () => {
  it.each([
    'program.option("--password", "Database password")',
    'new Option<string>("--password", "Password for the server")',
    "Pass --password interactively",
  ])("R7, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R3 y R8: un límite de tokens es un número", () => {
  it.each([
    "<MaxTokens>4096</MaxTokens>",
    '<add key="MaxTokens" value="4096" />',
    'params.set("max_token", "4096")',
    'if (maxTokens === "4096") {}',
  ])("R3, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R5 y R6: textos de interfaz y códigos de validación", () => {
  it.each([
    'register("password", "Contraseña")',
    'labels.Add("password", "Contraseña");',
    'translate.instant("password", "Contraseña")',
    'if (errors.password === "TooShort") {}',
    'if (error.password === "too_short") {}',
    'if (secret === "Opaque") {}',
  ])("R6 y R5, se queda: %j", (text) => {
    expectKept(text);
  });
});

describe("R8: las reglas de una validación en YAML no son claves", () => {
  it("R8, se queda la lista de reglas", () => {
    expectKept("password:\n  - required\n  - min:8");
  });
});

describe("R10: lo que la 3.6 tapaba se sigue tapando", () => {
  it("R10: tres textos pegados y una comparación detrás (entrada artificial)", () => {
    const random = join("q7Rk2mZ9xL4vB8nT", "1cW6yH3jF5dG0sPa");
    const text = `passwd="{${K}}"${random}"${join("er", "2!")}"==passwd`;
    expect(redactSecrets(text).text).not.toContain(K);
  });
});
