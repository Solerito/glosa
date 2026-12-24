// Las listas de los hechos: R4, R13 a R17 y R19 a R21 de la 2.1.
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze-helpers";
import { CODE, cited, factsOf, listed, lookedIn, values } from "./facts-helpers";

const json = (value: unknown) => JSON.stringify(value, null, 2);
const names = (items: { name: string }[]) => items.map((item) => item.name);

describe("R13: con qué está hecho", () => {
  it("lenguajes de los archivos analizados", async () => {
    const { facts } = await factsOf({ "lib/b.js": "exports.b = 1;\n" });
    expect(listed(facts.stack)).toEqual([
      [{ name: "JavaScript", version: null, kind: "language" }, "lib/b.js"],
      [{ name: "TypeScript", version: null, kind: "language" }, "src/a.ts"],
    ]);
  });

  it("las dependencias conocidas, con su versión tal como está escrita", async () => {
    const files = {
      "package.json": json({
        dependencies: { react: "^19.0.0", "left-pad": "1.0.0" },
        devDependencies: { typescript: "~5.9", vite: "workspace:*" },
      }),
    };
    const project = await analyze({ ...CODE, ...files });
    const { stack } = project.model.facts;
    expect(listed(stack)).toEqual([
      [{ name: "React", version: "^19.0.0", kind: "framework" }, "package.json:3"],
      [{ name: "TypeScript", version: "~5.9", kind: "language" }, "package.json:7"],
      [{ name: "Vite", version: "workspace:*", kind: "tool" }, "package.json:8"],
    ]);
    if (stack.status !== "found") throw new Error("sin stack");
    const react = stack.items[0]?.sources[0];
    expect(cited(project, react as never)).toBe('"react": "^19.0.0"');
  });

  it("de pyproject.toml y requirements.txt, con Python", async () => {
    const toml = `[project]
dependencies = [
  "FastAPI[all]>=0.110 ; python_version > '3.9'",
  "desconocida==1",
]
[dependency-groups]
dev = ["ruff==0.6.0"]
`;
    const project = await analyze({
      ...CODE,
      "pyproject.toml": toml,
      "api/requirements.txt": "# web\nDjango == 5.1  # fijo\n-r otro.txt\nflask\n",
    });
    const { stack } = project.model.facts;
    expect(listed(stack).slice(1)).toEqual([
      [
        { name: "Python", version: null, kind: "language" },
        "pyproject.toml",
        "api/requirements.txt",
      ],
      [{ name: "FastAPI", version: ">=0.110", kind: "framework" }, "pyproject.toml:3"],
      [{ name: "Ruff", version: "==0.6.0", kind: "tool" }, "pyproject.toml:7"],
      [{ name: "Django", version: "== 5.1", kind: "framework" }, "api/requirements.txt:2"],
      [{ name: "Flask", version: null, kind: "framework" }, "api/requirements.txt:4"],
    ]);
    if (stack.status !== "found") throw new Error("sin stack");
    const fastapi = stack.items[2]?.sources[0];
    expect(cited(project, fastapi as never)).toContain("FastAPI");
  });

  it("de Poetry", async () => {
    const toml = `[tool.poetry.dependencies]
python = "^3.12"
django = "^5.0"
fastapi = { version = "^0.110", extras = ["all"] }

[tool.poetry.group.test.dependencies]
pytest = "^8"
`;
    const { facts } = await factsOf({ "pyproject.toml": toml });
    expect(listed(facts.stack)).toEqual(
      expect.arrayContaining([
        [{ name: "Django", version: "^5.0", kind: "framework" }, "pyproject.toml:3"],
        [{ name: "FastAPI", version: "^0.110", kind: "framework" }, "pyproject.toml:4"],
        [{ name: "pytest", version: "^8", kind: "tool" }, "pyproject.toml:7"],
      ]),
    );
    expect(listed(facts.requirements)).toEqual([
      [{ name: "python", range: "^3.12" }, "pyproject.toml:2"],
    ]);
  });

  it("de .csproj, con C#", async () => {
    const csproj = `<Project Sdk="Microsoft.NET.Sdk.Web">
  <ItemGroup>
    <PackageReference Include="Microsoft.EntityFrameworkCore" Version="8.0.1" />
    <PackageReference Include="Serilog">
      <Version>4.0.0</Version>
    </PackageReference>
    <PackageReference Include="Dapper" Version="$(DapperVersion)" />
  </ItemGroup>
</Project>
`;
    const { facts } = await factsOf({ "Api.csproj": csproj });
    expect(listed(facts.stack).slice(1)).toEqual([
      [{ name: "C#", version: null, kind: "language" }, "Api.csproj"],
      [{ name: "Entity Framework Core", version: "8.0.1", kind: "framework" }, "Api.csproj:3"],
      [{ name: "Serilog", version: "4.0.0", kind: "tool" }, "Api.csproj:4"],
      [{ name: "Dapper", version: null, kind: "tool" }, "Api.csproj:7"],
    ]);
  });

  it("los paquetes habituales de Entity Framework Core, ASP.NET Core y Blazor", async () => {
    const reference = (name: string) => `<PackageReference Include="${name}" Version="10.0.8"/>`;
    const csproj = `<Project><ItemGroup>
${reference("Microsoft.EntityFrameworkCore.SqlServer")}
${reference("Npgsql.EntityFrameworkCore.PostgreSQL")}
${reference("Microsoft.AspNetCore.Authentication.JwtBearer")}
${reference("Microsoft.AspNetCore.Components.WebAssembly")}
</ItemGroup></Project>`;
    const { facts } = await factsOf({ "Api.csproj": csproj });
    expect(names(values(facts.stack))).toEqual([
      "TypeScript",
      "C#",
      "Entity Framework Core",
      "ASP.NET Core",
      "Blazor",
    ]);
  });

  it("R4: versiones distintas en la misma carpeta son un conflicto; en otra, no", async () => {
    const { facts } = await factsOf({
      "api/requirements.txt": "fastapi==0.110\n",
      "api/requirements-dev.txt": "fastapi==0.111\n",
      "otro/requirements.txt": "flask==1\n",
      "otro2/requirements.txt": "flask==2\n",
    });
    const stack = listed(facts.stack) as [{ name: string }, ...string[]][];
    const of = (name: string) => stack.filter(([value]) => value.name === name);
    expect(of("FastAPI").map((item) => item.at(-1))).toEqual(["conflict", "conflict"]);
    expect(of("Flask").map((item) => item.at(-1))).toEqual([
      "otro/requirements.txt:1",
      "otro2/requirements.txt:1",
    ]);
  });
});

