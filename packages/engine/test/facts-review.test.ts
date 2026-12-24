// Lo que cambió en la 2.1 tras revisarla: R5, R11, R13, R15, R18, R19, R20 y las URL de R6.
import { describe, expect, it } from "vitest";
import { hideUrlUsers } from "../src/analysis/facts/url-users";
import { CODE, diagnosticsOf, factsOf, listed, single, values } from "./facts-helpers";

const MIT_BODY =
  "Permission is hereby granted, free of charge, to any person obtaining a copy of this software.\nThe above copyright notice and this permission notice shall be included.\n";

const csproj = (...packages: [string, string][]) =>
  `<Project><ItemGroup>${packages
    .map(([name, version]) => `<PackageReference Include="${name}" Version="${version}"/>`)
    .join("")}</ItemGroup></Project>`;

describe("R5: carpetas que empiezan por punto", () => {
  it("nada de lo que hay dentro cuenta; los archivos con punto de fuera, sí", async () => {
    const { facts } = await factsOf({
      ".claude/skills/x/Dockerfile.go": "FROM x\n",
      ".devcontainer/compose.yaml": "services:\n  dev: {}\n",
      "web/.cache/package.json": '{"name":"cache","scripts":{"a":"b"}}',
      ".github/README.md": "x",
      ".env.example": "A=1\n",
    });
    expect(facts.docker.status).toBe("missing");
    expect(facts.scripts.status).toBe("missing");
    expect(facts.name.status).toBe("missing");
    expect(values(facts.environment)).toEqual([{ name: "A", hasExample: true }]);
    expect(values(facts.structure).map(({ path }) => path)).toEqual(["src"]);
  });
});

describe("R5 y R20: un manifiesto de prueba cuenta solo para tests", () => {
  it("un .Tests.csproj da su framework y nada más", async () => {
    const tests = `<Project><PropertyGroup><AssemblyName>X.Tests</AssemblyName><Description>d</Description><TargetFramework>net8.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="xunit" Version="2.9.0"/><PackageReference Include="Serilog" Version="4"/></ItemGroup></Project>`;
    const { facts } = await factsOf({ "api.Tests/Api.Tests.csproj": tests });
    expect(listed(facts.tests)).toEqual([
      [{ framework: "xUnit", script: null }, "api.Tests/Api.Tests.csproj:1"],
    ]);
    expect(facts.name.status).toBe("missing");
    expect(facts.requirements.status).toBe("missing");
    expect(facts.install.status).toBe("missing");
    expect(values(facts.stack).map(({ name }) => name)).toEqual(["TypeScript"]);
    expect(values(facts.structure).map(({ path }) => path)).toEqual(["src"]);
  });

  it("no rompe la regla de la raíz: el otro manifiesto sigue siendo el único", async () => {
    const { facts } = await factsOf({
      "app/package.json": '{"name":"app"}',
      "e2e/package.json":
        '{"name":"e2e","scripts":{"smoke":"playwright test"},"devDependencies":{"@playwright/test":"^1"}}',
    });
    expect(single(facts.name)).toEqual(["app", "app/package.json:1"]);
    expect(values(facts.tests)).toEqual([{ framework: "Playwright", script: "smoke" }]);
    expect(facts.scripts.status).toBe("missing");
  });

  it("uno de prueba dentro de fixtures u oculto no cuenta para nada", async () => {
    const { facts } = await factsOf({
      "fixtures/A.Tests.csproj": csproj(["xunit", "2"]),
      ".x/B.Tests.csproj": csproj(["NUnit", "4"]),
    });
    expect(facts.tests.status).toBe("missing");
  });
});

