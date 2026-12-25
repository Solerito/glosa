/** Lenguajes en la web (3.5): qué gramáticas se piden, qué pasa si fallan y las pantallas. */
import AxeBuilder from "@axe-core/playwright";
import type { BrowserContext, Page } from "@playwright/test";
import {
  analyzeToReference,
  goToSection,
  heading,
  openFolder,
  openHome,
  openSample,
  showSummary,
} from "./app.ts";
import { chooseType, drawing } from "./diagrams-screen.ts";
import { expect, settled, test } from "./fixtures.ts";
import { expectColors, fixtureFiles, openBySearch } from "./languages.ts";
import { download } from "./zip.ts";

const SAVED = "Guardado en este navegador.";
const main = (page: Page) => page.getByRole("main");

/** Los archivos de `/grammars` que se piden, también desde el worker. */
function grammarRequests(context: BrowserContext) {
  const seen = new Set<string>();
  context.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/grammars/")) seen.add(pathname.slice("/grammars/".length));
  });
  return () => [...seen].sort();
}

const filesOf = (...grammars: string[]) =>
  ["runtime.wasm", ...grammars.flatMap((name) => [`${name}.scm`, `${name}.wasm`])].sort();

const PROJECTS: { only: string; files: Record<string, string> | null; grammars: string[] }[] = [
  {
    only: "Python",
    files: { "a.py": "def a():\n    return 1\n" },
    grammars: filesOf("python"),
  },
  {
    only: "C#",
    files: { "A.cs": "class A { void F() { } }\n" },
    grammars: filesOf("csharp"),
  },
  {
    only: "TypeScript",
    files: { "a.ts": "export const a = 1;\n" },
    grammars: filesOf("typescript"),
  },
  { only: "the sample", files: null, grammars: filesOf("csharp", "python", "typescript") },
];

for (const { only, files, grammars } of PROJECTS) {
  test(`R4: with ${only}, only its grammars are asked for`, async ({ page, context }) => {
    const asked = grammarRequests(context);
    await openHome(page);
    if (files) await openFolder(page, files);
    else await openSample(page);
    await settled(page);
    // En la revisión previa, ninguna.
    expect(asked()).toEqual([]);

    await analyzeToReference(page);
    await expect(page.getByText(SAVED)).toBeVisible();
    await expect.poll(asked).toEqual(grammars);
    await settled(page);
    expect(asked()).toEqual(grammars);
  });
}

test("R4: the C# grammar travels compressed", async ({ page, context }, info) => {
  test.skip(info.project.name !== "chromium", "Solo Chromium da los tamaños transferidos");
  const answer = new Promise<{ encoding: string | undefined; bytes: number }>((resolve) => {
    context.on("requestfinished", async (request) => {
      if (!request.url().endsWith("/grammars/csharp.wasm")) return;
      const response = await request.response();
      resolve({
        encoding: response?.headers()["content-encoding"],
        bytes: (await request.sizes()).responseBodySize,
      });
    });
  });
  await openHome(page);
  await openFolder(page, { "A.cs": "class A { }\n" });
  await analyzeToReference(page);
  const { encoding, bytes } = await answer;
  console.log(`csharp.wasm transferida: ${(bytes / 1000).toFixed(0)} kB, ${encoding}`);
  expect(encoding).toMatch(/^(gzip|br)$/);
  expect(bytes).toBeGreaterThan(100_000);
  expect(bytes).toBeLessThan(600_000);
});

const PYTHON_FAILED =
  "No se ha podido cargar el analizador de Python. Comprueba la conexión y analiza otra vez.";

test("R5: a grammar that does not load is named, and asked for again", async ({
  page,
  context,
  watch,
}) => {
  // La ruta también ve lo que pide el worker, así que cuenta cada intento.
  let asked = 0;
  let down = true;
  await context.route("**/grammars/python.wasm", (route) => {
    asked += 1;
    return down ? route.abort() : route.continue();
  });
  await openHome(page);
  await openFolder(page, {
    "web.ts": "export function greet() {}\n",
    "jobs.py": "def run():\n    return 1\n",
  });
  await analyzeToReference(page);
  await expect(main(page)).toContainText("falló: no se ha podido cargar el analizador de Python");
  // Lo demás se ha analizado.
  await expect(main(page)).toContainText("1 símbolo");
  await showSummary(page);
  await expect(main(page).getByText(PYTHON_FAILED)).toBeVisible();

  const before = asked;
  down = false;
  await goToSection(page, "Revisión");
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  await expect(heading(page, "Referencia")).toBeVisible({ timeout: 90_000 });
  await expect(main(page).getByRole("link", { name: "jobs.py" }).first()).toBeVisible();
  await expect(main(page)).not.toContainText("falló");
  expect(before).toBeGreaterThan(0);
  expect(asked).toBeGreaterThan(before);
  expect(await watch.violations()).toEqual([]);
});

