/** Las rutas `websocket` de FastAPI (3.7), donde salen las demás. */
import type { Page } from "@playwright/test";
import { analyzeToReference, count, heading, openFolder, openHome, showSummary } from "./app.ts";
import { expect, test } from "./fixtures.ts";
import { fixtureFiles } from "./languages.ts";

const ROUTE = "WEBSOCKET /api/v1/users/feed";
const main = (page: Page) => page.getByRole("main");
/** La entrada de la ruta en una lista de endpoints. */
const entry = (page: Page) =>
  main(page)
    .getByRole("listitem")
    .filter({ has: page.getByText(ROUTE, { exact: true }) });

test("R6 de la 3.7: a websocket route is shown and leads to its function", async ({
  page,
  watch,
}) => {
  await openHome(page);
  await openFolder(page, fixtureFiles("py-api"), "py-api");
  await analyzeToReference(page);

  // La portada de la referencia, y desde ella a la función.
  await expect(entry(page)).toBeVisible();
  await entry(page).getByRole("link", { name: "feed", exact: true }).click();
  await expect(heading(page, "feed")).toBeVisible();

  // La ficha del módulo que la declara, y desde ella otra vez.
  await page.goBack();
  await main(page).getByRole("link", { name: "users.py", exact: true }).click();
  await expect(heading(page, "users.py")).toBeVisible();
  await expect(entry(page)).toBeVisible();
  await entry(page).getByRole("link", { name: "feed", exact: true }).click();
  await expect(heading(page, "feed")).toBeVisible();

  // El buscador, por el método.
  await page.goBack();
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("combobox").fill("websocket");
  await expect(page.getByRole("option").first()).toContainText(ROUTE);
  await page.keyboard.press("Enter");
  await expect(heading(page, "feed")).toBeVisible();
  expect(await watch.violations()).toEqual([]);
});

test("R6 de la 3.7: the summary counts the websocket route with the others", async ({
  page,
  watch,
}) => {
  await openHome(page);
  await openFolder(page, fixtureFiles("py-api"), "py-api");
  await analyzeToReference(page);
  await showSummary(page);
  await expect(count(page, "Endpoints")).toHaveText("29");
  expect(await watch.violations()).toEqual([]);
});