describe("R13: dependencias sin versión", () => {
  it("la de otra carpeta se queda; la de la misma la cubre la que tiene versión", async () => {
    const { facts } = await factsOf({
      "api/requirements.txt": "flask\n",
      "web/requirements.txt": "flask==2\n",
      "web/requirements-dev.txt": "flask\n",
    });
    expect(listed(facts.stack).slice(2)).toEqual([
      [{ name: "Flask", version: null, kind: "framework" }, "api/requirements.txt:1"],
      [{ name: "Flask", version: "==2", kind: "framework" }, "web/requirements.txt:1"],
    ]);
  });
});

describe("R14: qué necesita", () => {
  it("engines, requires-python y TargetFrameworks", async () => {
    const { facts } = await factsOf({
      "package.json": json({ engines: { node: ">=24", pnpm: 9 } }),
      "pyproject.toml": '[project]\nrequires-python = ">=3.12"\n',
      "A.csproj":
        "<Project><PropertyGroup>\n<TargetFrameworks>net8.0;net9.0</TargetFrameworks></PropertyGroup></Project>",
    });
    expect(listed(facts.requirements)).toEqual([
      [{ name: "dotnet", range: "net8.0" }, "A.csproj:2"],
      [{ name: "dotnet", range: "net9.0" }, "A.csproj:2"],
      [{ name: "node", range: ">=24" }, "package.json:3"],
      [{ name: "python", range: ">=3.12" }, "pyproject.toml:2"],
    ]);
  });
});

