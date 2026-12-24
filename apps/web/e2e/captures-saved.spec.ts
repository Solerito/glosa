/** Las capturas de `docs/capturas/1.11/`. Solo con `GLOSA_CAPTURES=1`. */
import { fileURLToPath } from "node:url";
import { analyzeToReference, heading, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const folder = fileURLToPath(new URL("../../../docs/capturas/1.11/", import.meta.url));

test.skip(!process.env.GLOSA_CAPTURES, "Falta GLOSA_CAPTURES");
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile === true);

for (const width of [1360, 360]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`search, coverage and saved at ${width} in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      const suffix = `${colorScheme === "dark" ? "-dark" : ""}-${width}.png`;
      const shot = (name: string, fullPage = true) =>
        page.screenshot({ path: `${folder}${name}${suffix}`, fullPage });
      await openHome(page);
      await openSample(page);
      await analyzeToReference(page);
      await expect(page.getByText("Guardado en este navegador.")).toBeVisible();

      await page.getByRole("button", { name: "Buscar" }).click();
      await page.getByRole("combobox").fill("slot");
      await expect(page.getByRole("option").first()).toBeVisible();
      await shot("buscador", false);
      await page.keyboard.press("Escape");

      await page.evaluate(() => {
        const project = window.location.hash.split("&proyecto=")[1];
        window.location.hash = `vista=cobertura&proyecto=${project}`;
      });
      await expect(heading(page, "Cobertura")).toBeVisible();
      await shot("cobertura");

      await openHome(page);
      await expect(page.getByRole("region").getByRole("listitem")).toHaveCount(1);
      await shot("portada-guardados");
    });
  }
}
