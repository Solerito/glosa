/** Lo que comparten las pruebas y el banco para usar las pantallas. */
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";

export const fixtureProject = (name: string) =>
  fileURLToPath(new URL(`../../../fixtures/projects/${name}`, import.meta.url));

export const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });

export async function openHome(page: Page) {
  await page.goto("/");
  // El botón se activa cuando React toma la página.
  await expect(page.getByRole("button", { name: "Elegir un .zip" })).toBeEnabled();
}

/**
 * Una carpeta hecha al vuelo, dada por `showDirectoryPicker`: el selector de verdad no se puede
 * manejar desde una prueba.
 */
export async function fakeFolder(page: Page, files: Record<string, string>, name = "demo") {
  await page.evaluate(
    ([entries, folder]) => {
      type Tree = Map<string, Tree | string>;
      const root: Tree = new Map();
      for (const [path, content] of entries) {
        const parts = path.split("/");
        const last = parts.pop() as string;
        let at = root;
        for (const part of parts) {
          if (!at.has(part)) at.set(part, new Map());
          at = at.get(part) as Tree;
        }
        at.set(last, content);
      }
      const handle = (label: string, tree: Tree): unknown => ({
        kind: "directory",
        name: label,
        async *values() {
          for (const [child, value] of tree) {
            yield typeof value === "string"
              ? { kind: "file", name: child, getFile: async () => new File([value], child) }
              : handle(child, value);
          }
        },
      });
      Object.assign(window, { showDirectoryPicker: async () => handle(folder, root) });
    },
    [Object.entries(files), name] as const,
  );
}

export async function openFolder(page: Page, files: Record<string, string>, name?: string) {
  await fakeFolder(page, files, name);
  await page.getByRole("button", { name: "Elegir una carpeta" }).click();
  await expect(heading(page, "Revisa qué se va a leer")).toBeVisible();
}

export async function openSample(page: Page) {
  await page.getByRole("button", { name: "Abrir el ejemplo" }).click();
  await expect(heading(page, "Revisa qué se va a leer")).toBeVisible();
}

export async function analyze(page: Page) {
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  await expect(heading(page, "Resumen")).toBeVisible({ timeout: 90_000 });
}

/** La cifra de una fila del resumen. */
export const count = (page: Page, label: string) =>
  page.locator("dl > div").filter({ hasText: label }).locator("dd");