describe("R15 y R16: gestor e instalación", () => {
  it("del campo packageManager y del archivo de bloqueo, en uno", async () => {
    const { facts } = await factsOf({
      "package.json": json({ packageManager: "pnpm@9.15.0+sha512.abc" }),
      "pnpm-lock.yaml": "lockfileVersion: 9\n",
    });
    const sources = ["package.json:2", "pnpm-lock.yaml"];
    expect(listed(facts.packageManager)).toEqual([
      [{ name: "pnpm", version: "9.15.0" }, ...sources],
    ]);
    expect(listed(facts.install)).toEqual([["pnpm install", ...sources]]);
  });

  it.each([
    ["package-lock.json", "npm", "npm install"],
    ["npm-shrinkwrap.json", "npm", "npm install"],
    ["pnpm-lock.yaml", "pnpm", "pnpm install"],
    ["yarn.lock", "yarn", "yarn install"],
    ["bun.lock", "bun", "bun install"],
    ["bun.lockb", "bun", "bun install"],
    ["uv.lock", "uv", "uv sync"],
    ["poetry.lock", "poetry", "poetry install"],
    ["pdm.lock", "pdm", "pdm install"],
  ])("%s", async (lock, name, command) => {
    const { facts } = await factsOf({ [`x/${lock}`]: "" });
    expect(listed(facts.packageManager)).toEqual([[{ name, version: null }, `x/${lock}`]]);
    expect(listed(facts.install)).toEqual([[command, `x/${lock}`]]);
  });

  it("dos de Node en la misma carpeta son un conflicto", async () => {
    const { facts } = await factsOf({ "package-lock.json": "{}", "pnpm-lock.yaml": "" });
    expect(listed(facts.packageManager).map((item) => (item as string[]).at(-1))).toEqual([
      "conflict",
      "conflict",
    ]);
    expect(listed(facts.install)).toEqual([
      ["npm install", "package-lock.json", "conflict"],
      ["pnpm install", "pnpm-lock.yaml", "conflict"],
    ]);
  });

  it.each([
    ["uno de Node y uno de Python", { "pnpm-lock.yaml": "", "uv.lock": "" }],
    ["dos en carpetas distintas", { "a/pnpm-lock.yaml": "", "b/yarn.lock": "" }],
  ])("%s no son un conflicto", async (_, files) => {
    const { facts } = await factsOf(files);
    expect(listed(facts.packageManager)).toHaveLength(2);
    expect(JSON.stringify(listed(facts.install))).not.toContain("conflict");
  });

  it("pip y dotnet si existen sus archivos, sin conflicto", async () => {
    const { facts } = await factsOf({
      "requirements.txt": "flask\n",
      "uv.lock": "",
      "requirements-dev.txt": "",
      "worker/A.csproj": "<Project/>",
    });
    expect(listed(facts.install)).toEqual([
      ["pip install -r requirements.txt", "requirements.txt"],
      ["uv sync", "uv.lock"],
      ["dotnet restore", "worker/A.csproj"],
    ]);
  });

  it("un package.json sin gestor conocido no da comando", async () => {
    const { facts } = await factsOf({ "package.json": json({ packageManager: "otro@1" }) });
    expect(facts.packageManager.status).toBe("missing");
    expect(lookedIn(facts.install)).toEqual(["package.json"]);
  });
});

