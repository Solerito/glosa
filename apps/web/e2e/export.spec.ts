/** Exportar y copiar (R1 a R5 de la 1.12). */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import {
  analyzeToReference,
  goToSection,
  heading,
  openFolder,
  openHome,
  openSample,
} from "./app.ts";
import { expect, test } from "./fixtures.ts";
import { download } from "./zip.ts";

declare global {
  interface Window {
    exportMode: "pass" | "hold" | "break";
    exportsSent: number;
    release: () => void;
  }
}

/** Se mete entre la página y el worker, solo para la petición de exportar. */
async function controlWorker(page: Page) {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    window.exportMode = "pass";
    window.exportsSent = 0;
    Worker.prototype.postMessage = function (this: Worker, message: { type: string }) {
      if (message.type !== "export") return post.call(this, message);
      window.exportsSent += 1;
      if (window.exportMode === "hold") {
        window.release = () => post.call(this, message);
        return;
      }
      return post.call(this, window.exportMode === "break" ? { ...message, model: {} } : message);
    } as typeof post;
  });
}

const setMode = (page: Page, mode: Window["exportMode"]) =>
  page.evaluate((next) => {
    window.exportMode = next;
  }, mode);

const button = (page: Page) => page.getByRole("button", { name: "Descargar el .zip" });
const cancel = (page: Page) => page.getByRole("button", { name: "Cancelar" });

/** Los tonos se piden al ver el código y llegan del worker. */
async function expectTones(page: Page) {
  await page.locator(".annotated").first().scrollIntoViewIfNeeded();
  await expect(page.locator(".annotated-line .font-bold").first()).toBeVisible();
}

async function atExport(page: Page) {
  await controlWorker(page);
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await goToSection(page, "Exportar");
  await expect(heading(page, "Exportar")).toBeFocused();
}

test("R1: says what the zip holds, only what exists", async ({ page, watch }) => {
  await atExport(page);
  const main = page.getByRole("main");
  await expect(main.getByRole("term")).toHaveText([
    "indice.md",
    "README.md",
    "cobertura.md",
    "endpoints.md",
    "modulos/",
  ]);
  await expect(main).toContainText(/\d+ páginas, una por módulo/);
  await expect(main).toContainText("Las que estén en el nombre de un archivo");
  await expect(main).not.toContainText(/Obsidian|diagrama|HTML/i);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
  expect(await watch.violations()).toEqual([]);
});

test("R1: one download with the keyboard, however many presses, and cancel", async ({ page }) => {
  await atExport(page);
  await setMode(page, "hold");
  await button(page).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(button(page)).toHaveAttribute("aria-disabled", "true");
  await expect(button(page)).toBeFocused();
  await expect(page.getByRole("progressbar", { name: "Preparación del zip" })).toBeVisible();
  // La barra sale al pulsar; el envío espera a que el worker acabe los tonos que esté haciendo.
  const sent = () => page.evaluate(() => window.exportsSent);
  await expect.poll(sent).toBe(1);

  await cancel(page).focus();
  await page.keyboard.press("Enter");
  await expect(cancel(page)).toHaveCount(0);
  await expect(button(page)).toBeFocused();
  expect(await sent()).toBe(1);

  // El proyecto sigue abierto y el siguiente sale de otro worker.
  await setMode(page, "pass");
  const zip = await download(page, () => page.keyboard.press("Enter"));
  expect(zip.name).toBe("taller-docs.zip");
  await goToSection(page, "Referencia");
  await page.getByRole("main").getByRole("link", { name: "schedule.ts", exact: true }).click();
  await expectTones(page);
});

test("R1: goes on after leaving the view, and the colors arrive afterwards", async ({ page }) => {
  await atExport(page);
  await setMode(page, "hold");
  await button(page).click();
  await goToSection(page, "Referencia");
  await page.getByRole("main").getByRole("link", { name: "schedule.ts", exact: true }).click();
  await expect(heading(page, "schedule.ts")).toBeVisible();

  const zip = await download(page, () => page.evaluate(() => window.release()));
  expect(zip.name).toBe("taller-docs.zip");
  await expectTones(page);
  await goToSection(page, "Exportar");
  await expect(page.getByText("Descargado: taller-docs.zip")).toBeVisible();
});

