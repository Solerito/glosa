// Las listas cerradas: qué dependencias se conocen y qué gestores hay. Añadir un caso no toca la
// lógica.
import type { Span } from "../../model/project";
import type { Claims } from "./reader";

export interface KnownDependency {
  name: string;
  kind: "language" | "framework" | "tool";
  isTest?: true;
  /** De una de pruebas de npm, la orden que la lanza en un script, como `playwright test`. */
  command?: string;
  /** Solo cuenta como de pruebas si un script la lanza. */
  needsScript?: true;
  /** Un paquete que acompaña al principal: su versión no es la de `name`. */
  isSatellite?: true;
}

type Row = [dependency: string, name: string];
const rows = (
  kind: KnownDependency["kind"],
  list: Row[],
  extra?: Partial<KnownDependency>,
): [string, KnownDependency][] =>
  list.map(([dependency, name]) => [dependency, { name, kind, ...extra }]);

const testRow = (
  dependency: string,
  name: string,
  extra?: Partial<KnownDependency>,
): [string, KnownDependency] => [dependency, { name, kind: "tool", isTest: true, ...extra }];

export const NPM: ReadonlyMap<string, KnownDependency> = new Map([
  ...rows("language", [["typescript", "TypeScript"]]),
  ...rows("framework", [
    ["react", "React"],
    ["react-native", "React Native"],
    ["next", "Next.js"],
    ["vue", "Vue"],
    ["nuxt", "Nuxt"],
    ["@angular/core", "Angular"],
    ["svelte", "Svelte"],
    ["@sveltejs/kit", "SvelteKit"],
    ["astro", "Astro"],
    ["solid-js", "Solid"],
    ["express", "Express"],
    ["fastify", "Fastify"],
    ["koa", "Koa"],
    ["hono", "Hono"],
    ["@nestjs/core", "NestJS"],
    ["electron", "Electron"],
    ["expo", "Expo"],
  ]),
  ...rows("tool", [
    ["vite", "Vite"],
    ["webpack", "webpack"],
    ["rollup", "Rollup"],
    ["esbuild", "esbuild"],
    ["turbo", "Turborepo"],
    ["tailwindcss", "Tailwind CSS"],
    ["eslint", "ESLint"],
    ["prettier", "Prettier"],
    ["@biomejs/biome", "Biome"],
    ["prisma", "Prisma"],
    ["drizzle-orm", "Drizzle"],
    ["mongoose", "Mongoose"],
    ["sequelize", "Sequelize"],
    ["typeorm", "TypeORM"],
  ]),
  testRow("vitest", "Vitest", { command: "vitest" }),
  testRow("jest", "Jest", { command: "jest" }),
  testRow("mocha", "Mocha", { command: "mocha" }),
  testRow("ava", "AVA", { command: "ava" }),
  testRow("jasmine", "Jasmine", { command: "jasmine" }),
  testRow("@playwright/test", "Playwright", { command: "playwright test" }),
  // La librería sola sirve para automatizar un navegador, no solo para probar.
  testRow("playwright", "Playwright", { command: "playwright test", needsScript: true }),
  testRow("cypress", "Cypress", { command: "cypress" }),
]);

/** Por nombre normalizado de PyPI: en minúsculas y con `-`. */
export const PYPI: ReadonlyMap<string, KnownDependency> = new Map([
  ...rows("framework", [
    ["django", "Django"],
    ["djangorestframework", "Django REST framework"],
    ["flask", "Flask"],
    ["fastapi", "FastAPI"],
    ["starlette", "Starlette"],
    ["litestar", "Litestar"],
    ["tornado", "Tornado"],
    ["aiohttp", "aiohttp"],
    ["pyramid", "Pyramid"],
    ["streamlit", "Streamlit"],
    ["scrapy", "Scrapy"],
  ]),
  ...rows("tool", [
    ["sqlalchemy", "SQLAlchemy"],
    ["alembic", "Alembic"],
    ["pydantic", "Pydantic"],
    ["celery", "Celery"],
    ["uvicorn", "Uvicorn"],
    ["gunicorn", "Gunicorn"],
    ["ruff", "Ruff"],
    ["black", "Black"],
    ["mypy", "mypy"],
  ]),
  testRow("pytest", "pytest"),
  testRow("nose2", "nose2"),
]);

