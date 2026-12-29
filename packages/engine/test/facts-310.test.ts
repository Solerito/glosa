// Compose (`extends`, `include`, `$VAR` y `!reset`), versiones centralizadas de NuGet, pruebas de
// PDM y las órdenes que lanzan los scripts.
import * as fc from "fast-check";
import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { buildReadme, type ProjectModel, renderReadme } from "../src";
import { launchers } from "../src/analysis/facts/launchers";
import { ALIASES } from "../src/security/aliases";
import { holdsKey, KEY_NAME } from "../src/security/names";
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
    ["dos pegadas no se leen", "$A$B", []],
    ["entre comillas", '"$A:$B"', ["A", "B"]],
    ["pegada a un dólar escrito tampoco", "$$$TAG", []],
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

describe("R16: ante la duda, un `$` sin llaves no se lee", () => {
  const read = async (lines: string) =>
    values((await factsOf({ "compose.yaml": `services:\n  web:\n${lines}\n` })).facts.environment)
      .map(({ name }) => name)
      .sort();
  const env = (line: string) => read(`    environment:\n      ${line}`);
  const command = (text: string) => read(`    command: ${text}`);

  it.each([
    ["el valor entero", "POSTGRES_PASSWORD: $DB_PASSWORD", ["DB_PASSWORD"]],
    ["entre comillas", 'POSTGRES_PASSWORD: "$DB_PASSWORD"', ["DB_PASSWORD"]],
    ["en una lista", "- POSTGRES_PASSWORD=$DB_PASSWORD", ["DB_PASSWORD"]],
    ["la contraseña de una dirección", "DATABASE_URL: postgres://u:$DB_PASS@db", ["DB_PASS"]],
    ["en un nombre de clave", "REDIS_PASSWORD: redis://u:$REDIS_PW@cache", ["REDIS_PW"]],
    ["todas las partes de una dirección", "DB: pg://$U:$P@$H/$N", ["H", "N", "P", "U"]],
    ["un servidor y un puerto", "CACHE: redis://$HOST:$PORT/0", ["HOST", "PORT"]],
    ["en una cadena de conexión", 'DB: "Server=db;Password=$SA_PASSWORD;"', ["SA_PASSWORD"]],
    ["una dirección con consulta", "DB: pg://u:$DB_PASS@db/app?sslmode=$SSL", ["DB_PASS", "SSL"]],
    ["una contraseña en la consulta", "DB: pg://db/app?user=$U&password=$P", ["P", "U"]],
    ["el valor entero de un respaldo", `A: \${B:-$C}`, ["B", "C"]],
  ])("se lee %s", async (_, line, expected) => {
    expect(await env(line)).toEqual(expected);
  });

  it.each([
    ["en minúsculas", "A: $name"],
    ["con alguna minúscula", "A: $Name"],
    ["pegada por delante", "A: ab$CDEF"],
    ["pegada a otra", "A: $AB$CDEF"],
    ["tras un signo raro", "A: ab!$CDEF"],
    ["junto a texto que no se entiende", "A: Zx9q-$CDEF"],
    ["parte de una clave", "POSTGRES_PASSWORD: ab-$CDEF"],
    ["parte de una clave en una lista", "- POSTGRES_PASSWORD=ab.$CDEF"],
    ["parte de una clave con espacios", "POSTGRES_PASSWORD: ab $CDEF"],
    ["parte de la contraseña de una dirección", "A: postgres://u:ab-$CDEF@db"],
    ["parte del usuario de una dirección", "A: postgres://ab.$CDEF:x@db"],
    ["parte de una clave de una cadena de conexión", 'A: "Server=db;Password=ab-$CDEF;"'],
    ["parte de una clave en un bloque", "API_KEY: |\n        ab-$CDEF"],
    ["parte de una clave de una opción con dos `=`", "A: --set=db.password=ab-$CDEF"],
    ["parte de una clave que repite un alias", "A: &a ab $CDEF\n      API_KEY: *a"],
  ])("no se lee %s", async (_, line) => {
    expect(await env(line)).toEqual([]);
  });

  it.each([
    ["como opción", '"app --password=ab-$CDEF"'],
    ["tras la opción", '"app --password ab-$CDEF"'],
    ["en la opción siguiente de una lista", '["redis", "--requirepass", "ab-$CDEF"]'],
  ])("no se lee parte de una clave escrita %s", async (_, text) => {
    expect(await command(text)).toEqual([]);
  });

  it("una opción con la variable entera sí", async () => {
    expect(await command('["app", "--password", "$APP_PASSWORD"]')).toEqual(["APP_PASSWORD"]);
    expect(await command('"app --token=$APP_TOKEN"')).toEqual(["APP_TOKEN"]);
  });

  it("de una clave inventada no sale ningún trozo", async () => {
    const piece = fc.constantFrom(..."aZq9XK0_-.!+^~%=", "$", "$", "$", "$$");
    const key = fc
      .array(piece, { minLength: 4, maxLength: 24 })
      .map((pieces) => `q${pieces.join("")}`);
    const places: ((value: string) => string)[] = [
      (value) => `    environment:\n      POSTGRES_PASSWORD: "${value}"`,
      (value) => `    environment:\n      API_KEY: ${value}`,
      (value) => `    environment:\n      - JWT_SECRET=${value}`,
      (value) => `    environment:\n      DATABASE_URL: postgres://admin:${value}@db/app`,
      (value) => `    environment:\n      DB: "Server=db;User Id=sa;Password=${value};"`,
      (value) => `    command: "app --password=${value}"`,
      (value) => `    command: ["redis-server", "--requirepass", "${value}"]`,
    ];
    await fc.assert(
      fc.asyncProperty(key, fc.constantFrom(...places), async (value, place) => {
        const found = await read(place(value));
        expect(found.filter((name) => name.length >= 4 && value.includes(name))).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });
});

describe("R17: `PackageVersion` con condición", () => {
  const ON =
    "<PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup>";
  const xml = (items: string) => `<Project>${ON}<ItemGroup>${items}</ItemGroup></Project>`;
  const version = (value: string, rest = "") =>
    `<PackageVersion Include="Serilog" Version="${value}" ${rest}/>`;
  const WHEN = "Condition=\"'$(TargetFramework)'=='net8.0'\"";
  const found = async (central: string) =>
    values(
      (
        await factsOf({
          "Directory.Packages.props": central,
          "A.csproj": xml('<PackageReference Include="Serilog"/>'),
        })
      ).facts.stack,
    ).find(({ name }) => name === "Serilog")?.version;

  it.each([
    ["en ella", xml(version("3.1.1", WHEN))],
    ["en su grupo", `<Project>${ON}<ItemGroup ${WHEN}>${version("3.1.1")}</ItemGroup></Project>`],
    [
      "en un `Otherwise`",
      `<Project>${ON}<Choose><Otherwise><ItemGroup>${version("3.1.1")}</ItemGroup></Otherwise></Choose></Project>`,
    ],
    ["y otra distinta sin ella", xml(version("2.0.0") + version("3.1.1", WHEN))],
  ])("con la condición %s no se sabe", async (_, central) => {
    expect(await found(central)).toBeNull();
  });

  it("si solo se dice con condiciones, no se sabe aunque coincidan", async () => {
    expect(await found(xml(version("3.1.1", WHEN) + version("3.1.1", WHEN)))).toBeNull();
  });

  it.each([
    ["la de sin condición coincide", xml(version("3.1.1") + version("3.1.1", WHEN))],
    ["no hay condición", xml(version("3.1.1"))],
  ])("si %s, sale", async (_, central) => {
    expect(await found(central)).toBe("3.1.1");
  });
});

describe("R16: los nombres de clave son los del tapado", () => {
  const read = async (lines: string) =>
    values((await factsOf({ "compose.yaml": `services:\n  web:\n${lines}\n` })).facts.environment)
      .map(({ name }) => name)
      .sort();
  const env = (name: string, value: string) => read(`    environment:\n      ${name}: ${value}`);

  it.each([
    "encryption_key",
    "ENCRYPTION-KEY",
    "encryptionKey",
    "ENCRYPTIONKEY",
    "signing_key",
    "Signing-Key",
    "signingkey",
    "private_key",
    "PrivateKey",
    "PRIVATE-KEY",
    "contraseña",
    "CONTRASEÑA",
    "ContraseñaAdmin",
    "db_pass",
    "DB-PASS",
    "dbPass",
    "secret_key_base",
    "SECRET-KEY-BASE",
    "secretKeyBase",
    "api key",
    "API KEY",
    "api-key",
    "apiKey",
    "API_KEY_PROD",
    "secretOrKey",
    "pass_word",
  ])("bajo `%s`, un `$` pegado no se lee, y entero sí", async (name) => {
    expect(await env(name, '"abc-$QWERTY"')).toEqual([]);
    expect(await env(name, "$QWERTY")).toEqual(["QWERTY"]);
  });

  it.each(["TITLE", "encryption_mode", "keyboard", "public_key_path", "tokenizer_config_dir"])(
    "`%s` sigue como estaba",
    async (name) => {
      const expected = name.startsWith("token") ? [] : ["QWERTY"];
      expect(await env(name, '"abc-$QWERTY"')).toEqual(expected);
    },
  );

  // Cada forma que el tapado cambia por un nombre de siempre, con un ejemplo: una nueva sin el suyo
  // hace fallar la prueba.
  const ALIASED: Record<string, string> = {
    pass_word: "pass_word",
    "(secret[_-]?key)[_-]?base": "secret_key_base",
    "(secret)[_-]?or([_-]?key)": "secretOrKey",
    "(encryption|signing|private)([_-]?key)": "signing_key",
    "(api)[ \\t](key)": "api key",
    contraseña: "contraseña",
    "(?<=_)pass(?=(?:[_-]?\\d{1,4})?(?![\\w$-]))(?![ \\t]{0,2}\\()": "db_pass",
    "(?<![\\w$-])pass(?![\\w$-])(?![ \\t]{0,2}\\()": "pass",
  };

  it("conoce todos los que el tapado conoce", () => {
    expect(ALIASES.map(({ pattern }) => pattern.source).sort()).toEqual(
      Object.keys(ALIASED).sort(),
    );
    for (const name of Object.values(ALIASED)) expect(holdsKey(name), name).toBe(true);
    const base = ["password", "passwd", "passphrase", "pwd", "secret_access_key", "secret_key"];
    const names = [...base, "secret", "token", "api_key"];
    // Las alternativas de `KEY_NAME`, partidas solo fuera de sus paréntesis.
    const alternatives = KEY_NAME.split(/\|(?![^(]*\))/);
    for (const one of alternatives) {
      const found = names.filter((name) => new RegExp(`^(?:${one})$`).test(name));
      expect(found, one).not.toEqual([]);
    }
    for (const name of names) expect(holdsKey(`x_${name}_y`), name).toBe(true);
  });
});

describe("R16: en una orden, un `$` pegado a otro texto no se lee", () => {
  const read = async (lines: string) =>
    values((await factsOf({ "compose.yaml": `services:\n  web:\n${lines}\n` })).facts.environment)
      .map(({ name }) => name)
      .sort();
  const command = (text: string) => read(`    command: ${text}`);

  it.each([
    "redis-cli -a ab-$QWERTY",
    "mysql -p ab-$QWERTY",
    "mysql -pab-$QWERTY",
    "sshpass -p ab.$QWERTY ssh host",
    "curl -u admin:ab-$QWERTY http://web",
    "curl -u admin:$QWERTY http://web",
    "docker login -u me -p ab-$QWERTY",
    'mysql -p "ab $QWERTY"',
    "redis-cli -a 'ab $QWERTY'",
    'app --password="ab $QWERTY"',
    'app --password "ab $QWERTY end"',
    'sh -c "redis-cli -a ab-$QWERTY"',
    "sh -c 'mysql -p \"ab $QWERTY\"'",
    'redis-cli -a ab"$QWERTY"',
    'redis-cli -a "$QWERTY"ab',
    "mysql -p'ab'$QWERTY",
    'app x$QWERTY"ab"',
    "redis-cli -a ab\\ $QWERTY",
  ])("`%s`", async (text) => {
    const quoted = `|\n        ${text}`;
    expect(await command(quoted)).toEqual([]);
    expect(await read(`    entrypoint: ${quoted}`)).toEqual([]);
    expect(await read(`    healthcheck:\n      test: |\n        ${text}`)).toEqual([]);
  });

  it.each([
    ['["mysql", "-p", "ab-$QWERTY"]'],
    ['["redis-cli", "-a", "ab $QWERTY"]'],
    ['["CMD-SHELL", "redis-cli -a ab-$QWERTY ping"]'],
  ])("en una lista: %s", async (text) => {
    expect(await command(text)).toEqual([]);
  });

  it("también con la orden repetida por un alias", async () => {
    const text = "x-cmd: &c redis-cli -a ab-$QWERTY\nservices:\n  web:\n    command: *c\n";
    const found = values((await factsOf({ "compose.yaml": text })).facts.environment);
    expect(found).toEqual([]);
  });

  it.each([
    ["una lista", 'x-c: &c ["redis-cli", "-a", "ab-$QWERTY"]\n', "command: *c"],
    ["una lista en `test`", 'x-c: &c ["CMD", "redis-cli", "-a", "ab-$QWERTY"]\n', "test: *c"],
    ["un elemento", "x-p: &p ab-$QWERTY\nx-c: &c [redis-cli, -a, *p]\n", "command: *c"],
  ])("con %s que repite un alias", async (_, anchors, use) => {
    const text = `${anchors}services:\n  web:\n    ${use}\n`;
    const found = values((await factsOf({ "compose.yaml": text })).facts.environment);
    expect(found).toEqual([]);
  });

  it("una lista que repiten miles de alias se marca una vez", async () => {
    const list = Array.from({ length: 5000 }, () => "a").join(", ");
    const uses = Array.from({ length: 5000 }, (_, i) => `  s${i}:\n    command: *c`).join("\n");
    const start = performance.now();
    await factsOf({ "compose.yaml": `x-c: &c [${list}]\nservices:\n${uses}\n` });
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it.each([
    ["redis-cli -a $REDIS_PW", ["REDIS_PW"]],
    ['mysql -p"$MYSQL_PW" db', ["MYSQL_PW"]],
    ['mysql -p "$MYSQL_PW"', ["MYSQL_PW"]],
    ["app --port=$PORT --host $HOST", ["HOST", "PORT"]],
    ["PGPASSWORD=$DB_PASS pg_isready -h $DB_HOST;", ["DB_HOST", "DB_PASS"]],
    ['sh -c "wait-for $DB_HOST && exec app"', ["DB_HOST"]],
    ["app --url=redis://u:$REDIS_PW@cache", ["REDIS_PW"]],
    ['app --password="$PW" --token="$TK";', ["PW", "TK"]],
    ["app '$A' \"$B\";", ["A", "B"]],
    [`app \${DIR:-$HOME} x-\${NAME}`, ["DIR", "HOME", "NAME"]],
  ])("`%s` se sigue leyendo", async (text, expected) => {
    expect(await command(`|\n        ${text}`)).toEqual(expected);
  });

  it("fuera de una orden no cambia", async () => {
    const lines = "    image: app:$TAG-alpine\n    volumes:\n      - $DATA/cache:/c";
    expect(await read(lines)).toEqual(["DATA", "TAG"]);
  });
});

describe("R17: sin pedir la gestión central, `Directory.Packages.props` no da versiones", () => {
  const manage = (value: string, rest = "") =>
    `<PropertyGroup ${rest}><ManagePackageVersionsCentrally>${value}</ManagePackageVersionsCentrally></PropertyGroup>`;
  const project = (inside = "") =>
    `<Project Sdk="Microsoft.NET.Sdk">${inside}<ItemGroup><PackageReference Include="Serilog"/></ItemGroup></Project>`;
  const central = (inside = "") =>
    `<Project>${inside}<ItemGroup><PackageVersion Include="Serilog" Version="3.1.1"/></ItemGroup></Project>`;
  const props = (inside: string) => `<Project>${inside}</Project>`;
  const WHEN = "Condition=\"'$(CI)'=='true'\"";
  const found = async (files: Record<string, string>) =>
    values((await factsOf(files)).facts.stack).find(({ name }) => name === "Serilog")?.version;

  it.each([
    ["en el propio archivo", { "Directory.Packages.props": central(manage("true")) }],
    [
      "en el `Directory.Build.props` de arriba",
      {
        "Directory.Packages.props": central(),
        "Directory.Build.props": props(manage("True")),
      },
    ],
    [
      "en el de la carpeta del proyecto",
      { "Directory.Packages.props": central(), "src/Directory.Build.props": props(manage("true")) },
    ],
  ])("pedida %s", async (_, files) => {
    expect(await found({ ...files, "src/A/A.csproj": project() })).toBe("3.1.1");
  });

  it("pedida en el `.csproj`", async () => {
    const files = { "Directory.Packages.props": central(), "A.csproj": project(manage("true")) };
    expect(await found(files)).toBe("3.1.1");
  });

  it.each([
    ["nadie la pide", {}],
    ["solo con una condición", { "Directory.Build.props": props(manage("true", WHEN)) }],
    [
      "con la condición en la propiedad",
      {
        "Directory.Build.props": props(
          `<PropertyGroup><ManagePackageVersionsCentrally ${WHEN}>true</ManagePackageVersionsCentrally></PropertyGroup>`,
        ),
      },
    ],
    [
      "la apaga otro más cercano",
      {
        "Directory.Build.props": props(manage("true")),
        "src/Directory.Build.props": props(""),
      },
    ],
    ["se calcula", { "Directory.Build.props": props(manage("$(Central)")) }],
  ])("si %s, no hay versión", async (_, files) => {
    const all = { ...files, "Directory.Packages.props": central(), "src/A/A.csproj": project() };
    expect(await found(all)).toBeNull();
  });

  it("lo que diga el `.csproj` manda sobre los demás", async () => {
    const files = {
      "Directory.Packages.props": central(manage("true")),
      "A.csproj": project(manage("false")),
    };
    expect(await found(files)).toBeNull();
  });

  it("y lo del archivo de versiones, sobre `Directory.Build.props`", async () => {
    const files = {
      "Directory.Build.props": props(manage("true")),
      "Directory.Packages.props": central(manage("false")),
      "A.csproj": project(),
    };
    expect(await found(files)).toBeNull();
  });

  it("un `Directory.Build.props` roto no añade avisos", async () => {
    const model = await factsOf({ "Directory.Build.props": "<Project><PropertyGroup>" });
    expect(diagnosticsOf(model, "manifest-invalid")).toEqual([]);
  });
});
