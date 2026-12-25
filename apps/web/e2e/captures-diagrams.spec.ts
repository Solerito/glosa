/** Las capturas de `docs/capturas/2.8/`. Solo con `GLOSA_CAPTURES=1`. */
import { fileURLToPath } from "node:url";
import { analyzeToReference, goToSection, openHome, openSample } from "./app.ts";
import { canvas, muteLayout } from "./diagrams.ts";
import { expect, test } from "./fixtures.ts";

const folder = fileURLToPath(new URL("../../../docs/capturas/2.8/", import.meta.url));

test.skip(!process.env.GLOSA_CAPTURES, "Falta GLOSA_CAPTURES");
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile === true);

for (const width of [1280, 360]) {
  for (const colorScheme of ["light", "dark"] as const) {
    const suffix = `${colorScheme === "dark" ? "-dark" : ""}-${width}.png`;

    test(`diagram at ${width} in ${colorScheme}`, async ({ browser }) => {
      // A 360, como un teléfono: se apunta con el dedo.
      const touch = width === 360;
      const context = await browser.newContext({
        viewport: { width, height: 800 },
        hasTouch: touch,
        isMobile: touch,
        baseURL: test.info().project.use.baseURL,
      });
      const page = await context.newPage();
      await page.emulateMedia({ colorScheme });
      const shot = async (name: string) => {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `${folder}${name}${suffix}`, fullPage: true });
      };
      await openHome(page);
      await openSample(page);
      await analyzeToReference(page);
      await goToSection(page, "Diagramas");
      await expect(canvas(page)).toBeVisible({ timeout: 30_000 });
      await shot("lienzo");

      await page.getByRole("button", { name: "Ver entero" }).focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("ArrowRight");
      await expect(canvas(page).locator(":focus")).toBeVisible();
      await shot("caja-con-foco");

      await page.getByRole("button", { name: "Ver como tabla" }).click();
      await expect(page.locator("table tbody tr").first()).toBeVisible();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await shot("tabla");
      if (width !== 1280) return context.close();
      // Alto contraste de Windows.
      await page.emulateMedia({ colorScheme, forcedColors: "active" });
      await page.getByRole("button", { name: "Ver el dibujo" }).click();
      await shot("alto-contraste");
      await context.close();
    });

    test(`diagram failure at ${width} in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      await muteLayout(page);
      await openHome(page);
      await openSample(page);
      await analyzeToReference(page);
      await goToSection(page, "Diagramas");
      await expect(page.getByText("ha tardado más de 5 segundos")).toBeVisible({ timeout: 10_000 });
      await page.screenshot({ path: `${folder}error${suffix}`, fullPage: true });
    });
  }
}
