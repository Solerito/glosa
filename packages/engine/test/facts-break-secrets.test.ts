// R6 y R18 de la 2.1: ningún valor, ni un trozo de él, sale en `facts` ni en los avisos.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ProjectModel } from "../src";
import { factsOf, values } from "./facts-helpers";

const S = "Centinela9x7Q";
const published = (model: ProjectModel) => JSON.stringify([model.facts, model.diagnostics]);
const names = async (text: string) =>
  values((await factsOf({ ".env.example": text })).facts.environment).map((v) => v.name);

/** Líneas de dentro de un valor que se parecen a una variable. Todas llevan la marca. */
const inner = fc.constantFrom(
  `CENTINELA_A=`,
  `CENTINELA_B=x`,
  `export CENTINELA_C=1`,
  `# CENTINELA_D=2`,
  `centinela=`,
  `  centinela: 3`,
  ``,
);

const BEGIN = "-----BEGIN PRIVATE KEY-----";
const END = "-----END PRIVATE KEY-----";
type Shape = (lines: string[]) => string;
const SHAPES: Record<string, Shape> = {
  "comillas dobles": (l) => `KEY="x\n${l.join("\n")}\nfin"`,
  "comillas simples": (l) => `KEY='x\n${l.join("\n")}\nfin'`,
  "comilla invertida": (l) => `export KEY=\`x\n${l.join("\n")}\nfin\``,
  "triple comilla": (l) => `KEY="""\n${l.join("\n")}\n"""`,
  "PEM sin comillas": (l) => `KEY=${BEGIN}\n${l.join("\n")}\n${END}`,
  "PEM debajo del nombre": (l) => `KEY=\n${BEGIN}\n${l.join("\n")}\n${END}`,
  "PEM entre comillas": (l) => `KEY="${BEGIN}\n${l.join("\n")}\n${END}"`,
  "comillas sin cerrar": (l) => `KEY="x\n${l.join("\n")}`,
};

describe("R18: un valor de varias líneas no da nombres (fast-check)", () => {
  it.each(Object.entries(SHAPES))("R18: %s, con LF y CRLF", async (label, shape) => {
    await fc.assert(
      fc.asyncProperty(fc.array(inner, { maxLength: 5 }), fc.boolean(), async (lines, crlf) => {
        const text = `${shape(lines)}\nB=2\n`;
        const found = await names(crlf ? text.replaceAll("\n", "\r\n") : text);
        expect(found).toEqual(label === "comillas sin cerrar" ? ["KEY"] : ["KEY", "B"]);
      }),
      { numRuns: 30 },
    );
  });

  // FALLO: si el lector no entiende la primera línea, no salta las del valor.
  it.each([
    ["NOMBRE: valor (dotenv lo admite)", 'KEY: "abc\ncentinela=resto\nfin"\nB=2'],
    ["NOMBRE: valor y línea sin valor", 'KEY: "abc\nCENTINELA_X=\nfin"\nB=2'],
    ["nombre con guion", 'my-key="abc\ncentinela=resto\nfin"\nB=2'],
    ["nombre con punto", 'spring.key="abc\ncentinela=resto\nfin"\nB=2'],
    ["comillas $'…' de bash", "KEY=$'abc\ncentinela=resto\nfin'\nB=2"],
    ["documento en línea", "KEY=$(cat <<EOF\ncentinela=resto\nEOF\n)\nB=2"],
    ["JSON con una llave dentro de una cadena", 'KEY={\n "a": "}",\ncentinela=resto\n}\nB=2'],
  ])("R18: %s no enseña un trozo del valor", async (_, text) => {
    expect((await names(text)).filter((name) => /centinela/i.test(name))).toEqual([]);
  });

  // FALLO: base64 o base32 con relleno, en la línea de abajo y corto, pasa por nombre.
  it.each([
    ["base64 en minúsculas", "KEY=\ncentinelavalor=\nB=2"],
    ["base32 de un TOTP", "KEY=\nCENTINELA2PK3PXP=\nB=2"],
  ])("R18: %s debajo de su nombre no sale como nombre", async (_, text) => {
    expect((await names(text)).filter((name) => /centinela/i.test(name))).toEqual([]);
  });

  // FALLO: una frase de un comentario que cita BEGIN abre un «valor» que no acaba nunca.
  it("R18: un comentario que menciona -----BEGIN no esconde las variables siguientes", async () => {
    const text = `# Debe empezar por ${BEGIN}\nFIREBASE_KEY=\nPORT=3000\n`;
    expect(await names(text)).toEqual(["FIREBASE_KEY", "PORT"]);
  });
});

const operator = fc.constantFrom(":-", "-", ":?", "?", ":+", "+");
const interpolation = fc
  .tuple(operator, operator, fc.boolean())
  .map(([a, b, nested]) => (nested ? `\${A${a}\${B${b}${S}}}` : `\${A${a}${S}}`));
const CONTEXTS: ((v: string) => string)[] = [
  (v) => `services:\n  db:\n    image: ${v}\n`,
  (v) => `services:\n  db:\n    image: "${v}"\n`,
  (v) => `services:\n  db:\n    command: |\n      echo ${v} $\${NOPE}\n      # ${v}\n`,
  (v) => `services:\n  db:\n    command: >-\n      echo\n      ${v}\n# ${v}\n`,
  (v) => `services:\n  db:\n    environment:\n      P: ${S}\n      Q: ${v}\n`,
  (v) => `services:\n  db:\n    environment:\n      - P=${S}\n      - Q=${v}\n`,
  (v) => `services:\n  db:\n    environment: {P: ${S}, Q: "${v}"}\n`,
  (v) => `services:\n  "${v}": {}\n  db:\n    labels:\n      "${v}": x\n`,
];

describe("R6: ningún valor sale de Compose (fast-check)", () => {
  it("R6: valores por defecto, mensajes, anidados y en cualquier forma de YAML", async () => {
    await fc.assert(
      fc.asyncProperty(
        interpolation,
        fc.constantFrom(...CONTEXTS),
        fc.boolean(),
        async (value, context, crlf) => {
          const text = context(value);
          const model = await factsOf({
            "compose.yaml": crlf ? text.replaceAll("\n", "\r\n") : text,
          });
          expect(published(model)).not.toContain(S);
          expect(published(model)).not.toContain("NOPE");
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("R6: claves en una URL", () => {
  const everywhere = (url: string) => ({
    "package.json": JSON.stringify({
      description: url,
      license: url,
      packageManager: `yarn@${url}+sha512.abc`,
      engines: { node: url },
      scripts: { a: `pip install ${url}` },
      dependencies: { react: url },
    }),
    "pyproject.toml": `[project]\nrequires-python = "${url}"\ndescription = "${url}"\n`,
    "A.csproj": `<Project><PropertyGroup><Description>${url}</Description><TargetFramework>${url}</TargetFramework></PropertyGroup></Project>`,
    "compose.yaml": `services:\n  db:\n    image: ${url}\n`,
  });

  it.each([
    `git+https://usuario:${S}@host/x.git`,
    `https://usuario:p@${S}@host/x`,
    `https://${S}@host/x`,
    `redis://:${S}@host`,
  ])("R6: de %s no sale la clave en ningún dato", async (url) => {
    expect(published(await factsOf(everywhere(url)))).not.toContain(S);
  });

  // FALLO (leve): una clave en base64 sin codificar lleva `/` y no se tapa.
  it("R6: tampoco si la clave lleva una barra", async () => {
    const model = await factsOf(everywhere(`https://usuario:ab/${S}@host/x`));
    expect(published(model)).not.toContain(S);
  });
});
