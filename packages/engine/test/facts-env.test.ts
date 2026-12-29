// Variables de entorno y secretos: R6 y R18 de la 2.1.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze-helpers";
import { CODE, cited, factsOf, listed, values } from "./facts-helpers";

const environment = async (files: Record<string, string>) =>
  values((await factsOf(files)).facts.environment);

const names = async (example: string) =>
  (await environment({ ".env.example": example })).map((variable) => variable.name);

const published = (model: { facts: unknown; diagnostics: unknown }) =>
  JSON.stringify([model.facts, model.diagnostics]);

describe("R18: variables", () => {
  it.each([".env.example", ".env.sample", ".env.template"])("de %s", async (file) => {
    const project = await analyze({
      ...CODE,
      [file]: "# Comentario\nPORT=3000\nexport API_URL = x\n# DEBUG=true\nvacia=\n",
    });
    const { environment } = project.model.facts;
    expect(listed(environment)).toEqual([
      [{ name: "PORT", hasExample: true }, `${file}:2`],
      [{ name: "API_URL", hasExample: true }, `${file}:3`],
      [{ name: "DEBUG", hasExample: true }, `${file}:4`],
      [{ name: "vacia", hasExample: true }, `${file}:5`],
    ]);
    if (environment.status !== "found") throw new Error("sin variables");
    expect(cited(project, environment.items[0]?.sources[0] as never)).toContain("PORT");
  });

  it("R2: cita el nombre aunque esté también dentro de `export`", async () => {
    const project = await analyze({ ...CODE, ".env.example": "export port=1\n" });
    const { environment } = project.model.facts;
    if (environment.status !== "found") throw new Error("sin variables");
    expect(environment.items[0]?.sources[0]?.span).toMatchObject({ startColumn: 7, endColumn: 11 });
  });

  // biome-ignore lint/suspicious/noTemplateCurlyInString: es la sintaxis de Compose
  it("los ${NOMBRE} de Compose que no estén en el ejemplo", async () => {
    const compose = `services:
  db:
    image: postgres:\${PG_VERSION:-17}
    environment:
      POSTGRES_PASSWORD: \${DB_PASSWORD}
      A: \${REQUIRED:?pon la contraseña SENTINELA}
      B: "\${OUTER:-\${INNER-SENTINELA}}"
      C: $$NO_ES y $\${TAMPOCO}
      D: \${ALT+SENTINELA} $SIN_LLAVES
      E: |
        x=\${IN_BLOCK?SENTINELA}
    # \${COMENTADA}
`;
    const model = await factsOf({
      "compose.yaml": compose,
      ".env.example": "DB_PASSWORD=\n",
    });
    expect(listed(model.facts.environment)).toEqual([
      [{ name: "DB_PASSWORD", hasExample: true }, ".env.example:1"],
      [{ name: "PG_VERSION", hasExample: false }, "compose.yaml:3"],
      [{ name: "REQUIRED", hasExample: false }, "compose.yaml:6"],
      [{ name: "OUTER", hasExample: false }, "compose.yaml:7"],
      [{ name: "INNER", hasExample: false }, "compose.yaml:7"],
      [{ name: "ALT", hasExample: false }, "compose.yaml:9"],
      [{ name: "SIN_LLAVES", hasExample: false }, "compose.yaml:9"],
      [{ name: "IN_BLOCK", hasExample: false }, "compose.yaml:11"],
    ]);
    expect(published(model)).not.toContain("SENTINELA");
  });

  const PEM_BODY = ["MIIEvQIBADANBgkqhkiG9w0BAQ", "EFAAOCAQ8AMIIBCgKCAQEA", "abc123=="];
  const BEGIN = "-----BEGIN PRIVATE KEY-----";
  const END = "-----END PRIVATE KEY-----";
  const block = (open: string, close: string) =>
    [
      "A=1",
      `${open}${BEGIN}`,
      ...PEM_BODY,
      "u1SU1LfVLPHCozMxH2Mo4l=",
      `${END}${close}`,
      "B=2",
    ].join("\n");

  it.each([
    ["comillas dobles", block('KEY="', '"')],
    ["comillas simples", block("KEY='", "'")],
    ["sin comillas", block("KEY=", "")],
    ["en la línea de abajo", block("KEY=\n", "")],
    ["con CRLF", block("KEY=", "").replaceAll("\n", "\r\n")],
  ])("de una clave PEM %s solo sale el nombre", async (_, text) => {
    expect(await names(text)).toEqual(["A", "KEY", "B"]);
  });

  it.each([
    ["sin cerrar la comilla", 'KEY="abc\nSECRETA=\nxyz=', ["KEY"]],
    ["sin END", `KEY=${BEGIN}\nabc123=\nB=2`, ["KEY"]],
    ["sin BEGIN ni comillas", "KEY=\nMIIEvQIBADANBg\ndGhpcyBpcw=\n\nB=2", ["KEY", "B"]],
    ["base64 partido", `KEY=${"Zm9v".repeat(16)}\ndGhpcyBpcw=\n\nB=2`, ["KEY", "B"]],
    ["base64 suelto en la línea de abajo", "KEY=\ndGhpcyBpcyBhIHNlY3JldA=", ["KEY"]],
    ["relleno doble", "KEY=\nabc123==", ["KEY"]],
    ["continuado con \\", "KEY=a\\\nSECRETA=\\\nxyz=\nB=2", ["KEY", "B"]],
    ["triple comilla", 'KEY="""\nSECRETA=x\n"""\nB=2', ["KEY", "B"]],
    ["comillas dentro", 'KEY="{\n "a": "b"\n}"\nB=2', ["KEY", "B"]],
    ["comentado sin cerrar", '# KEY="abc\n# SECRETA=\n# x"\nB=2', ["KEY", "B"]],
    ["JSON sin comillas", 'KEY={\n"a": 1,\nSECRETA=\n}', ["KEY"]],
  ])("un valor de varias líneas %s no da nombres", async (_, text, expected) => {
    expect(await names(text)).toEqual(expected);
  });

  it("una clave larga no se lleva la variable siguiente", async () => {
    const text = `JWT_SECRET=${"0123456789abcdef".repeat(4)}\nPORT=3000\nLOG_LEVEL=\n`;
    expect(await names(text)).toEqual(["JWT_SECRET", "PORT", "LOG_LEVEL"]);
  });

  it("R18: fast-check, un valor entre comillas nunca da nombres", async () => {
    const line = fc.stringMatching(/^[A-Za-z0-9+/=_ #:{}-]{0,30}$/);
    await fc.assert(
      fc.asyncProperty(
        fc.array(line, { maxLength: 6 }),
        fc.constantFrom('"', "'"),
        async (lines, q) => {
          const inside = lines.map((text) => `CENTINELA_${text}`).join("\n");
          const found = await names(`KEY=${q}x\n${inside}\nfin${q}\nB=2\n`);
          expect(found).toEqual(["KEY", "B"]);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe("R6: ningún valor sale", () => {
  const SENTINEL = "Centinela9x7Q";

  it("ni de los ejemplos, ni de Compose, ni del Dockerfile", async () => {
    const model = await factsOf({
      ".env.example": `A=${SENTINEL}\n# B=${SENTINEL}\nC="${SENTINEL}"\n`,
      "compose.yaml": `services:\n  db:\n    image: \${IMG:-${SENTINEL}}\n    environment:\n      P: ${SENTINEL}\n      Q: \${Q:-${SENTINEL}}\n`,
      "docker-compose.yml": `services:\n  db:\n    environment:\n      - R=${SENTINEL}\n      - S=\${S:?${SENTINEL}}\n`,
      Dockerfile: `ENV A=${SENTINEL}\nARG B=${SENTINEL}\n`,
    });
    expect(published(model)).not.toContain(SENTINEL);
  });

  it("las claves de los demás textos se tapan y se cuentan", async () => {
    const token = `ghp_${"a1".repeat(20)}`;
    const project = await analyze({
      ...CODE,
      "package.json": JSON.stringify({
        description: `usa ${token}`,
        scripts: { a: `curl -H "Authorization: Bearer ${token}"` },
      }),
    });
    expect(published(project.model)).not.toContain(token);
    expect(project.model.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "secret-redacted",
        at: { path: "package.json", span: null },
      }),
    );
  });

  it("de git+https://usuario:clave@… no sale nada", async () => {
    const url = "git+https://usuario:Centinela9x7Q@github.com/x/y.git";
    const model = await factsOf({
      "package.json": JSON.stringify({
        dependencies: { react: url },
        description: url,
        scripts: { a: `pip install ${url}`, b: "git clone https://Centinela9x7Q@host/x" },
        engines: { node: url },
      }),
      "requirements.txt": `flask @ ${url}\n${url}\n--index-url ${url}\nfastapi>=1 --x ${url}\n`,
      "pyproject.toml": `[project]\ndependencies = ["django @ ${url}"]\n`,
    });
    expect(published(model)).not.toContain("Centinela9x7Q");
    expect(published(model)).not.toContain("usuario:");
  });
});
