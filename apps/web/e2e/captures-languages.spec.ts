/** Las capturas de `docs/capturas/3.5/`. Solo con `GLOSA_CAPTURES=1`. */
import { fileURLToPath } from "node:url";
import { analyzeToReference, openFolder, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";
import { expectColors, openBySearch } from "./languages.ts";

const folder = fileURLToPath(new URL("../../../docs/capturas/3.5/", import.meta.url));

test.skip(!process.env.GLOSA_CAPTURES, "Falta GLOSA_CAPTURES");
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile === true);

const CARDS = [
  { file: "ficha-python", typed: "create_estimate", title: "create_estimate" },
  { file: "ficha-csharp", typed: "Create", title: "NoticeEndpoints.Create" },
];

for (const { file, typed, title } of CARDS) {
  for (const [width, colorScheme] of [
    [1280, "light"],
    [1280, "dark"],
    [360, "light"],
  ] as const) {
    // Solo una estrecha.
    if (width === 360 && file !== "ficha-python") continue;
    test(`${file} at ${width} in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      await openHome(page);
      await openSample(page);
      await analyzeToReference(page);
      await openBySearch(page, typed, title);
      await expectColors(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      const suffix = colorScheme === "dark" ? "-dark" : "";
      await page.screenshot({ path: `${folder}${file}${suffix}-${width}.png`, fullPage: true });
    });
  }
}

test("a grammar that does not load, at 360", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await context.route("**/grammars/python.wasm", (route) => route.abort());
  await openHome(page);
  await openFolder(page, { "jobs.py": "def run():\n    return 1\n" }, "tareas");
  await analyzeToReference(page);
  await expect(page.getByText("No se ha podido analizar ningún archivo")).toBeVisible();
  await page.screenshot({ path: `${folder}sin-gramatica-360.png` });
});
