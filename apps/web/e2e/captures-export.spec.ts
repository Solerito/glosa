/** Las capturas de `docs/capturas/1.12/`. Solo con `GLOSA_CAPTURES=1`. */
import { fileURLToPath } from "node:url";
import { analyzeToReference, goToSection, heading, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const folder = fileURLToPath(new URL("../../../docs/capturas/1.12/", import.meta.url));

test.skip(!process.env.GLOSA_CAPTURES, "Falta GLOSA_CAPTURES");
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile === true);

for (const width of [1280, 360]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`export, copy and privacy at ${width} in ${colorScheme}`, async ({ page, context }) => {
      await context.grantPermissions(["clipboard-write"]);
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      const suffix = `${colorScheme === "dark" ? "-dark" : ""}-${width}.png`;
      const shot = (name: string) =>
        page.screenshot({ path: `${folder}${name}${suffix}`, fullPage: true });
      await openHome(page);
      await openSample(page);
      await analyzeToReference(page);
      await expect(page.getByText("Guardado en este navegador.")).toBeVisible();

      await page.getByRole("main").getByRole("link", { name: "schedule.ts", exact: true }).click();
      await page.getByRole("main").getByRole("link", { name: "findNextSlot" }).first().click();
      await page.getByRole("button", { name: "Copiar en Markdown" }).click();
      await expect(page.getByText("Copiado en Markdown.")).toBeVisible();
      await page.screenshot({ path: `${folder}copia${suffix}` });

      await goToSection(page, "Exportar");
      await expect(page.getByText(/páginas, una por módulo/)).toBeVisible();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Descargar el .zip" }).click(),
      ]);
      await download.path();
      await expect(page.getByText("Descargado: taller-docs.zip")).toBeVisible();
      await shot("exportar");

      await goToSection(page, "Privacidad");
      await expect(heading(page, "Privacidad")).toBeVisible();
      await expect(page.getByText("Hay 1 proyecto guardado")).toBeVisible();
      await shot("privacidad");
    });
  }
}
