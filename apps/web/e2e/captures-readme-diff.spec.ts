/** Las capturas de `docs/capturas/2.4/`. Solo con `GLOSA_CAPTURES=1`. */
import { fileURLToPath } from "node:url";
import { analyzeToReference, goToSection, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const folder = fileURLToPath(new URL("../../../docs/capturas/2.4/", import.meta.url));

test.skip(!process.env.GLOSA_CAPTURES, "Falta GLOSA_CAPTURES");
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile === true);

for (const width of [1280, 360]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`readme diff at ${width} in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      await openHome(page);
      await openSample(page);
      await analyzeToReference(page);
      await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
      await goToSection(page, "README");
      await expect(page.locator("[data-markdown] > *").first()).toBeVisible();
      await page
        .getByRole("button", { name: /^Ver diferencias/ })
        .first()
        .click();
      await expect(page.locator(".diff li, article p").first()).toBeVisible();

      const suffix = `${colorScheme === "dark" ? "-dark" : ""}-${width}.png`;
      const shoot = async (name: string) => {
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `${folder}${name}${suffix}`, fullPage: true });
      };
      await shoot("unir");

      await page.getByRole("button", { name: "La generada" }).first().click();
      await expect(page.getByRole("button", { name: "Sí, usar la generada" })).toBeEnabled();
      await shoot("aviso");

      await goToSection(page, "Exportar");
      await expect(page.getByRole("checkbox")).toBeVisible();
      await shoot("exportar");
    });
  }
}
