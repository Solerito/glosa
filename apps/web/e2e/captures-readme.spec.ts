/** Las capturas de `docs/capturas/2.3/`. Solo con `GLOSA_CAPTURES=1`. */
import { fileURLToPath } from "node:url";
import { analyzeToReference, goToSection, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const folder = fileURLToPath(new URL("../../../docs/capturas/2.3/", import.meta.url));

test.skip(!process.env.GLOSA_CAPTURES, "Falta GLOSA_CAPTURES");
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile === true);

for (const width of [1280, 360]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`readme at ${width} in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      await openHome(page);
      await openSample(page);
      await analyzeToReference(page);
      await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
      await goToSection(page, "README");
      await page.getByRole("radio", { name: /^Hacer uno nuevo/ }).check();
      await expect(page.locator("[data-markdown] > *").first()).toBeVisible();

      // Una editada y otra en edición.
      await page.getByRole("button", { name: "Editar Título y descripción" }).click();
      await page
        .getByRole("textbox", { name: "Markdown de Título y descripción" })
        .fill("# Taller\n\nLas citas de un taller de bicicletas, escritas a mano.");
      await page.getByRole("button", { name: "Ver Título y descripción" }).click();
      await page.getByRole("button", { name: /^Editar (Instalación)$/ }).click();
      await expect(page.getByText("Borrador guardado.")).toBeVisible();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.evaluate(() => window.scrollTo(0, 0));
      const suffix = `${colorScheme === "dark" ? "-dark" : ""}-${width}.png`;
      await page.screenshot({ path: `${folder}readme${suffix}`, fullPage: true });
    });
  }
}
