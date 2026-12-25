/** Diferencias con el README existente (2.4). */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { analyzeToReference, goToSection, heading, openFolder, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

// `fflate` es del motor. Los bytes, sin decodificar: `strFromU8` quitaría la marca de orden.
const { unzipSync } = createRequire(
  new URL("../../../packages/engine/package.json", import.meta.url),
)("fflate") as { unzipSync: (bytes: Uint8Array) => Record<string, Uint8Array> };

const YOURS = [
  "\uFEFF# Taller de Ana",
  "",
  "Lo escrito a mano,  con dos espacios.  ",
  '<img src="https://evil.test/a.png">',
  "![insignia](https://evil.test/b.svg)",
  "",
  "## Instalación",
  "",
  "Pide las claves antes.",
  "",
  "### Con Docker",
  "",
  "docker compose up",
  "",
  "## Créditos",
  "",
  "Ana.",
  "",
].join("\r\n");

const FILES = {
  "README.md": YOURS,
  "index.ts": "export const a = 1;\n",
  "package.json": JSON.stringify({
    name: "taller",
    license: "MIT",
    scripts: { dev: "node index.ts", test: "vitest" },
  }),
  "package-lock.json": "{}",
};

const entry = (page: Page, name: string) => page.getByRole("article", { name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function shown(page: Page) {
  await expect(heading(page, "README")).toBeVisible();
  await expect(entry(page, "Instalación")).toBeVisible();
  await expect(page.locator("[data-markdown] > *").first()).toBeVisible();
}

async function openReadme(page: Page) {
  await goToSection(page, "README");
  await shown(page);
}

async function start(page: Page) {
  await openHome(page);
  await openFolder(page, FILES);
  await analyzeToReference(page);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await openReadme(page);
}

async function checked(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
}

async function bytesOf(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), button(page, name).click()]);
  return readFile((await file.path()) as string);
}

const zipped = async (page: Page) =>
  unzipSync(new Uint8Array(await bytesOf(page, "Descargar el .zip")));

const glosaOnly = (page: Page) => page.locator("article[data-origin=generated]");

/** Quitando cada sección añadida, con su línea en blanco, queda el original. */
function without(result: string, titles: string[]): string {
  let text = result;
  for (const title of titles) {
    const from = text.indexOf(`## ${title}\r\n`);
    expect(from, title).toBeGreaterThan(0);
    const next = text.indexOf("\r\n## ", from + 1);
    // La última lleva la línea en blanco delante y el salto final detrás.
    text = next < 0 ? text.slice(0, from - 2) : text.slice(0, from) + text.slice(next + 2);
  }
  return text;
}