describe("R17: comandos", () => {
  it("los de cada package.json, con su texto", async () => {
    const { facts } = await factsOf({
      "package.json": json({ scripts: { dev: "vite", bad: 3 } }),
      "api/package.json": '{"scripts":{"__proto__":"a","constructor":"b","dev":"node ."}}',
    });
    expect(listed(facts.scripts)).toEqual([
      [{ name: "dev", command: "vite" }, "package.json:3"],
      [{ name: "__proto__", command: "a" }, "api/package.json:1"],
      [{ name: "constructor", command: "b" }, "api/package.json:1"],
      [{ name: "dev", command: "node ." }, "api/package.json:1"],
    ]);
  });
});

describe("R19: Docker", () => {
  it("cada servicio de Compose y cada Dockerfile", async () => {
    const compose = `services:
  db:
    image: postgres
  "web":
    build: .
volumes:
  data:
`;
    const project = await analyze({
      ...CODE,
      "docker-compose.yml": compose,
      "compose.override.yaml": "services: {db: {}, cache: {}}\n",
      Dockerfile: "FROM node\nENV A=b\n",
      "api/Dockerfile.dev": "FROM node\n",
      "Dockerfile.dockerignore": "node_modules\n",
    });
    expect(listed(project.model.facts.docker)).toEqual([
      [{ kind: "dockerfile", name: "Dockerfile" }, "Dockerfile"],
      [{ kind: "service", name: "db" }, "compose.override.yaml:1", "docker-compose.yml:2"],
      [{ kind: "service", name: "cache" }, "compose.override.yaml:1"],
      [{ kind: "service", name: "web" }, "docker-compose.yml:4"],
      [{ kind: "dockerfile", name: "api/Dockerfile.dev" }, "api/Dockerfile.dev"],
    ]);
  });
});

describe("R20: pruebas", () => {
  it("el framework y el script que lo lanza, o null", async () => {
    const { facts } = await factsOf({
      "package.json": json({
        scripts: {
          lint: "eslint --rulesdir jest",
          "test:e2e": "cross-env CI=1 playwright test",
          test: "tsc && vitest run",
          setup: "playwright install",
        },
        devDependencies: { vitest: "^3", "@playwright/test": "^1", jest: "^30" },
      }),
      "api/requirements.txt": "pytest==8\n",
      "w/A.csproj": '<Project><ItemGroup><PackageReference Include="xunit"/></ItemGroup></Project>',
    });
    expect(values(facts.tests)).toEqual([
      { framework: "Vitest", script: "test" },
      { framework: "Playwright", script: "test:e2e" },
      { framework: "Jest", script: null },
      { framework: "pytest", script: null },
      { framework: "xUnit", script: null },
    ]);
  });
});

describe("R21: estructura", () => {
  it("carpetas de primer nivel y las que tienen manifiesto, con su cuenta", async () => {
    const { facts } = await factsOf({
      ".gitignore": "secret/\n",
      "src/b.ts": "export const b = 1;\n",
      "src/img.png": "x",
      "src/a.g.cs": "class A {}",
      "apps/web/package.json": "{}",
      "apps/web/index.ts": "export {};\n",
      "secret/c.ts": "export {};\n",
      "test/d.ts": "export {};\n",
      "package.json": "{}",
      "node_modules/x/index.js": "",
    });
    expect(listed(facts.structure)).toEqual([
      [{ path: "apps", fileCount: 2 }, "apps/web/index.ts"],
      [{ path: "apps/web", fileCount: 2 }, "apps/web/package.json"],
      [{ path: "src", fileCount: 3 }, "src/a.ts"],
    ]);
    expect(names(values(facts.scripts))).toEqual([]);
  });

  it("un archivo secreto se cuenta, pero no es el que se cita si hay otro", async () => {
    const { facts } = await factsOf({ "conf/.env": "A=1\n", "conf/z.txt": "x", "k/a.pem": "x" });
    expect(listed(facts.structure)).toEqual([
      [{ path: "conf", fileCount: 2 }, "conf/z.txt"],
      [{ path: "k", fileCount: 1 }, "k/a.pem"],
      [{ path: "src", fileCount: 1 }, "src/a.ts"],
    ]);
  });
});
