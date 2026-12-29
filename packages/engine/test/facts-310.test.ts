// Compose (`extends`, `include`, `$VAR` y `!reset`), versiones centralizadas de NuGet, pruebas de
// PDM y las órdenes que lanzan los scripts.
import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { buildReadme, type ProjectModel, renderReadme } from "../src";
import { launchers } from "../src/analysis/facts/launchers";
import { diagnosticsOf, factsOf, listed, values } from "./facts-helpers";

const readmeOf = (model: ProjectModel) => renderReadme(buildReadme(model, "complete").sections);

/** La sección de Docker ya pintada, como texto. */
const dockerSection = (model: ProjectModel): string => {
  const html = new MarkdownIt({ html: true }).render(readmeOf(model));
  const from = html.indexOf("<h2>Docker</h2>");
  if (from < 0) return "";
  const to = html.indexOf("<h2>", from + 4);
  return html.slice(from, to < 0 ? html.length : to).replace(/<[^>]*>/g, "");
};

/** De cada servicio, si `up` no lo arranca solo. */
const onDemand = async (files: Record<string, string>) =>
  Object.fromEntries(
    values((await factsOf(files)).facts.docker).map((value) => [value.name, "onDemand" in value]),
  );
const inCompose = (compose: string) => onDemand({ "compose.yaml": compose });

