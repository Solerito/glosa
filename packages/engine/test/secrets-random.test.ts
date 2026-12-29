// R2, R12 y R13 de la 3.6: claves que se reconocen aunque su nombre no diga nada.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { expectKept, expectMasked, KNOWN, RANDOM } from "./secrets-helpers";

const [sk, proj, tail] = KNOWN.openai;
const [akia, aws] = KNOWN.aws;
const [gh, p, body] = KNOWN.github;

describe("R2: una clave de formato conocido partida en trozos", () => {
  it.each([
    `KEY = "«${sk}${proj}»" + "«${tail}»"`,
    `KEY = "«${sk}»" + "«${proj}»" + "«${tail}»"`,
    `const a = "«${akia}»" + "«${aws}»";`,
    `const a = '«${akia}»' + \`«${aws}»\`;`,
    `x = ("«${gh}${p}»"\n     "«${body}»")`,
    `x = "«${gh}${p}»" "«${body}»"`,
    `var k = "«${gh}»" +\n    "«${p}${body}»";`,
    `// usa "«${akia}»" + "«${aws}»" en local`,
    `connect("«${akia}»" + "«${aws}»", other)`,
  ])("R2: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it.each([
    `"${akia}" + variable`,
    `"${sk}" + name + "x"`,
    `const a = ["${akia}", "${aws}"];`,
    `"${akia}" + variable + "${aws}"`,
  ])("R2: sin clave escrita entera, se queda %j", (text) => {
    expectKept(text);
  });

  it("R2: dos claves partidas son dos", () => {
    const one = `"«${akia}»" + "«${aws}»"`;
    expectMasked(`a = ${one}\nb = ${one}`, 2);
  });
});

describe("R12: un texto con pinta de clave, se llame como se llame", () => {
  it.each(Object.entries(RANDOM))("R12 y R13: %s entre comillas", (_, key) => {
    expectMasked(`const a = "«${key}»";`, 1);
    expectMasked(`x = connect('«${key}»', 2)`, 1);
    expectMasked(`run(\`«${key}»\`)`, 1);
    expectMasked(`var x = "«${key}»";`, 1);
  });

  it.each(Object.entries(RANDOM))("R4 y R13: %s suelto en un comentario o una prosa", (_, key) => {
    expectMasked(`// la de pruebas es «${key}» y caduca`, 1);
    expectMasked(`Usa \`«${key}»\` en local.`, 1);
    expectMasked(`# «${key}»`, 1);
    expectMasked(`El valor es «${key}».`, 1);
  });

  it("R12: dentro de un texto con espacios, solo la clave", () => {
    expectMasked(`h = "Token «${RANDOM.mixed}» ya"`, 1);
  });

  it.each([
    `const commit = "${"0a1b2c3d4e5f6789".repeat(3).slice(0, 40)}";`,
    `const commit = "9f8c2a71b3e64d05a1c7f2839e0b6d4c47be19d0";`,
    `const id = "550e8400-e29b-41d4-a716-446655440000";`,
    `const id = "user-550e8400-e29b-41d4-a716-446655440000";`,
    `"integrity": "sha512-${RANDOM.base64}${RANDOM.base64}=="`,
    `const sri = "sha256-${RANDOM.base64}";`,
    `"packageManager": "pnpm@10.0.0+sha512.${RANDOM.hex64}${RANDOM.hex64}"`,
    `FROM node@sha256:${RANDOM.hex64}`,
    `pin-sha256="${RANDOM.base64}="`,
    `Public key ping-sha256: ${RANDOM.base64}=`,
    `{ 'Content-MD5': '${RANDOM.hex32}' }`,
    `golang.org/x/net v0.1.0 h1:${RANDOM.base64}=`,
    `"checksum": "${RANDOM.hex64}"`,
    `const file = "/var/lib/${RANDOM.hex32}";`,
    `const file = "./cache/${RANDOM.mixed}";`,
    `const file = "dist/${RANDOM.hex32}.js";`,
    `const image = "${RANDOM.hex32}.png";`,
    `const url = "https://a.test/d/${RANDOM.mixed}/edit";`,
    `ver https://a.test/c/${RANDOM.hex32} aquí`,
    `const icon = "data:image/png;base64,${RANDOM.base64}";`,
    'const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";',
    'const digits = "0123456789abcdefghijklmnopqrstuvwxyz";',
    'const css = "my-long-class-name-with-2-columns";',
    'const op = "GetUserById2AndReturnTheFullProfile";',
    'const name = "test_user_1_can_not_open_project_2";',
    'const migration = "v1_2_3_migration_for_users_table_2024";',
    `const repeated = "${"a1b2c3".repeat(8)}";`,
    'const d = "M12,2C6.48,2,2,6.48,2,12s4.48,10,10,10,10-4.48,10-10S17.52,2,12,2z";',
    'const d = "M9-1l-2-3h4v5z-6m1-1-1-1-1-1-1-1-1-1-1-1-1";',
    `import a from "${RANDOM.mixed}";`,
    `const a = require("${RANDOM.mixed}");`,
    `const a = { "${RANDOM.mixed}": 1 };`,
    `const a = table["${RANDOM.mixed}"];`,
    `@Controller("${RANDOM.mixed}")`,
  ])("R12 y R7: se queda %j", (text) => {
    expectKept(text);
  });

  // Con el fallo 56 de la 3.9, un método cualquiera ya no basta para que sea una ruta.
  it("R12 y R7: sin forma de ruta, en `.get(` se tapa", () => {
    expectMasked(`app.get("«${RANDOM.mixed}»", handler);`, 1);
  });

  it("R12: con menos de 32 caracteres no basta", () => {
    expectKept(`const a = "${RANDOM.mixed.slice(0, 31)}";`);
    expectMasked(`const a = "«${RANDOM.mixed.slice(0, 32)}»";`, 1);
  });

  it("R12: `Bearer` y los formatos conocidos se cuentan una vez", () => {
    expect(redactSecrets(`"${gh}${p}${body}"`).count).toBe(1);
  });
});
