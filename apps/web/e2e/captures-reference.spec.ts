/** Las capturas de `docs/capturas/1.10/`. Solo con `GLOSA_CAPTURES=1`. */
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { analyzeToReference, heading, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const folder = fileURLToPath(new URL("../../../docs/capturas/1.10/", import.meta.url));

test.skip(!process.env.GLOSA_CAPTURES, "Falta GLOSA_CAPTURES");
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile === true);

for (const width of [1360, 360]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`reference at ${width} in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      const shot = async (page: Page, name: string) => {
        // Los tonos se piden al ver el código.
        const code = page.locator(".annotated");
        if ((await code.count()) > 0) {
          await code.first().scrollIntoViewIfNeeded();
          await expect(code.first().locator(".font-bold").first()).toBeVisible();
          await page.evaluate(() => window.scrollTo(0, 0));
        }
        const suffix = colorScheme === "dark" ? "-dark" : "";
        await page.screenshot({ path: `${folder}${name}${suffix}-${width}.png`, fullPage: true });
      };
      const main = page.getByRole("main");
      const open = async (name: string) => {
        await main.getByRole("link", { name, exact: true }).first().click();
        await expect(heading(page, name)).toBeVisible();
      };
      await openHome(page);
      await openSample(page);
      await analyzeToReference(page);
      if (colorScheme === "light") await shot(page, "referencia");
      await open("schedule.ts");
      if (colorScheme === "light") await shot(page, "modulo");
      await open("findNextSlot");
      await shot(page, "ficha-findNextSlot");
      if (colorScheme === "dark") return;
      // Una documentada que llama a otras.
      await main.getByRole("link", { name: "bookAppointment" }).first().click();
      await expect(heading(page, "bookAppointment")).toBeVisible();
      await shot(page, "ficha-documentada");
    });
  }
}
