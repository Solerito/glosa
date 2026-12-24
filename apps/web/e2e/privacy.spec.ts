/** La página de privacidad (R6 a R8 de la 1.12). */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import {
  analyzeToReference,
  goToSection,
  heading,
  openFolder,
  openHome,
  openSample,
} from "./app.ts";
import { expect, test } from "./fixtures.ts";

const erase = (page: Page) => page.getByRole("button", { name: "Borrar todo" });
const privacyLink = (page: Page) => page.getByRole("link", { name: "Privacidad", exact: true });
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("R8: from the home page and back, with nothing to delete", async ({ page, watch }) => {
  await openHome(page);
  await privacyLink(page).click();
  await expect(heading(page, "Privacidad")).toBeFocused();
  await expect(page).toHaveTitle("Privacidad · Glosa");
  await expect(page.getByText(/no hay nada que borrar/)).toBeVisible();
  await expect(erase(page)).toBeDisabled();
  await expect(page.getByRole("link", { name: "Volver al proyecto" })).toHaveCount(0);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
  expect(await overflow(page)).toBe(0);
  expect(await watch.violations()).toEqual([]);
  await page.goBack();
  await expect(heading(page, "La documentación, al margen de tu código")).toBeVisible();
});

test("R8: a direct visit is a document with the usual policy", async ({ page, watch }) => {
  const response = await page.goto("/privacidad");
  expect(response?.headers()["content-security-policy"]).toContain("'nonce-");
  await expect(page.getByText(/no hay nada que borrar/)).toBeVisible();
  expect(await watch.violations()).toEqual([]);
});

test("R8: going back with the browser keeps the project", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await page.getByRole("main").getByRole("link", { name: "schedule.ts", exact: true }).click();
  await expect(heading(page, "schedule.ts")).toBeVisible();
  const url = page.url();

  await goToSection(page, "Privacidad");
  await expect(heading(page, "Privacidad")).toBeVisible();
  await page.goBack();
  await expect(heading(page, "schedule.ts")).toBeVisible();
  expect(page.url()).toBe(url);
  // Sigue siendo el recién analizado, no uno reabierto: la revisión está.
  await goToSection(page, "Revisión");
  await expect(heading(page, "Revisa qué se va a leer")).toBeVisible();

  await goToSection(page, "Privacidad");
  await page.getByRole("link", { name: "Volver al proyecto" }).click();
  await expect(heading(page, "Referencia")).toBeVisible();
});

test("R8: the header of a project without sections links it too", async ({ page }) => {
  await openHome(page);
  await openFolder(page, { "a.ts": "export const a = 1;\n" });
  await privacyLink(page).click();
  await expect(heading(page, "Privacidad")).toBeVisible();
  await page.goBack();
  await expect(heading(page, "Revisa qué se va a leer")).toBeVisible();
});

test("R7: counts, asks and deletes, with a project open", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await goToSection(page, "Privacidad");
  await expect(page.getByText("Hay 1 proyecto guardado en este navegador.")).toBeVisible();

  await erase(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "No borrar" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(erase(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(page.getByRole("status")).toHaveText("Borrado.");
  await expect(page.getByRole("heading", { name: "Borrar lo guardado" })).toBeFocused();
  await expect(erase(page)).toBeDisabled();

  // El abierto sigue, sin decir que está guardado.
  await page.getByRole("link", { name: "Volver al proyecto" }).click();
  await expect(heading(page, "Referencia")).toBeVisible();
  await expect(page.getByText("Guardado en este navegador.")).toHaveCount(0);
  await goToSection(page, "Privacidad");
  await expect(page.getByText(/no hay nada que borrar/)).toBeVisible();
});

test("R7: says it when the browser has no storage", async ({ page }) => {
  await page.addInitScript(() => {
    indexedDB.open = () => {
      throw new DOMException("no", "SecurityError");
    };
  });
  await page.goto("/privacidad");
  await expect(
    page.getByText("Este navegador no deja ver ni guardar proyectos ahora mismo."),
  ).toBeVisible();
  await expect(erase(page)).toHaveCount(0);
});
