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
export async function fakeFolder(
  page: Page,
  /** Con `null`, el archivo está en la carpeta y no se puede abrir. */
  files: Record<string, string | null>,
  name = "demo",
) {
  await page.evaluate(
    ([entries, folder]) => {
      type Tree = Map<string, Tree | string | null>;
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
            const getFile = async () => {
              if (value === null) throw new Error("sin permiso");
              return new File([value as string], child);
            };
            yield value instanceof Map
              ? handle(child, value)
              : { kind: "file", name: child, getFile };
          }
        },
      });
      Object.assign(window, { showDirectoryPicker: async () => handle(folder, root) });
    },
    [Object.entries(files), name] as const,
  );
}

export async function openFolder(page: Page, files: Record<string, string | null>, name?: string) {
  await fakeFolder(page, files, name);
  await page.getByRole("button", { name: "Elegir una carpeta" }).click();
  await expect(heading(page, "Revisa qué se va a leer")).toBeVisible();
}

export async function openSample(page: Page) {
  await page.getByRole("button", { name: "Abrir el ejemplo" }).click();
  await expect(heading(page, "Revisa qué se va a leer")).toBeVisible();
}

/** Un proyecto pequeño sin README, para el editor tal como es sin nada con lo que unir. */
export const openBare = (page: Page) =>
  openFolder(
    page,
    {
      "index.ts": "export const a = 1;\n",
      "package.json": JSON.stringify({
        name: "taller",
        license: "MIT",
        scripts: { dev: "node index.ts" },
      }),
      "package-lock.json": "{}",
    },
    "taller",
  );

/** Analiza y espera a la referencia, que es lo que se abre. */
export async function analyzeToReference(page: Page) {
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  await expect(heading(page, "Referencia")).toBeVisible({ timeout: 90_000 });
}

/** Cambia la entrada recién abierta por el resumen, sin añadir otra al historial. */
export async function showSummary(page: Page) {
  await expect(heading(page, "Referencia")).toBeVisible({ timeout: 90_000 });
  await page.evaluate(() => {
    const saved = location.hash.match(/&proyecto=[^&]*/)?.[0] ?? "";
    history.replaceState(history.state, "", `#vista=resumen${saved}`);
    dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await expect(heading(page, "Resumen")).toBeVisible();
}

export async function analyze(page: Page) {
  await analyzeToReference(page);
  await showSummary(page);
}

/** La cifra de una fila del resumen. */
export const count = (page: Page, label: string) =>
  page.locator("dl > div").filter({ hasText: label }).locator("dd");

/** A una sección desde la cabecera; a 360 px está en el panel. */
export async function goToSection(page: Page, name: string) {
  const index = page.getByRole("button", { name: "Índice" });
  // La cabecera tiene que estar ya pintada para saber si hay panel.
  await expect(page.getByRole("banner")).toBeVisible();
  if (await index.isVisible()) await index.click();
  await page.getByRole("link", { name, exact: true }).click();
}
