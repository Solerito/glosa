/** Las capturas de `docs/capturas/1.9/`. Solo con `GLOSA_CAPTURES=1`. */
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const folder = fileURLToPath(new URL("../../../docs/capturas/1.9/", import.meta.url));

test.skip(!process.env.GLOSA_CAPTURES, "Falta GLOSA_CAPTURES");
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile === true);

for (const width of [1360, 360]) {
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: `${folder}${name}-${width}.png`, fullPage: true });
  const address = (page: Page) => page.getByLabel("O pega un repositorio público de GitHub");

  for (const colorScheme of ["light", "dark"] as const) {
    test(`home, download and error at ${width} in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      await openHome(page);
      await shot(page, `portada-${colorScheme}`);

      await page.evaluate(() => {
        window.fetch = async (_, init) =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(12_400_000));
                init?.signal?.addEventListener("abort", () => controller.error());
              },
            }),
          );
      });
      await address(page).fill("github.com/usuario/proyecto");
      await address(page).press("Enter");
      await expect(page.getByTestId("drop-zone")).toContainText("12,4 MB");
      await shot(page, `descargando-${colorScheme}`);
      await page.getByRole("button", { name: "Cancelar" }).click();

      await page.evaluate(() => {
        window.fetch = async () => Response.json({ code: "not-found" }, { status: 404 });
      });
      await address(page).press("Enter");
      await expect(page.getByText("o no existe o es privado")).toBeVisible();
      await shot(page, `error-${colorScheme}`);
    });
  }
}
