/** Ataques a R4, R5 y R6 de la 3.5 en el navegador. */
import type { BrowserContext, Page } from "@playwright/test";
import {
  analyzeToReference,
  goToSection,
  heading,
  openFolder,
  openHome,
  showSummary,
} from "./app.ts";
import { expect, settled, test } from "./fixtures.ts";

const main = (page: Page) => page.getByRole("main");

function grammarRequests(context: BrowserContext) {
  const seen: string[] = [];
  context.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/grammars/")) seen.push(pathname.slice("/grammars/".length));
  });
  return seen;
}

test("R4: a project with .tsx and .jsx asks for TSX and JavaScript only", async ({
  page,
  context,
}) => {
  const asked = grammarRequests(context);
  await openHome(page);
  await openFolder(page, {
    "A.tsx": "export const A = () => <p />;\n",
    "B.jsx": "export const B = () => <p />;\n",
  });
  await analyzeToReference(page);
  await settled(page);
  expect([...new Set(asked)].sort()).toEqual([
    "javascript.scm",
    "javascript.wasm",
    "runtime.wasm",
    "tsx.scm",
    "tsx.wasm",
  ]);
});

// El orden en que se nombran no lo fija la especificación.
const NAMED =
  /No se ha podido cargar el analizador de (Python y C#|C# y Python)\. Comprueba la conexión/;

test("R5: two grammars down are both named, also after reopening", async ({ page, context }) => {
  await context.route(/\/grammars\/(python|csharp)\.wasm/, (route) => route.abort());
  await openHome(page);
  await openFolder(page, {
    "jobs.py": "def run():\n    return 1\n",
    "A.cs": "class A { }\n",
    "ok.ts": "export const ok = 1;\n",
  });
  await analyzeToReference(page);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await showSummary(page);
  await expect(main(page).getByText(NAMED)).toBeVisible();

  await page.reload();
  await expect(heading(page, "Resumen")).toBeVisible();
  await expect(main(page).getByText(NAMED)).toBeVisible();
});

test("R5: a grammar that answers with garbage is asked for again", async ({ page, context }) => {
  const asked = grammarRequests(context);
  const times = () => asked.filter((name) => name === "python.wasm").length;
  await context.route("**/grammars/python.wasm", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<p>portal de la red</p>" }),
  );
  await openHome(page);
  await openFolder(page, { "jobs.py": "def run():\n    return 1\n" });
  await analyzeToReference(page);
  await expect(main(page)).toContainText("No se ha podido analizar ningún archivo de código");
  const before = times();
  expect(before).toBeGreaterThan(0);

  await context.unroute("**/grammars/python.wasm");
  await goToSection(page, "Revisión");
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  await expect(heading(page, "Referencia")).toBeVisible({ timeout: 90_000 });
  await expect(main(page)).not.toContainText("falló");
  expect(times()).toBeGreaterThan(before);
});

const BAD = `class A { void F(object o) { var x = o${" is A".repeat(200_000)}; } }`;
const GOOD = "public class Good\n{\n    public void Deliver() { }\n}\n";

for (const [where, names] of [
  ["first", ["A0.cs", "Z.cs"]],
  ["last", ["Z0.cs", "A.cs"]],
] as const) {
  test(`R6: the file that breaks goes ${where}`, async ({ page }) => {
    test.slow();
    await openHome(page);
    await openFolder(page, { [names[0]]: BAD, [names[1]]: GOOD });
    await analyzeToReference(page);
    await expect(main(page)).toContainText("falló: rompía el analizador");
    await expect(main(page)).toContainText("2 símbolos");
  });
}