/** Por nombre de NuGet en minúsculas: no distingue mayúsculas. */
export const NUGET: ReadonlyMap<string, KnownDependency> = new Map([
  ...rows("framework", [
    ["microsoft.aspnetcore.app", "ASP.NET Core"],
    ["microsoft.aspnetcore.components.webassembly", "Blazor"],
    ["microsoft.entityframeworkcore", "Entity Framework Core"],
    ["microsoft.maui.controls", ".NET MAUI"],
  ]),
  ...rows(
    "framework",
    [
      ["microsoft.aspnetcore.openapi", "ASP.NET Core"],
      ["microsoft.aspnetcore.authentication.jwtbearer", "ASP.NET Core"],
      ["microsoft.aspnetcore.identity.entityframeworkcore", "ASP.NET Core"],
      ["microsoft.entityframeworkcore.sqlserver", "Entity Framework Core"],
      ["microsoft.entityframeworkcore.sqlite", "Entity Framework Core"],
      ["npgsql.entityframeworkcore.postgresql", "Entity Framework Core"],
      ["pomelo.entityframeworkcore.mysql", "Entity Framework Core"],
    ],
    { isSatellite: true },
  ),
  ...rows("tool", [
    ["dapper", "Dapper"],
    ["serilog", "Serilog"],
    ["mediatr", "MediatR"],
    ["automapper", "AutoMapper"],
    ["swashbuckle.aspnetcore", "Swashbuckle"],
  ]),
  testRow("xunit", "xUnit"),
  testRow("xunit.v3", "xUnit"),
  testRow("nunit", "NUnit"),
  testRow("mstest", "MSTest"),
  testRow("mstest.testframework", "MSTest"),
]);

export type Ecosystem = "node" | "python";

export const MANAGERS: ReadonlyMap<string, { ecosystem: Ecosystem; install: string }> = new Map([
  ["npm", { ecosystem: "node", install: "npm install" }],
  ["pnpm", { ecosystem: "node", install: "pnpm install" }],
  ["yarn", { ecosystem: "node", install: "yarn install" }],
  ["bun", { ecosystem: "node", install: "bun install" }],
  ["uv", { ecosystem: "python", install: "uv sync" }],
  ["poetry", { ecosystem: "python", install: "poetry install" }],
  ["pdm", { ecosystem: "python", install: "pdm install" }],
]);

/** El nombre de un lenguaje por el identificador de su adaptador. */
export const LANGUAGE_NAMES: ReadonlyMap<string, string> = new Map([
  ["typescript", "TypeScript"],
  ["javascript", "JavaScript"],
  ["python", "Python"],
  ["csharp", "C#"],
]);

/** Lo que dice un archivo de que se usa un gestor: el gestor y su comando. */
export function managerClaims(name: string, version: string | null, span: Span | null): Claims {
  const manager = MANAGERS.get(name);
  if (!manager) return {};
  return {
    packageManager: [{ value: { name, version }, span }],
    install: [{ value: manager.install, span }],
  };
}

export const languageClaim = (name: string) => ({
  value: { name, version: null, kind: "language" as const },
  span: null,
});

/** Lo que dice una dependencia de la lista. Fuera de ella, nada. */
export function addDependency(
  claims: Claims,
  known: KnownDependency | undefined,
  version: string | null,
  span: Span | null,
  script: string | null = null,
): void {
  if (!known) return;
  const { name, kind, isSatellite, isTest, needsScript } = known;
  claims.stack ??= [];
  claims.stack.push({ value: { name, version: isSatellite ? null : version, kind }, span });
  if (!isTest || (needsScript && script === null)) return;
  claims.tests ??= [];
  claims.tests.push({ value: { framework: known.name, script }, span });
}
