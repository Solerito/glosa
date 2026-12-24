/** Las capturas de `docs/capturas/1.8/`. Solo con `GLOSA_CAPTURES=1`. */
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { analyze, heading, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const folder = fileURLToPath(new URL("../../../docs/capturas/1.8/", import.meta.url));

test.skip(!process.env.GLOSA_CAPTURES, "Falta GLOSA_CAPTURES");
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile === true);

for (const width of [1360, 360]) {
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: `${folder}${name}-${width}.png`, fullPage: true });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`home and review at ${width} in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      await openHome(page);
      await shot(page, `portada-${colorScheme}`);
      await openSample(page);
      await shot(page, `revision-${colorScheme}`);
    });
  }

  test(`analysis, summary and error at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openHome(page);
    await openSample(page);
    await page.context().route(/\/grammars\/runtime\.wasm/, () => {});
    await page.getByRole("button", { name: "Analizar", exact: true }).click();
    await expect(page.getByTestId("progress-phase")).toHaveText("Cargando el analizador.");
    await shot(page, "analisis");
    await page.getByRole("button", { name: "Cancelar" }).click();

    await page.context().unrouteAll();
    await page.context().route(/\/grammars\/runtime\.wasm/, (route) => route.abort());
    await page.getByRole("button", { name: "Analizar", exact: true }).click();
    await expect(heading(page, "El análisis no ha terminado")).toBeVisible();
    await shot(page, "error");

    await page.context().unrouteAll();
    await page.getByRole("button", { name: "Volver a la revisión" }).click();
    await analyze(page);
    for (const summary of await page.locator("summary").all()) await summary.click();
    await shot(page, "resumen");
  });
}
