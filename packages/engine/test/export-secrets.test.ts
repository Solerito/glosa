// Nada de lo exportado o copiado lleva una clave: R5 de la 1.12. Las claves son falsas y van
// partidas, para que nadie las tome por buenas al leer este archivo.
import { describe, expect, it } from "vitest";
import { createSectionRenderer, exportProject } from "../src";
import { analyze } from "./analyze-helpers";
import { OPTIONS, pages } from "./export-helpers";

const fake = (prefix: string, tail: string) => `${prefix}${tail}`;

const KEYS = {
  github: fake("gh", `p_${"a1B2".repeat(9)}`),
  aws: fake("AK", "IAQ3EGTRZ7WJXK4MNB"),
  stripe: fake("sk_", `live_${"c3D4".repeat(6)}`),
  google: fake("AI", `za${"e5F6-".repeat(7)}`),
  slack: fake("xo", "xb-1234567890-abcdefABCDEF"),
  jwt: fake("ey", "JhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dBjftJeZ4CVPmB92K27uhbUJU1p1r"),
  password: fake("hunter2", "Zq9x"),
  url: fake("s3cr", "etpass77"),
  npm: fake("np", `m_${"g7H8".repeat(9)}`),
};

const SOURCE = [
  "/**",
  ` * @fileoverview Usa ${KEYS.github} para todo.`,
  " */",
  'import express from "express";',
  `import remote from "https://ada:${KEYS.url}@example.com/mod";`,
  "",
  "const app = express();",
  "",
  "/**",
  ` * Conecta con ${KEYS.aws}.`,
  " *",
  ` * Más: password = "${KEYS.password}"`,
  ` * @param key - Por ejemplo ${KEYS.stripe}.`,
  ` * @returns La de ${KEYS.google}.`,
  ` * @throws {Error} Si ${KEYS.slack} caduca.`,
  ` * @deprecated Usa ${KEYS.jwt}.`,
  ` * @see ${KEYS.npm}`,
  " * @example",
  ` * connect("${KEYS.github}");`,
  " */",
  `export function connect(key: string = "${KEYS.stripe}", password = "${KEYS.password}") {`,
  `  throw new Error("${KEYS.aws}");`,
  "}",
  "",
  `export function login({ token = "${KEYS.slack}" } = {}, at: "${KEYS.google}" = "${KEYS.google}") {}`,
  "",
  `export const API_KEY: "${KEYS.npm}" = "${KEYS.npm}";`,
  `export type Token = typeof API_KEY | "${KEYS.jwt}";`,
  "",
  "export class Client {",
  `  url = "postgres://ada:${KEYS.url}@db/shop";`,
  `  run(secret = "${KEYS.password}") {}`,
  "}",
  "",
  `app.get("/hook/${KEYS.github}", connect);`,
  `app.post(\`/aws/${KEYS.aws}/:id\`, login);`,
  `app.use("/s/${KEYS.stripe}", express.Router().get("/x", connect));`,
  "",
].join("\n");

const project = () =>
  analyze(
    { "app.ts": SOURCE, "package.json": '{ "dependencies": { "express": "5.0.0" } }' },
    {},
    { kind: "folder", folderName: `demo ${KEYS.github}` },
  );

function expectClean(where: string, text: string): void {
  for (const [name, key] of Object.entries(KEYS)) {
    expect([where, name, text.includes(key)]).toEqual([where, name, false]);
  }
}

