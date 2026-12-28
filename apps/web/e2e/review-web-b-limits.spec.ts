/** Límites en navegador de los arreglos del repaso (3.9). El número es el del fallo. */
import { analyze, heading, openFolder, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const SAVED = "Guardado en este navegador.";

test("2: the names in the saved list and in its delete question are not translated", async ({
  page,
}) => {
  await openHome(page);
  await openFolder(page, { "alfa.ts": "export const alfa = 1;\n" }, "Caja Fuerte");
  await analyze(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  await page.getByRole("link", { name: "Glosa", exact: true }).click();
  const list = page.getByRole("listitem").filter({ hasText: "Caja Fuerte" });
  await expect(list).toBeVisible();
  /** Los trozos con el nombre que un traductor tocaría. */
  const translatable = () =>
    list.evaluate((item) => {
      const found: string[] = [];
      const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        const closest = node.parentElement?.closest("[translate]");
        if (text.includes("Caja Fuerte") && closest?.getAttribute("translate") !== "no") {
          found.push(text);
        }
      }
      return found;
    });
  await expect.poll(translatable).toEqual([]);
  await list
    .getByRole("button", { name: /Caja Fuerte/ })
    .last()
    .click();
  await expect(page.getByRole("button", { name: "No borrar" })).toBeVisible();
  await expect.poll(translatable).toEqual([]);
});

const FILES = 200;
const PER_FILE = 100;
const many = Object.fromEntries(
  Array.from({ length: FILES }, (_, file) => [
    `src/feature${file}/service.ts`,
    Array.from({ length: PER_FILE }, (_, at) => {
      const id = file * PER_FILE + at;
      return `/** Carga el registro número ${id}. */\nexport function loadUserRecord${id}() {}\n`;
    }).join(""),
  ]),
);

test("140: the first search, with the reference not prepared, does not block the page", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "chromium", "las tareas largas solo se miden en chromium");
  test.setTimeout(240_000);
  await openHome(page);
  await openFolder(page, many);
  await analyze(page);
  await expect(page.getByText(SAVED)).toBeVisible({ timeout: 60_000 });
  // Al recargar, el resumen no prepara la referencia: la prepara el buscador.
  await page.reload();
  await expect(heading(page, "Resumen")).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => {
    const seen: number[] = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) seen.push(Math.round(entry.duration));
    }).observe({ type: "longtask" });
    Object.assign(window, { longTasks: seen });
  });
  const start = Date.now();
  await page.getByRole("button", { name: "Buscar" }).click();
  const status = page.getByRole("dialog").getByRole("status");
  await expect(status).not.toContainText("Preparando", { timeout: 60_000 });
  const elapsed = Date.now() - start;
  const tasks = await page.evaluate(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    return (window as unknown as { longTasks: number[] }).longTasks;
  });
  console.log(`140: listo en ${elapsed} ms; tareas largas ${tasks.join(", ") || "ninguna"}`);
  // El mismo margen que la medida de la 1.11 R5.
  expect(Math.max(0, ...tasks)).toBeLessThan(100);
});
