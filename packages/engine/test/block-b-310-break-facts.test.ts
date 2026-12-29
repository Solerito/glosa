// Lo que se saca de Compose, de .NET, de SQL y de las órdenes, buscando lo que se inventa (R16 y R17).
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildReadme } from "../src";
import { launchers } from "../src/analysis/facts/launchers";
import { factsOf, values } from "./facts-helpers";

const compose = (body: string) => ({
  "compose.yaml": `services:\n  db:\n    image: postgres\n${body}`,
});

describe("un `$` dentro de una clave escrita no la trocea", () => {
  // Las claves son falsas. Compose interpolaría ese trozo, pero enseñarlo es enseñar media clave.
  it.each([
    ["una contraseña", '      POSTGRES_PASSWORD: "S3cr$tPassw0rd"\n', "tPassw0rd"],
    ["la de una dirección", "      DATABASE_URL: postgres://admin:Zx9q$mK2pQ7@db/app\n", "mK2pQ7"],
    [
      "un resumen bcrypt",
      '      ADMIN_PASSWORD_HASH: "$2y$10$AbCdEfGhIjKlMnOpQrStUu"\n',
      "AbCdEfGhIjKl",
    ],
  ])("R16: %s no sale como variable ni en el README", async (_, line, piece) => {
    const model = await factsOf(compose(`    environment:\n${line}`));
    expect(JSON.stringify(model.facts.environment)).not.toContain(piece);
    expect(JSON.stringify(buildReadme(model, "complete"))).not.toContain(piece);
  });

  it("R16: `$$NOMBRE` no pide ninguna variable, se llame como se llame", async () => {
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^[A-Z_][A-Z0-9_]{0,12}$/), async (name) => {
        const model = await factsOf(compose(`    command: "echo $$${name} $\${${name}}"\n`));
        expect(values(model.facts.environment)).toEqual([]);
      }),
      { numRuns: 25 },
    );
  });
});

describe("`Directory.Packages.props`", () => {
  const project = (items: string) =>
    `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup>${items}</ItemGroup></Project>`;

  it("R17: una versión con condición no se da por segura", async () => {
    const model = await factsOf({
      "Directory.Packages.props": project(
        `<PackageVersion Include="Microsoft.EntityFrameworkCore" Version="8.0.1" Condition="'$(TargetFramework)'=='net8.0'"/>`,
      ),
      "a/a.csproj": project('<PackageReference Include="Microsoft.EntityFrameworkCore"/>'),
    });
    expect(JSON.stringify(model.facts.stack)).not.toContain("8.0.1");
  });
});

describe("`DROP SCHEMA` y `DROP DATABASE`", () => {
  const tables = async (files: Record<string, string>) =>
    (await factsOf(files)).entities.map(({ name }) => name).sort();

  it("R17: un archivo de MySQL aparte no hace que un volcado de PostgreSQL pierda tablas", async () => {
    const found = await tables({
      "a_mysql.sql": "CREATE TABLE `z` (id int);\n",
      "b_postgres.sql": "CREATE TABLE app.users (id int);\nDROP SCHEMA app;\n",
    });
    expect(found).toEqual(["app.users", "z"]);
  });

  it("R17: el de PostgreSQL solo las conserva", async () => {
    const found = await tables({ "a.sql": "CREATE TABLE app.users (id int);\nDROP SCHEMA app;\n" });
    expect(found).toEqual(["app.users"]);
  });

  it("R17: en MySQL, `DROP DATABASE` borra las tablas igual que `DROP SCHEMA`", async () => {
    const found = await tables({
      "a.sql": "CREATE TABLE `app`.`users` (id int);\nDROP DATABASE app;\n",
    });
    expect(found).toEqual([]);
  });
});

describe("lo que va entre comillas no es otra orden", () => {
  it("R17: sea cual sea el texto", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom(..."ab ;|&#\n'()$") }), (text) => {
        const found = launchers([["test", `echo "${text}" && jest`]]);
        expect([...found.keys()].filter((key) => !key.startsWith("echo"))).toEqual(["jest"]);
      }),
      { numRuns: 300 },
    );
  });
});