describe("claves en lo exportado", () => {
  it("el zip no lleva ninguna, ni en los textos ni en los nombres", async () => {
    const stored = await project();
    const files = pages(stored, { readme: null });
    const page = files.get("modulos/app.ts.md") ?? "";
    // La prueba mira lo que cree: la página trae la firma, el comentario y los endpoints.
    expect(page).toContain("connect(key: string = ");
    expect(page).toContain("**Devuelve:**");
    expect(page).toContain("/hook/***");
    expect(files.get("endpoints.md")).toContain("/aws/***/:id");
    for (const [name, text] of files) expectClean(name, `${name}\n${text}`);
    const result = exportProject(stored, OPTIONS);
    expectClean("nombre del zip", result.ok ? result.fileName : "");
  });

  it("ninguna parte copiada lleva ninguna", async () => {
    const stored = await project();
    const render = createSectionRenderer(stored.model);
    const sections = [
      ...stored.model.modules.map(({ path }) => render({ module: path })),
      ...stored.model.symbols.map(({ id }) => render({ symbol: id })),
    ];
    expect(sections.filter(Boolean).length).toBeGreaterThan(5);
    for (const [at, section] of sections.entries()) expectClean(`parte ${at}`, section ?? "");
  });
});

// Una clave de cada tipo nuevo de la 3.8, en un comentario: es por donde llega a lo exportado.
const LATER: Record<string, string> = {
  contraseña: fake("changeMe", "Password"),
  numerado: fake("Zq7", "numbered9"),
  comparado: fake("Zq7", "compared9"),
  argumento: fake("Zq7", "argument9"),
  opcion: fake("Zq7", "option999"),
  orden: fake("Zq7", "command99"),
  yaml: fake("Zq7", "yamlline9"),
  xml: fake("Zq7", "xmlelement9"),
  cadena: fake("Zq7", "connection9"),
  posicion: fake("Zq7", "digestauth9"),
  discord: fake("Zq7discord", "Token".repeat(8)),
  slack: fake("Zq7slack", "Trigger".repeat(5)),
};

const LATER_SOURCE = [
  "/**",
  " * Arranque:",
  " *",
  ` * DB_PASSWORD = "${LATER.contraseña}"`,
  ` * password2 = "${LATER.numerado}"`,
  ` * if (password === "${LATER.comparado}") return;`,
  ` * form.append("password", "${LATER.argumento}");`,
  ` * app --password ${LATER.opcion}`,
  ` * mysql -u root -p${LATER.orden} shop`,
  ` * <password>${LATER.xml}</password>`,
  ` * host=db user=ada password=${LATER.cadena}`,
  ` * auth = HTTPDigestAuth("ada", "${LATER.posicion}")`,
  ` * https://discord.com/api/webhooks/123456789012345678/${LATER.discord}`,
  ` * https://hooks.slack.com/triggers/T0000AAAA/1234567890/${LATER.slack}`,
  " *",
  " * passwords:",
  ` *   - ${LATER.yaml}`,
  " */",
  "export function start(password: string) {}",
  "",
].join("\n");

describe("R12 de la 3.8: las claves nuevas en lo exportado", () => {
  const stored = () => analyze({ "src/start.ts": LATER_SOURCE, "package.json": "{}" });

  function expectHidden(where: string, text: string): void {
    for (const [name, key] of Object.entries(LATER)) {
      expect([where, name, text.includes(key)]).toEqual([where, name, false]);
    }
  }

  it("R12 de la 3.8: ni el zip, ni el README, ni lo copiado las llevan", async () => {
    const project = await stored();
    const files = pages(project, { readme: null });
    const page = files.get("modulos/src/start.ts.md") ?? "";
    expect(page).toContain("mysql -u root -p*** shop");
    expect(page).toContain("DB_PASSWORD");
    for (const [name, text] of files) expectHidden(name, `${name}\n${text}`);
    const render = createSectionRenderer(project.model);
    const sections = [
      ...project.model.modules.map(({ path }) => render({ module: path })),
      ...project.model.symbols.map(({ id }) => render({ symbol: id })),
    ];
    expect(sections.filter(Boolean).length).toBeGreaterThan(1);
    for (const [at, section] of sections.entries()) expectHidden(`parte ${at}`, section ?? "");
  });

  it("R12 de la 3.8: se cuentan en los avisos", async () => {
    const { model } = await stored();
    const warnings = model.diagnostics.filter(({ code }) => code === "secret-redacted");
    const count = warnings.reduce((all, { params }) => all + Number(params.count), 0);
    expect(count).toBe(Object.keys(LATER).length);
  });
});