test("R5: with its only grammar down, nothing reads as a result", async ({ page, context }) => {
  await context.route("**/grammars/python.wasm", (route) => route.abort());
  await openHome(page);
  await openFolder(page, {
    "jobs.py": "def run():\n    return 1\n",
    "more.py": "def other():\n    return 2\n",
  });
  await analyzeToReference(page);
  const nothing = `No se ha podido analizar ningún archivo de código, así que no se sabe qué hay dentro. ${PYTHON_FAILED}`;
  await expect(main(page).getByText(nothing)).toBeVisible();
  await expect(main(page)).not.toContainText("ningún endpoint");

  await showSummary(page);
  await expect(main(page).getByText(nothing)).toBeVisible();
  await expect(main(page)).not.toContainText("nada público que documentar");
  await expect(main(page).getByRole("heading", { name: "Lo que hay" })).toHaveCount(0);

  await goToSection(page, "Cobertura");
  await expect(main(page).getByText(nothing)).toBeVisible();
  await expect(main(page)).not.toContainText("nada público que documentar");
});

// La cadena de `is` de `csharp-relations-break-2-crash.test.ts`, alargada a 1 MB: con sus 128 KB, la
// pila de WebKit aguanta y el archivo se analiza. Así cae en los dos navegadores. Se monta aquí.
// De Python no se conoce ninguna entrada que tumbe la gramática.
const BREAKS_CSHARP = `class A { void F(object o) { var x = o${" is A".repeat(200_000)}; } }`;

test("R6: a file that brings down the C# grammar fails alone", async ({ page }) => {
  test.slow();
  await openHome(page);
  await openFolder(page, {
    "Bad.cs": BREAKS_CSHARP,
    "Good.cs": "public class Good\n{\n    public void Deliver() { }\n}\n",
    "tool.py": "def run():\n    return 1\n",
  });
  await analyzeToReference(page);
  await expect(main(page)).toContainText("falló: rompía el analizador");
  await expect(main(page).getByRole("link", { name: "tool.py" }).first()).toBeVisible();
  await openBySearch(page, "Deliver", "Good.Deliver");
});

async function check(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

interface Screens {
  project: string | null;
  route: string;
  /** Lo que se busca, el título de su ficha y un trozo de su firma. */
  symbol: [string, string, string];
  calls: string[];
  module: string;
  box: RegExp;
  readme: RegExp;
}

const SCREENS: Screens[] = [
  {
    project: "py-api",
    route: "GET /api/v1/users/:user_id",
    symbol: ["set_flag", "set_flag", "def set_flag(name: str)"],
    calls: [],
    module: "fast/main.py",
    box: /^Módulo users\. En la carpeta fast\/routers\. /,
    readme: /FastAPI/,
  },
  {
    project: "cs-api",
    route: "GET /api/users/:id",
    symbol: ["MapUsers", "UserEndpoints.MapUsers", "MapUsers(this RouteGroupBuilder group)"],
    calls: [],
    module: "Endpoints/OrderEndpoints.cs",
    box: /^Módulo Program\. /,
    readme: /net9\.0/,
  },
  {
    project: null,
    route: "POST /estimates",
    symbol: ["create_estimate", "create_estimate", "def create_estimate(request: EstimateRequest)"],
    calls: ["find_job", "EstimateCalculator.estimate"],
    module: "services/estimates/app/main.py",
    box: /^Módulo pricing\. /,
    readme: /FastAPI/,
  },
];

for (const screens of SCREENS) {
  const name = screens.project ?? "the sample";
  test(`R8: every screen works with ${name}`, async ({ page, watch }) => {
    test.slow();
    await openHome(page);
    if (screens.project) await openFolder(page, fixtureFiles(screens.project), screens.project);
    else await openSample(page);
    await analyzeToReference(page);
    await expect(page.getByText(SAVED)).toBeVisible();

    await expect(main(page).getByText(screens.route, { exact: true })).toBeVisible();
    await check(page);

    const [typed, title, signature] = screens.symbol;
    await openBySearch(page, typed, title);
    await expect(main(page).locator("p.font-bold").first()).toContainText(signature);
    for (const called of screens.calls) {
      await expect(main(page).getByRole("link", { name: called }).first()).toBeVisible();
    }
    await expectColors(page);
    await check(page);

    await goToSection(page, "Cobertura");
    await expect(heading(page, "Cobertura")).toBeVisible();
    await expect(
      main(page).getByRole("table").getByRole("link", { name: screens.module }),
    ).toBeVisible();
    await check(page);

    await goToSection(page, "README");
    await expect(heading(page, "README")).toBeVisible();
    await expect(
      page.locator("[data-markdown]").filter({ hasText: screens.readme }),
    ).not.toHaveCount(0);
    await check(page);

    await goToSection(page, "Diagramas");
    await expect(heading(page, "Diagramas")).toBeVisible();
    await expect(
      drawing(page, "dependencias").getByRole("link", { name: screens.box }).first(),
    ).toBeVisible({ timeout: 30_000 });
    await check(page);
    await chooseType(page, "Clases");
    await expect(drawing(page, "clases").getByRole("link").first()).toBeVisible({
      timeout: 30_000,
    });
    await check(page);

    await goToSection(page, "Exportar");
    await expect(heading(page, "Exportar")).toBeVisible();
    const zip = await download(page, () =>
      page.getByRole("button", { name: "Descargar el .zip" }).click(),
    );
    const written = [...zip.pages.values()].join("\n");
    expect(written).toContain(signature);
    expect(zip.pages.get("endpoints.md")).toContain(screens.route.split(" ")[1]);
    await check(page);
    expect(await watch.violations()).toEqual([]);
  });
}
