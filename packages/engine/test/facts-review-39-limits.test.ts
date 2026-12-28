// Límites de los fallos 13, 14, 126 y 142 de la 3.9.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { launchers } from "../src/analysis/facts/launchers";
import { classes } from "./diagram-helpers";
import { factsOf, values } from "./facts-helpers";
import { sectionOf } from "./readme-helpers";

const jestScript = async (command: string) => {
  const manifest = JSON.stringify({ scripts: { t: command }, devDependencies: { jest: "^1" } });
  return values((await factsOf({ "package.json": manifest })).facts.tests);
};

describe("fallo 13: un filtro de archivos no es una suborden de la herramienta", () => {
  it.each(["jest cache", "jest verify", "jest version", "jest info"])("fallo 13: %s", async (c) => {
    expect(await jestScript(c)).toEqual([{ framework: "Jest", script: "t" }]);
  });
});

describe("fallo 126: coberturas con umbrales", () => {
  it.each([
    "nyc --lines 80 mocha",
    "nyc --check-coverage --branches 80 mocha",
    "c8 --check-coverage --lines 80 mocha",
    "c8 --functions 100 mocha",
  ])("fallo 126: %s", async (command) => {
    expect(launchers([["t", command]]).get("mocha")).toBe("t");
  });

  it("fallo 126: fast-check, los envoltorios encadenados no esconden la orden", async () => {
    const wrapper = fc.constantFrom(
      ...["npx", "cross-env A=1", "dotenv --", "pnpm exec", "nyc", "c8 --", "nyc --reporter text"],
    );
    await fc.assert(
      fc.property(fc.array(wrapper, { maxLength: 4 }), (before) => {
        expect(launchers([["t", [...before, "jest"].join(" ")]]).get("jest")).toBe("t");
      }),
    );
  });
});

const compose = async (files: Record<string, string>) => {
  const model = await factsOf(files);
  const services = values(model.facts.docker);
  return {
    onDemand: [...new Set(services.filter((s) => s.onDemand).map((s) => s.name))],
    text: sectionOf(model, "docker").markdown,
  };
};
const BASE = "services:\n  base:\n    image: x\n";

describe("fallo 14: `extends` hereda el perfil y las copias", () => {
  it.each(["profiles: [x]", "scale: 0"])("fallo 14: %s, en el mismo archivo", async (setting) => {
    const text = `${BASE}    ${setting}\n  child:\n    extends:\n      service: base\n`;
    expect((await compose({ "compose.yaml": text })).onDemand).toEqual(["base", "child"]);
  });
});

describe("fallo 14: el `override` puede quitar lo que puso la base", () => {
  const override = (setting: string) => `services:\n  db:\n    ${setting}\n`;
  it.each([
    ["profiles: [x]", "profiles: !reset []"],
    ["profiles: [x]", "profiles: !override []"],
    ["deploy: { replicas: 0 }", "deploy: { replicas: 2 }"],
  ])("fallo 14: %s y después %s", async (base, after) => {
    const found = await compose({
      "compose.yaml": `services:\n  db:\n    image: x\n    ${base}\n`,
      "compose.override.yaml": override(after),
    });
    expect(found.text).not.toContain("solo arrancan si se piden");
  });
});

describe("fallo 14: el tope de 50 no esconde la orden", () => {
  it("fallo 14: 55 con perfil y 5 sin él, `docker compose up` sale", async () => {
    const rows = Array.from(
      { length: 60 },
      (_, i) => `  s${i}:\n    image: x\n${i < 55 ? "    profiles: [x]\n" : ""}`,
    );
    const found = await compose({ "compose.yaml": `services:\n${rows.join("")}` });
    expect(found.text).toContain("docker compose up");
  });
});

describe("fallo 142: las partes de un tipo son una caja", () => {
  const boxes = async (path: string, source: string) =>
    classes(await factsOf({ [path]: source })).nodes.map(({ label }) => label);

  it("fallo 142: `static` escrito solo en una parte de una `partial class`", async () => {
    const source = "static partial class S { static void A() {} }\npartial class S { }\n";
    expect(await boxes("S.cs", source)).toEqual(["S"]);
  });

  it("fallo 142: `O.In` y `O<T>.In` son dos tipos", async () => {
    const source = "class O { class In {} }\nclass O<T> { class In {} }\n";
    expect((await boxes("O.cs", source)).filter((label) => label === "O.In")).toHaveLength(2);
  });
});