describe("R13: la versión es la del paquete principal", () => {
  it("un satélite no da la versión del framework", async () => {
    const { facts } = await factsOf({
      "Api.csproj": csproj(["Npgsql.EntityFrameworkCore.PostgreSQL", "9.0.4"]),
    });
    expect(values(facts.stack).at(-1)).toEqual({
      name: "Entity Framework Core",
      version: null,
      kind: "framework",
    });
  });

  it("dos .csproj de la misma carpeta no chocan por sus satélites", async () => {
    const { facts } = await factsOf({
      "a/A.csproj": csproj(["Microsoft.EntityFrameworkCore.SqlServer", "10.0.8"]),
      "a/B.csproj": csproj(
        ["Npgsql.EntityFrameworkCore.PostgreSQL", "9.0.4"],
        ["Microsoft.EntityFrameworkCore", "10.0.8"],
      ),
    });
    expect(listed(facts.stack).slice(2)).toEqual([
      [{ name: "Entity Framework Core", version: "10.0.8", kind: "framework" }, "a/B.csproj:1"],
    ]);
  });

  it("Swashbuckle se llama por su nombre: su versión no es la de Swagger", async () => {
    const { facts } = await factsOf({
      "A.csproj": csproj(["Swashbuckle.AspNetCore", "10.1.7"]),
    });
    expect(values(facts.stack).at(-1)).toEqual({
      name: "Swashbuckle",
      version: "10.1.7",
      kind: "tool",
    });
  });
});

describe("R20: la librería playwright", () => {
  const tests = async (name: string, scripts: Record<string, string>) =>
    values(
      (
        await factsOf({
          "package.json": JSON.stringify({ scripts, devDependencies: { [name]: "1" } }),
        })
      ).facts.tests,
    );

  it("sola no es un framework de pruebas", async () => {
    expect(await tests("playwright", { shot: "node shot.js" })).toEqual([]);
  });

  it("con un script que lanza `playwright test`, sí", async () => {
    expect(await tests("playwright", { e2e: "playwright test" })).toEqual([
      { framework: "Playwright", script: "e2e" },
    ]);
  });

  it.each(["dotenv -e .env -- vitest", "env CI=1 vitest", "npx -p vitest vitest"])(
    "%s lanza vitest",
    async (command) => {
      expect(await tests("vitest", { t: command })).toEqual([{ framework: "Vitest", script: "t" }]);
    },
  );
});

describe("R15: archivos de bloqueo en carpetas de salida", () => {
  it.each(["dist", "coverage", "obj"])("en %s no cuentan", async (folder) => {
    const { facts } = await factsOf({ [`${folder}/package-lock.json`]: "{}" });
    expect(facts.packageManager.status).toBe("missing");
  });
});

describe("R19: nombres de Dockerfile", () => {
  it.each(["Dockerfile.txt", "Dockerfile.dockerignore", "api.Dockerfile.md"])(
    "%s no lo es",
    async (path) => {
      expect((await factsOf({ [path]: "x" })).facts.docker.status).toBe("missing");
    },
  );
});

describe("R11: identificadores y textos", () => {
  it.each(["GPLv3", "Apache2", "BSD3"])(
    "%s no es SPDX: manda el LICENSE, sin conflicto",
    async (license) => {
      const { facts } = await factsOf({
        "package.json": JSON.stringify({ license }),
        LICENSE: MIT_BODY,
      });
      expect(single(facts.license)).toEqual(["MIT", "LICENSE:1"]);
    },
  );

  it.each(["GPL-2.0+", "0BSD", "CC-BY-4.0", "BSD-3-Clause"])("%s sí", async (license) => {
    const { facts } = await factsOf({ "package.json": JSON.stringify({ license }) });
    expect(single(facts.license)).toEqual([license, "package.json:1"]);
  });

  it("el título entre paréntesis, como en Express, sigue siendo un título", async () => {
    const { facts } = await factsOf({ LICENSE: `(The MIT License)\n\n${MIT_BODY}` });
    expect(facts.license).toMatchObject({ status: "found", value: "MIT" });
  });

  it.each([
    ["avisos de terceros detrás de un texto propio", `Propietario.\n\nTercero:\n\n${MIT_BODY}`],
    ["una frase que solo cita la Apache", "See the Apache License, Version 2.0.\n"],
    ["solo el título", "MIT License\n"],
    ["el título de la MPL sin su texto", "Mozilla Public License Version 2.0\n"],
  ])("%s no da licencia", async (_, text) => {
    expect((await factsOf({ LICENSE: text })).facts.license.status).toBe("missing");
  });
});