test("R1 R5 R7 R8 R12 R15: merges, chooses and hands over the same bytes", async ({
  page,
  watch,
}) => {
  // Recorre la pantalla entera, con axe en claro y oscuro varias veces.
  test.slow();
  await start(page);
  await expect(page.getByRole("radio", { name: /^Unir con el tuyo/ })).toBeChecked();
  await expect(entry(page, "Créditos").getByText("Solo tuya")).toBeVisible();
  await expect(entry(page, "Instalación").getByText("En los dos")).toBeVisible();
  await expect(entry(page, "Licencia").getByText("Solo de Glosa")).toBeVisible();
  await checked(page);

  const merged = await bytesOf(page, "Descargar README.md");
  const text = merged.toString("utf8");
  expect(merged.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  expect(text.replaceAll("\r\n", ""), "solo CRLF").not.toContain("\n");
  // Todo lo tuyo sin un cambio: quitando lo añadido, queda tu archivo.
  const added = await glosaOnly(page)
    .filter({ has: page.getByRole("button", { name: "Añadir", exact: true, pressed: true }) })
    .getByRole("heading", { level: 2 })
    .allTextContents();
  expect(added).toContain("Licencia");
  expect(without(text, added)).toBe(YOURS);

  // La diferencia, con teclado.
  const install = entry(page, "Instalación");
  await button(page, "Ver diferencias en Instalación").focus();
  await page.keyboard.press("Enter");
  await expect(install.locator(".diff li[data-side=mine]").first()).toContainText("tuya");
  await expect(install.locator(".diff li[data-side=generated]").first()).toContainText("generada");
  await checked(page);

  await install.getByRole("button", { name: "La generada" }).focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Seguir con la mía")).toBeFocused();
  await expect(install.getByRole("listitem").filter({ hasText: /^Con Docker$/ })).toBeVisible();
  await checked(page);
  await button(page, "Sí, usar la generada").click();
  await expect(install.getByRole("button", { name: "La generada" })).toBeFocused();
  await expect(page.getByText(/Cambias 1 sección tuya/)).toBeVisible();
  const replaced = (await bytesOf(page, "Descargar README.md")).toString("utf8");
  expect(replaced).not.toContain("Pide las claves antes.");

  // Recargar conserva la elección.
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  await page.reload();
  await shown(page);
  expect((await bytesOf(page, "Descargar README.md")).toString("utf8")).toBe(replaced);
  await install.getByRole("button", { name: "La mía" }).click();
  expect(await bytesOf(page, "Descargar README.md")).toEqual(merged);

  await button(page, "Ver el texto del resultado").click();
  expect(await page.locator("[data-result]").textContent()).toBe(text);
  await checked(page);

  await goToSection(page, "Exportar");
  const include = page.getByRole("checkbox", { name: "Incluir el README, unido con el tuyo" });
  await expect(include).toBeChecked();
  await checked(page);
  const zip = await zipped(page);
  expect(Buffer.from(zip["README.md"] as Uint8Array)).toEqual(merged);
  await include.uncheck();
  expect(Object.keys(await zipped(page))).not.toContain("README.md");

  // El archivo nuevo, sin nada del tuyo.
  await goToSection(page, "README");
  await page.getByRole("radio", { name: /^Hacer uno nuevo/ }).check();
  const fresh = await bytesOf(page, "Descargar README.md");
  expect(fresh.toString("utf8")).not.toContain("Ana");
  await goToSection(page, "Exportar");
  await page.getByRole("checkbox", { name: "Incluir un README nuevo" }).check();
  expect(Buffer.from((await zipped(page))["README.md"] as Uint8Array)).toEqual(fresh);

  expect(watch.requests.filter((url) => url.includes("evil.test"))).toEqual([]);
  expect(await watch.violations()).toEqual([]);
});

test("R15: the zip reads the saved draft without visiting the README again", async ({ page }) => {
  await start(page);
  await button(page, "Editar Licencia").click();
  await page.getByRole("textbox", { name: "Markdown de Licencia" }).fill("## Licencia\n\nPropia.");
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  await goToSection(page, "Exportar");
  await page.reload();
  await expect(page.getByRole("checkbox", { name: /Incluir el README/ })).toBeChecked();
  const zip = await zipped(page);
  expect(Buffer.from(zip["README.md"] as Uint8Array).toString("utf8")).toContain("Propia.");
});

test("R9 R12: taking every section of Glosa out gives the original, without a network", async ({
  page,
  context,
}) => {
  await openHome(page);
  await openFolder(page, FILES);
  await analyzeToReference(page);
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await openReadme(page);
  await button(page, "Ver diferencias en Instalación").click();
  await expect(entry(page, "Instalación").locator(".diff li").first()).toBeVisible();
  await expect(page.getByText(/Se añaden \d+ secciones/)).toBeVisible();
  for (const section of await glosaOnly(page).all()) {
    await section.getByRole("button", { name: "No añadir", exact: true }).click();
  }
  await expect(page.getByText("No hay nada que añadir.")).toBeVisible();
  expect(await bytesOf(page, "Descargar README.md")).toEqual(Buffer.from(YOURS, "utf8"));
  await context.setOffline(false);
});

test("R16: a long word in a covering title does not widen the page at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const word = "a".repeat(150);
  const readme = `# Mío\n\n## Instalación\n\nA mano.\n\n### Licencia / ${word}\n\nMIT.\n`;
  await openHome(page);
  await openFolder(page, { ...FILES, "README.md": readme });
  await analyzeToReference(page);
  await goToSection(page, "README");
  await expect(entry(page, "Licencia").getByRole("button", { name: /^Ir a/ })).toBeVisible();
  await checked(page);
});