describe("R16: `extends` dentro del mismo archivo", () => {
  it.each([
    ["un perfil heredado", "profiles: [debug]", "extends: base", true],
    ["en su forma larga", "profiles: [debug]", "extends: {service: base}", true],
    ["cero copias heredadas", "scale: 0", "extends: base", true],
    ["réplicas heredadas", "deploy: {replicas: 0}", "extends: base", true],
    ["lo propio manda", "scale: 0", "extends: base\n    scale: 1", false],
    ["los perfiles se suman", "profiles: [a]", "extends: base\n    profiles: []", true],
    ["`!override` los quita", "profiles: [a]", "extends: base\n    profiles: !override []", false],
    [
      "nombrando el propio archivo",
      "scale: 0",
      "extends: {file: ./compose.yaml, service: base}",
      true,
    ],
    [
      "de otro archivo no se sigue",
      "scale: 0",
      "extends: {file: other.yaml, service: base}",
      false,
    ],
    ["de un servicio que no está", "scale: 0", "extends: nadie", false],
  ])("%s", async (_, base, child, expected) => {
    const compose = `services:\n  base:\n    ${base}\n  web:\n    ${child}\n`;
    expect((await inCompose(compose)).web).toBe(expected);
  });

  it("en cadena, y declarada antes que su base", async () => {
    const compose =
      "services:\n  a:\n    extends: b\n  b:\n    extends: c\n  c:\n    profiles: [x]\n";
    expect(await inCompose(compose)).toEqual({ a: true, b: true, c: true });
  });

  it("heredado con `<<`", async () => {
    const compose = "x-a: &a {extends: base}\nservices:\n  base: {scale: 0}\n  web:\n    <<: *a\n";
    expect((await inCompose(compose)).web).toBe(true);
  });

  it("un ciclo no se sigue sin fin", async () => {
    const compose = "services:\n  a: {extends: b}\n  b: {extends: a}\n  c: {extends: c}\n";
    expect(await inCompose(compose)).toEqual({ a: false, b: false, c: false });
  });

  it("una cadena de miles de servicios termina pronto", async () => {
    const chain = Array.from({ length: 4_000 }, (_, i) => `  s${i}: {extends: s${i + 1}}\n`);
    const compose = `services:\n${chain.join("")}  s4000: {scale: 0}\n`;
    const started = performance.now();
    expect((await inCompose(compose)).s0).toBe(true);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe("R16: `include` no se sigue, y se dice", () => {
  const INCLUDE = "include:\n  - other/compose.yaml\n";

  it("con solo `include`, el README lo dice y no inventa servicios ni órdenes", async () => {
    const model = await factsOf({ "compose.yaml": INCLUDE });
    expect(values(model.facts.docker)).toEqual([]);
    expect(diagnosticsOf(model, "limit-reached").map(({ params }) => params)).toEqual([
      { limit: "compose-include", path: "compose.yaml" },
    ]);
    const section = dockerSection(model);
    expect(section).toContain("El include de compose.yaml no se ha seguido");
    expect(section).not.toContain("docker compose up\n");
  });

  it("de lo que está en otro archivo no dice que `up` no lo levante", async () => {
    const model = await factsOf({
      "compose.yaml": INCLUDE,
      "compose.db.yaml": "services:\n  db: {image: i}\n",
    });
    const section = dockerSection(model);
    expect(section).toContain("db");
    expect(section).toContain("no se ha seguido");
    expect(section).not.toContain("no encuentra");
    expect(section).not.toContain("no levanta");
  });

  it("junto a servicios propios, la orden sigue saliendo", async () => {
    const model = await factsOf({
      "compose.yaml": `${INCLUDE}services:\n  web: {image: i}\n`,
      "compose.prod.yaml": "services:\n  proxy: {image: i}\n",
    });
    const section = dockerSection(model);
    expect(section).toContain("docker compose up");
    expect(section).toContain("no se ha seguido");
    expect(section).not.toContain("no levanta");
  });

  it("sin `include` no cambia nada", async () => {
    const model = await factsOf({
      "compose.yaml": "services:\n  web: {image: i}\n",
      "compose.prod.yaml": "services:\n  proxy: {image: i}\n",
    });
    expect(diagnosticsOf(model, "limit-reached")).toEqual([]);
    const section = dockerSection(model);
    expect(section).toContain("Servicios que docker compose up no levanta");
    expect(section).not.toContain("include");
  });

  it("un `include` vacío o dentro de un servicio no es el de Compose", async () => {
    const model = await factsOf({
      "compose.yaml": "include: []\nservices:\n  web: {include: x, image: i}\n",
    });
    expect(diagnosticsOf(model, "limit-reached")).toEqual([]);
  });
});

describe("R16: `$VAR` sin llaves", () => {
  const variables = async (value: string) =>
    values(
      (await factsOf({ "compose.yaml": `services:\n  web:\n    image: ${value}\n` })).facts
        .environment,
    ).map(({ name }) => name);

  it.each([
    ["sola", "$TAG", ["TAG"]],
    ["pegada a texto", "app:$TAG-alpine", ["TAG"]],
    ["dos seguidas", "$A$B", ["A", "B"]],
    ["entre comillas", '"$A:$B"', ["A", "B"]],
    ["tras un dólar escrito", "$$$TAG", ["TAG"]],
    ["un dólar escrito no es una variable", "$$TAG", []],
    ["ni con llaves", "$${TAG}", []],
    ["ni seguido de una cifra", "a$1", []],
    ["ni suelto", '"^a$"', []],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: es la sintaxis de Compose.
    ["con llaves sigue igual", "${TAG:-latest}", ["TAG"]],
  ])("%s", async (_, value, expected) => {
    expect(await variables(value)).toEqual(expected);
  });
});

describe("R16: un servicio quitado con `!reset`", () => {
  const BASE = "services:\n  web: {image: i}\n  db: {image: i}\n";

  it("no sale como levantado", async () => {
    const model = await factsOf({
      "compose.yaml": BASE,
      "compose.override.yaml": "services:\n  db: !reset {}\n",
    });
    expect(values(model.facts.docker).map(({ name }) => name)).toEqual(["web"]);
  });

  it("en un segundo documento, igual", async () => {
    const model = await factsOf({
      "compose.yaml": `${BASE}---\nservices:\n  db: !reset null\n`,
    });
    expect(values(model.facts.docker).map(({ name }) => name)).toEqual(["web"]);
  });

  it("lo que un archivo que `up` no lee declara, se queda en él", async () => {
    const model = await factsOf({
      "compose.yaml": BASE,
      "compose.override.yaml": "services:\n  db: !reset {}\n",
      "compose.prod.yaml": "services:\n  db: {image: p}\n  web: !reset {}\n",
    });
    const found = listed(model.facts.docker);
    expect(found).toHaveLength(2);
    expect(found).toContainEqual([{ kind: "service", name: "web" }, "compose.yaml:2"]);
    expect(found).toContainEqual([{ kind: "service", name: "db" }, "compose.prod.yaml:2"]);
  });

  it("si después se declara otra vez, vuelve, sin lo que tenía", async () => {
    expect(
      await onDemand({
        "compose.yaml": `services:\n  db: {profiles: [x]}\n---\nservices:\n  db: !reset {}\n---\nservices:\n  db: {image: i}\n`,
      }),
    ).toEqual({ db: false });
  });

  it("`!override` no lo quita", async () => {
    expect(
      await onDemand({
        "compose.yaml": BASE,
        "compose.override.yaml": "services:\n  db: !override {image: o}\n",
      }),
    ).toEqual({ web: false, db: false });
  });
});

describe("R17: versiones de `Directory.Packages.props`", () => {
  const props = (items: string, enabled = "true") =>
    `<Project><PropertyGroup><ManagePackageVersionsCentrally>${enabled}</ManagePackageVersionsCentrally></PropertyGroup>\n<ItemGroup>${items}</ItemGroup></Project>\n`;
  const version = (id: string, value: string) =>
    `<PackageVersion Include="${id}" Version="${value}" />`;
  const project = (...references: string[]) =>
    `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup>\n${references.join("\n")}\n</ItemGroup></Project>\n`;
  const reference = (id: string, rest = "") => `<PackageReference Include="${id}" ${rest}/>`;

  const versions = async (files: Record<string, string>) =>
    values((await factsOf(files)).facts.stack)
      .filter(({ name }) => name === "Serilog" || name === "Dapper")
      .map(({ name, version: found }) => `${name} ${found}`)
      .sort();

  it("la que falta en la referencia sale del archivo de la raíz, sin distinguir mayúsculas", async () => {
    expect(
      await versions({
        "Directory.Packages.props": props(version("serilog", "3.1.1")),
        "src/A/A.csproj": project(reference("Serilog")),
      }),
    ).toEqual(["Serilog 3.1.1"]);
  });

  it("manda el archivo más cercano hacia arriba, aunque no la traiga", async () => {
    expect(
      await versions({
        "Directory.Packages.props": props(version("Serilog", "1.0.0") + version("Dapper", "1.0.0")),
        "src/Directory.Packages.props": props(version("Serilog", "2.0.0")),
        "src/A/A.csproj": project(reference("Serilog"), reference("Dapper")),
      }),
    ).toEqual(["Dapper null", "Serilog 2.0.0"]);
  });

  it("el de una carpeta de al lado no vale", async () => {
    expect(
      await versions({
        "other/Directory.Packages.props": props(version("Serilog", "2.0.0")),
        "src/A/A.csproj": project(reference("Serilog")),
      }),
    ).toEqual(["Serilog null"]);
  });

  it.each([
    ["como atributo", reference("Serilog", 'VersionOverride="4.0.0" ')],
    [
      "como hijo",
      '<PackageReference Include="Serilog"><VersionOverride>4.0.0</VersionOverride></PackageReference>',
    ],
  ])("`VersionOverride` manda, %s", async (_, written) => {
    expect(
      await versions({
        "Directory.Packages.props": props(version("Serilog", "3.1.1")),
        "A.csproj": project(written),
      }),
    ).toEqual(["Serilog 4.0.0"]);
  });

  it.each([
    [
      "un `VersionOverride` calculado",
      props(version("Serilog", "3.1.1")),
      'VersionOverride="$(V)" ',
    ],
    ["una versión calculada", props(version("Serilog", "$(V)")), ""],
    [
      "dos versiones distintas, según una condición",
      props(version("Serilog", "1.0.0") + version("Serilog", "2.0.0")),
      "",
    ],
    ["la gestión apagada", props(version("Serilog", "3.1.1"), "false"), ""],
    ["un `Remove`", props(`${version("Serilog", "3.1.1")}<PackageVersion Remove="Serilog" />`), ""],
    ["un archivo roto", "<Project><ItemGroup>", ""],
  ])("con %s no se sabe", async (_, central, rest) => {
    expect(
      await versions({
        "Directory.Packages.props": central,
        "A.csproj": project(reference("Serilog", rest)),
      }),
    ).toEqual(["Serilog null"]);
  });

  it("un proyecto que apaga la gestión no la usa", async () => {
    const own = project(reference("Serilog")).replace(
      "<ItemGroup>",
      "<PropertyGroup><ManagePackageVersionsCentrally>false</ManagePackageVersionsCentrally></PropertyGroup><ItemGroup>",
    );
    expect(
      await versions({
        "Directory.Packages.props": props(version("Serilog", "3.1.1")),
        "A.csproj": own,
      }),
    ).toEqual(["Serilog null"]);
  });

  it("la versión escrita en la referencia se queda", async () => {
    expect(
      await versions({
        "Directory.Packages.props": props(version("Serilog", "3.1.1")),
        "A.csproj": project(reference("Serilog", 'Version="2.0.0" ')),
      }),
    ).toEqual(["Serilog 2.0.0"]);
  });

  it("sin referencia no sale nada de ese archivo", async () => {
    const model = await factsOf({ "Directory.Packages.props": props(version("Serilog", "3.1.1")) });
    expect(values(model.facts.stack).map(({ name }) => name)).toEqual(["TypeScript"]);
  });
});

describe("R17: pruebas declaradas en `tool.pdm`", () => {
  const tests = async (pdm: string) =>
    values((await factsOf({ "pyproject.toml": `[project]\nname = "x"\n${pdm}` })).facts.tests);

  it("un grupo de desarrollo declara la dependencia", async () => {
    expect(await tests('[tool.pdm.dev-dependencies]\ntest = ["pytest>=8"]\n')).toEqual([
      { framework: "pytest", script: null },
    ]);
  });

  it.each([
    ["una orden", 'test = "pytest -q"', "pytest", "test"],
    ["una tabla con `cmd`", 'test = {cmd = "pytest"}', "pytest", "test"],
    ["`cmd` como lista", 'check = {cmd = ["pytest", "-k", "a;b"]}', "pytest", "check"],
    ["`shell`", 'ci = {shell = "cd a && pytest"}', "pytest", "ci"],
    ["con `python -m`", 'test = "python -m pytest tests"', "pytest", "test"],
    ["con `coverage run`", 'cov = "coverage run --branch -m pytest"', "pytest", "cov"],
    ["`composite`", 'all = {composite = ["ruff check", "pytest -x"]}', "pytest", "all"],
    ["nose2", 'test = "nose2"', "nose2", "test"],
  ])("un script con %s", async (_, script, framework, name) => {
    expect(await tests(`[tool.pdm.scripts]\n${script}\n`)).toEqual([{ framework, script: name }]);
  });

  it("el script se une a la dependencia, y `test` gana", async () => {
    const pdm =
      '[tool.pdm.dev-dependencies]\ndev = ["pytest"]\n[tool.pdm.scripts]\nfast = "pytest -x"\ntest = "pytest"\n';
    expect(await tests(pdm)).toEqual([{ framework: "pytest", script: "test" }]);
  });

  it.each([
    ["no la lanza", 'lint = "ruff check ."'],
    ["la nombra entre comillas", "note = {shell = \"echo 'a; pytest'\"}"],
    ["`cmd` no parte la orden", 'x = "flake8 && pytest"'],
    ["solo pide la versión", 'v = "pytest --version"'],
    ["son opciones compartidas", '_ = {env_file = "pytest"}'],
    ["es una llamada de Python", 'x = {call = "app.pytest:main"}'],
  ])("un script que %s no declara pruebas", async (_, script) => {
    expect(await tests(`[tool.pdm.scripts]\n${script}\n`)).toEqual([]);
  });

  it("en el README se lanza con `pdm run`, no con el gestor de Node de encima", async () => {
    const model = await factsOf({
      "package.json": '{"name":"x","packageManager":"npm@10.0.0"}',
      "api/pyproject.toml": '[project]\nname = "a"\n[tool.pdm.scripts]\ntest = "pytest"\n',
    });
    const readme = readmeOf(model);
    expect(readme).toContain("| pytest | `pdm run test` |");
    expect(readme).not.toContain("npm run test");
  });
});

describe("R17: órdenes entre comillas y `nyc -c`", () => {
  const found = (script: string) => [...launchers([["test", script]]).keys()];

  it.each([
    ['echo "x; jest --ci"'],
    ["echo 'a && jest'"],
    ['echo "a \\" | jest"'],
    ['git commit -m "fix; mocha"'],
    ["echo hola # luego; jest"],
  ])("%s no lanza ninguna herramienta de pruebas", (script) => {
    expect(found(script)).not.toContain("jest");
    expect(found(script)).not.toContain("mocha");
  });

  it.each([
    ['echo "a; b" && jest', "jest"],
    ['echo "it\'s"; jest', "jest"],
    ["echo it's && jest", "jest"],
    ['sh -c "cd a && jest --ci"', "jest"],
    ["bash -c 'vitest run'", "vitest run"],
    ["tsc\njest", "jest"],
    ['jest -t "a|b"', "jest"],
  ])("%s lanza lo suyo", (script, command) => {
    expect(found(script)).toContain(command);
  });

  it.each([
    ["nyc -c mocha", "mocha"],
    ["nyc -c false mocha", "mocha"],
    ["nyc --cache true mocha", "mocha"],
    ["c8 -c .c8rc.json mocha", "mocha"],
    ["nyc -r lcov mocha", "mocha"],
  ])("%s lanza Mocha", (script, command) => {
    expect(found(script)).toContain(command);
  });
});