describe("R18: más formas de .env.example", () => {
  const names = async (text: string) =>
    values((await factsOf({ ".env.example": text })).facts.environment).map((v) => v.name);

  it("un PEM comentado entero no da nombres", async () => {
    const text = "# -----BEGIN PRIVATE KEY-----\n# ABC=\n# -----END PRIVATE KEY-----\nB=2\n";
    expect(await names(text)).toEqual(["B"]);
  });

  it("una línea que no se entiende esconde hasta la línea en blanco", async () => {
    expect(await names("que es esto\nA=1\n# B=2\n\nC=3\n")).toEqual(["C"]);
  });

  it("una asignación de otro tipo no esconde nada", async () => {
    expect(await names("my-key=a\nspring.key=b\nhost: c\nD=1\n")).toEqual(["D"]);
  });

  it("los nombres vacíos corrientes, seguidos, salen", async () => {
    expect(await names("SECRET=\nDEBUG=\napi_key=\nS3=\n")).toEqual([
      "SECRET",
      "DEBUG",
      "api_key",
      "S3",
    ]);
  });
});

describe("R18: un bloque al estilo YAML no se entiende", () => {
  it.each(["KEY: |", "key: >-"])("lo sangrado bajo `%s` no sale", async (first) => {
    const text = `${first}\n  centinela=resto\n  OTRA_CENTINELA=\n`;
    const { facts } = await factsOf({ ".env.example": text });
    expect(facts.environment.status).toBe("missing");
  });
});

describe("R18: un cierre que no casa no cierra", () => {
  it.each(["K=[\n}\ncentinela=resto\n]", "K=(\n}\nCENTINELA_A=\n)", "K={\n)]\ncentinela=resto\n}"])(
    "%s",
    async (text) => {
      const { facts } = await factsOf({ ".env.example": `${text}\nB=2\n` });
      expect(values(facts.environment).map((v) => v.name)).toEqual(["K", "B"]);
    },
  );
});

describe("R6: usuario y clave en una dirección", () => {
  it.each([
    ["https://usuario:ab/cd@host/x", "https://***@host/x"],
    ["https://usuario:p@cd@host/x", "https://***@host/x"],
    ["https://u:1234#cd@host/x", "https://***@host/x"],
    ["redis://:2024/cd@host:6379/0", "redis://***@host:6379/0"],
    ["https://token@host/x", "https://***@host/x"],
    ["//usuario:clave@registry.example/x", "//***@registry.example/x"],
    ["usuario:clave@host:5432/db", "***@host:5432/db"],
    ["ver https://u:c@a.dev y //v:d@b.dev.", "ver https://***@a.dev y //***@b.dev."],
  ])("%s", (url, hidden) => {
    expect(hideUrlUsers(url)).toBe(hidden);
  });

  it.each([
    "https://host/ruta@1.2",
    "https://host.dev:8080/ruta@1.2",
    "https://localhost:3000/@scope/x",
    "git@github.com:org/repo.git",
    "npm:preact@10.1.0",
    "mailto:alguien@example.com",
    "// comentario: ver x@y",
  ])("no toca %s", (url) => {
    expect(hideUrlUsers(url)).toBe(url);
  });
});

describe("los valores desmesurados", () => {
  it("no se publican y se avisa", async () => {
    const model = await factsOf({
      ...CODE,
      "package.json": JSON.stringify({ scripts: { a: "x".repeat(10_000), b: "ok" } }),
    });
    expect(values(model.facts.scripts)).toEqual([{ name: "b", command: "ok" }]);
    expect(diagnosticsOf(model, "limit-reached")).toEqual([
      {
        severity: "warning",
        code: "limit-reached",
        params: { limit: "manifests" },
        at: null,
      },
    ]);
  });
});