test("R1: a double click downloads once, and a later click downloads again", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await goToSection(page, "Exportar");
  await expect(page.getByText(/páginas, una por módulo/)).toBeVisible();
  let downloads = 0;
  page.on("download", () => {
    downloads += 1;
  });
  const done = page.getByText("Descargado: taller-docs.zip");

  // El doble clic tal cual, con el worker de verdad y sin retenerlo.
  await button(page).dblclick();
  await expect(done).toBeVisible();
  await page.waitForTimeout(1000);
  expect(downloads).toBe(1);

  // Y el peor caso: el zip ya está listo cuando llega el segundo clic.
  await button(page).click();
  await expect.poll(() => downloads).toBe(2);
  await expect(done).toBeVisible();
  await button(page).hover();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.waitForTimeout(1000);
  expect(downloads).toBe(2);

  // Quien lo quiera otra vez más tarde, lo tiene.
  await button(page).click();
  await expect.poll(() => downloads).toBe(3);
});

test("R3: says it has failed and tries again", async ({ page }) => {
  await atExport(page);
  await setMode(page, "break");
  await button(page).click();
  // Next tiene su propio `alert` para anunciar las rutas: se busca el que lo dice.
  const alert = page.getByRole("alert").filter({ hasText: "No se ha podido preparar el zip" });
  await expect(alert).toBeVisible();

  await setMode(page, "pass");
  const zip = await download(page, () => page.getByRole("button", { name: "Reintentar" }).click());
  expect(zip.pages.has("indice.md")).toBe(true);
});

const KEY = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2).slice(0, 36)}`;
const SHELF = {
  "shelf.ts": `/** Guarda cosas. La clave es ${KEY}. */
export class Shelf {
  private hide() {}
  /** Añade ${KEY}. */
  add(token = "${KEY}") {
    return token;
  }
}
`,
};

test("R4 R5: copies what the zip has, with no key in either", async ({
  page,
  context,
  browserName,
  watch,
}) => {
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  await openHome(page);
  await openFolder(page, SHELF);
  await analyzeToReference(page);
  await page.getByRole("main").getByRole("link", { name: "shelf.ts" }).click();
  await expect(heading(page, "shelf.ts")).toBeVisible();

  const copy = page.getByRole("button", { name: "Copiar en Markdown" });
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await copy.click();
  await expect(page.getByText("Copiado en Markdown.")).toBeVisible();
  const module = browserName === "chromium" ? await clipboard() : null;

  await page.getByRole("main").getByRole("link", { name: "Shelf", exact: true }).click();
  await copy.click();
  await expect(page.getByText("Copiado en Markdown.")).toBeVisible();
  const klass = browserName === "chromium" ? await clipboard() : null;
  expect(await watch.violations()).toEqual([]);

  // El miembro privado no está en el zip: no tiene botón.
  await page.getByRole("main").getByRole("link", { name: "hide", exact: true }).click();
  await expect(heading(page, "Shelf.hide")).toBeVisible();
  await expect(copy).toHaveCount(0);

  await goToSection(page, "Exportar");
  const zip = await download(page, () => button(page).click());
  const all = [...zip.pages.values()].join("\n");
  expect(all).not.toContain(KEY);
  const modulePage = zip.pages.get("modulos/shelf.ts.md") as string;
  if (module === null || klass === null) return;
  // El portapapeles de Windows cambia los finales de línea.
  const lines = (text: string) => text.replaceAll("\r\n", "\n");
  expect(lines(module)).toBe(modulePage);
  expect(modulePage).toContain(lines(klass).trimEnd());
  expect(klass).toContain("Shelf.add");
});

test("R4: shows the text to copy by hand when the browser will not", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "clipboard", { get: () => undefined });
  });
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await page.getByRole("main").getByRole("link", { name: "schedule.ts", exact: true }).click();
  await page.getByRole("button", { name: "Copiar en Markdown" }).click();

  const field = page.getByRole("textbox", { name: /no ha dejado copiar/ });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(/^# `src\/domain\/schedule\.ts`/);
  expect(
    await field.evaluate((node: HTMLTextAreaElement) => node.selectionEnd - node.selectionStart),
  ).toBeGreaterThan(100);
});
