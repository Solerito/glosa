/** R5: el buscador con 20.000 símbolos, medido en el navegador. */
import { analyzeToReference, openFolder, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const FILES = 200;
const PER_FILE = 100;

const files = Object.fromEntries(
  Array.from({ length: FILES }, (_, file) => [
    `src/feature${file}/service.ts`,
    Array.from({ length: PER_FILE }, (_, at) => {
      const id = file * PER_FILE + at;
      return `/** Carga el registro número ${id} de una persona usuaria. */\nexport function loadUserRecord${id}() {}\n`;
    }).join(""),
  ]),
);

test("R5: searching 20,000 symbols answers each keystroke in time", async ({ page }, info) => {
  // Las tareas largas solo se miden en Chromium, y una vez.
  test.skip(info.project.name !== "chromium", "se mide en el proyecto chromium");
  test.setTimeout(180_000);
  await openHome(page);
  await openFolder(page, files);
  await analyzeToReference(page);
  // Guardar también ocupa el hilo: se mide después.
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible({ timeout: 60_000 });

  await page.evaluate(() => {
    const seen: number[] = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) seen.push(entry.duration);
    }).observe({ type: "longtask" });
    Object.assign(window, { longTasks: seen });
  });
  const longest = () =>
    page.evaluate(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const seen = (window as unknown as { longTasks: number[] }).longTasks;
      return Math.round(Math.max(0, ...seen.splice(0)));
    });

  await page.getByRole("button", { name: "Buscar" }).click();
  const field = page.getByRole("combobox");
  const status = page.getByRole("dialog").getByRole("status");
  await expect(status).not.toContainText("Preparando", { timeout: 60_000 });
  const preparing = await longest();

  let worst = 0;
  // De la pulsación al siguiente pintado con los resultados ya puestos.
  await field.evaluate((input) => {
    const times: number[] = [];
    input.addEventListener("input", () => {
      const start = performance.now();
      requestAnimationFrame(() => setTimeout(() => times.push(performance.now() - start)));
    });
    Object.assign(window, { keystrokes: times });
  });
  const perQuery: string[] = [];
  for (const query of ["load", "registro", "se", "recrd", "loadUser", "load user"]) {
    await field.fill("");
    await page.evaluate(() => (window as unknown as { keystrokes: number[] }).keystrokes.splice(0));
    await field.pressSequentially(query, { delay: 250 });
    const times = await page.evaluate(
      () => (window as unknown as { keystrokes: number[] }).keystrokes,
    );
    perQuery.push(`${query} ${Math.round(Math.max(...times))}`);
    worst = Math.max(worst, ...times);
  }
  const typing = await longest();
  // La medida vale porque están los 20.000.
  await field.fill("load");
  await expect(status).toContainText("20.000 resultados");
  console.log(
    // Solo se anotan las tareas de más de 50 ms: un 0 es que no hubo ninguna.
    `R5: tarea larga al preparar ${preparing} ms y al escribir ${typing} ms; peor pulsación ${Math.round(worst)} ms (${perQuery.join(", ")})`,
  );
  // Con margen para una máquina cargada: la medida exacta sale arriba.
  expect(preparing).toBeLessThan(100);
  expect(worst).toBeLessThan(100);
});
