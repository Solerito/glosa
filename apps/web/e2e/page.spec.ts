import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures.ts";

for (const path of ["/", "/no-existe"]) {
  test.describe(path, () => {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`has no accessibility issues in ${colorScheme} mode`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.goto(path);
        await expect(page.locator("body")).toHaveCSS(
          "background-color",
          colorScheme === "light" ? "rgb(243, 246, 245)" : "rgb(20, 32, 31)",
        );

        const results = await new AxeBuilder({ page }).analyze();

        expect(results.violations).toEqual([]);
      });
    }

    test("does not scroll sideways at 360 px", async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 780 });
      await page.goto(path);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );

      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
}

for (const path of ["/", "/no-existe"]) {
  test(`${path} does not scroll sideways at 320 px with text at 200 %`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(path);
    // Por CSSOM: una hoja inyectada la bloquearía la CSP.
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await expect(page.locator("html")).toHaveCSS("font-size", "32px");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );

    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test("gives the 404 page its own title", async ({ page }) => {
  await page.goto("/no-existe");

  await expect(page).toHaveTitle("Página no encontrada · Glosa");
});

test("shows a visible focus ring when tabbing to the link", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Safari no lleva el tabulador a los enlaces por defecto");
  await page.goto("/no-existe");

  await page.keyboard.press("Tab");

  const link = page.getByRole("link", { name: "Volver al inicio" });
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS("outline-style", "solid");
  await expect(link).toHaveCSS("outline-width", "2px");
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("still shows both pages in Spanish", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle("Glosa");
    await expect(page.getByRole("heading", { level: 1, name: "Glosa" })).toBeVisible();

    await page.goto("/no-existe");
    await expect(page.getByRole("link", { name: "Volver al inicio" })).toBeVisible();
  });
});
