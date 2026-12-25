/** Lo que comparten las pruebas y las capturas de los lenguajes (3.5). */
import { readdirSync, readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { fixtureProject, heading } from "./app.ts";
import { expect } from "./fixtures.ts";

/** Los archivos de un proyecto de referencia, para abrirlo como carpeta. */
export function fixtureFiles(name: string): Record<string, string> {
  const root = fixtureProject(name);
  const files: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name === "expected.json") continue;
    const full = `${entry.parentPath}/${entry.name}`.replaceAll("\\", "/");
    files[full.slice(full.indexOf(`/${name}/`) + name.length + 2)] = readFileSync(full, "utf8");
  }
  return files;
}

/** A la ficha de un símbolo por el buscador, como se llega sin saber dónde está. */
export async function openBySearch(page: Page, typed: string, title: string) {
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("combobox").fill(typed);
  await expect(page.getByRole("option").first()).toContainText(title);
  await page.keyboard.press("Enter");
  await expect(heading(page, title)).toBeVisible();
}

/** El código a la vista, ya con color: los tonos se piden al verlo y la palabra clave va en negrita. */
export async function expectColors(page: Page) {
  const code = page.locator(".annotated").first();
  await code.scrollIntoViewIfNeeded();
  await expect(code.locator("[data-line] .font-bold").first()).toBeVisible();
}
