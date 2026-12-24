// R5, R11, R19 a R22 de la 2.1: reglas y límites.
import { describe, expect, it } from "vitest";
import { analyzeProject } from "../src";
import { extractFacts } from "../src/analysis/facts/facts";
import { redactSecrets } from "../src/security/redact";
import { analyze, fixtureFiles, open, projectOf, request } from "./analyze-helpers";
import { CODE, diagnosticsOf, factsOf, single, values } from "./facts-helpers";

const MIT =
  "Permission is hereby granted, free of charge, to any person obtaining a copy of this software.\nThe above copyright notice and this permission notice shall be included.\n";

describe("R11: la licencia", () => {
  // FALLOS: basta con que el texto cite una licencia para darla como la del proyecto.
  it.each([
    [
      "propietaria que cita a sus dependencias",
      "Copyright ACME. All rights reserved.\nBundled libraries are under the Apache License, Version 2.0.\n",
    ],
    [
      "propietaria que niega la GPL",
      "Proprietary. NOT released under the GNU General Public License version 3.\n",
    ],
  ])("R11: una licencia %s no se reconoce", async (_, text) => {
    const { facts } = await factsOf({ LICENSE: text });
    expect(facts.license.status).toBe("missing");
  });

  it("R11: un aviso de doble licencia no se queda en una sola", async () => {
    const text =
      "Licensed under either of Apache License, Version 2.0 or MIT license at your option.\n";
    const { facts } = await factsOf({ LICENSE: text });
    expect(facts.license.status).not.toBe("found");
  });

  it.each(["MIT OR Apache-2.0", "(MIT OR Apache-2.0)"])(
    "R11: %s con un LICENSE MIT no es un conflicto",
    async (license) => {
      const { facts } = await factsOf({
        "package.json": JSON.stringify({ license }),
        LICENSE: MIT,
      });
      expect(single(facts.license)).toEqual([license, "package.json:1", "LICENSE:1"]);
    },
  );

  it.each(["UNLICENSED", "SEE LICENSE IN LICENSE.md", { type: "MIT" }])(
    "R11: %j no es un identificador",
    async (license) => {
      const { facts } = await factsOf({ "package.json": JSON.stringify({ license }) });
      expect(facts.license.status).toBe("missing");
    },
  );
});

describe("R20: el script que lanza las pruebas", () => {
  const scriptOf = async (command: string) => {
    const { facts } = await factsOf({
      "package.json": JSON.stringify({
        devDependencies: { vitest: "1" },
        scripts: { pruebas: command },
      }),
    });
    return values(facts.tests)[0]?.script;
  };

  it.each([
    "npx vitest",
    "cross-env CI=1 vitest run",
    "CI=true vitest",
    "tsc && vitest",
    "pnpm exec vitest",
  ])("R20: %s", async (command) => {
    expect(await scriptOf(command)).toBe("pruebas");
  });

  it.each(["echo vitest", "vitest-ui", "myvitest", "pnpm add -D vitest"])(
    "R20: %s no lo lanza",
    async (command) => {
      expect(await scriptOf(command)).toBeNull();
    },
  );

  // FALLOS: formas corrientes de lanzarlo que quedan en `null`.
  it.each(["npx --yes vitest", "npm exec vitest", "yarn run vitest", "./node_modules/.bin/vitest"])(
    "R20: %s sí lo lanza",
    async (command) => {
      expect(await scriptOf(command)).toBe("pruebas");
    },
  );
});

describe("R19: cada Dockerfile", () => {
  const found = async (path: string) =>
    values((await factsOf({ [path]: "FROM x\n" })).facts.docker).map((item) => item.name);

  it.each(["Dockerfile", "api/Dockerfile.prod"])("R19: %s cuenta", async (path) => {
    expect(await found(path)).toEqual([path]);
  });

  // FALLOS (leves).
  it("R19: api.Dockerfile cuenta", async () => {
    expect(await found("api.Dockerfile")).toEqual(["api.Dockerfile"]);
  });

  it("R19: Dockerfile.md no es un Dockerfile", async () => {
    expect(await found("Dockerfile.md")).toEqual([]);
  });
});

