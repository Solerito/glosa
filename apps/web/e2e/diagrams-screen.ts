/** Lo que comparten las pruebas y las capturas de la pantalla de diagramas (2.9). */
import type { Page } from "@playwright/test";

export const drawing = (page: Page, name: string) =>
  page.getByRole("group", { name: `Diagrama de ${name}` });

export const chooseType = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Tipo de diagrama" })
    .getByRole("link", { name, exact: true })
    .click();

/** En estrecho los filtros empiezan plegados: se abren para usarlos. */
export async function openFilters(page: Page) {
  const summary = page.locator(".dg-filters > summary");
  if (!(await summary.isVisible())) return;
  const open = await page
    .locator(".dg-filters")
    .evaluate((node) => (node as HTMLDetailsElement).open);
  if (!open) await summary.click();
}