describe("R5 y R21: lo que no cuenta", () => {
  it("R5: un archivo de bloqueo ignorado por .gitignore no da gestor", async () => {
    const { facts } = await factsOf({
      ".gitignore": "package-lock.json\nweb/\n",
      "package-lock.json": "{}",
      "web/package.json": '{"name":"w","scripts":{"a":"b"}}',
    });
    expect(facts.packageManager.status).toBe("missing");
    expect(facts.scripts.status).toBe("missing");
    expect(facts.name.status).toBe("missing");
  });

  it("R5: excluidos a mano, ni el manifiesto ni el archivo de bloqueo", async () => {
    const input = await open({
      ...CODE,
      "package.json": '{"name":"x"}',
      "package-lock.json": "{}",
    });
    const overrides = ["package.json", "package-lock.json"].map((path) => ({
      path,
      include: false,
    }));
    const { model } = projectOf(await analyzeProject(request(input, { overrides })));
    expect(model.facts.name.status).toBe("missing");
    expect(model.facts.packageManager.status).toBe("missing");
  });

  it("R21: la estructura no cuenta ignorados, dependencias, generados ni pruebas", async () => {
    const { facts } = await factsOf({
      ".gitignore": "*.log\n",
      "web/a.md": "x",
      "web/b.log": "x",
      "web/dist/c.js": "x",
      "web/node_modules/d/index.js": "x",
      "web/e.test.ts": "x",
      "__proto__/f.md": "x",
    });
    expect(values(facts.structure)).toEqual([
      { path: "__proto__", fileCount: 1 },
      { path: "src", fileCount: 1 },
      { path: "web", fileCount: 1 },
    ]);
  });
});

describe("R22: los topes, justo en el borde", () => {
  const manifests = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [`p${i}/package.json`, `{"scripts":{"s${i}":"x"}}`]),
    );

  it.each([
    [200, 0],
    [201, 1],
  ])("R22: con %i manifiestos hay %i avisos", async (count, warnings) => {
    // Lo que no se lee no gasta el tope.
    const project = await analyze({
      ...CODE,
      ...manifests(count),
      "package-lock.json": "{}",
      "README.md": "x",
      Dockerfile: "x",
    });
    expect(values(project.model.facts.scripts)).toHaveLength(200);
    expect(diagnosticsOf(project.model, "limit-reached")).toHaveLength(warnings);
  });

  it("R22: 256 KB más un byte no se interpreta", async () => {
    const model = await factsOf({
      "package.json": '{"scripts":{"a":"b"}}'.padEnd(256 * 1024 + 1, " "),
    });
    expect(model.facts.scripts.status).toBe("missing");
    expect(diagnosticsOf(model, "limit-reached")).toHaveLength(1);
  });

  it("R22: cuentan los bytes, no los caracteres", async () => {
    const model = await factsOf({
      "package.json": `{"scripts":{"a":"${"ñ".repeat(140_000)}"}}`,
    });
    expect(model.facts.scripts.status).toBe("missing");
    expect(diagnosticsOf(model, "limit-reached")).toHaveLength(1);
  });
});

describe("R23: un proyecto normal", () => {
  it("R23: los hechos de fixtures/facts salen con margen sobre los 100 ms", async () => {
    const files = fixtureFiles("facts");
    const { model, sources } = await analyze(files);
    const texts = new Map(sources);
    const start = performance.now();
    extractFacts({
      files: model.files,
      sources: texts,
      redact: (_, text) => redactSecrets(text).text,
    });
    // Margen para una CI lenta: en el portátil son pocos milisegundos.
    expect(performance.now() - start).toBeLessThan(300);
  });
});
