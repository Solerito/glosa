/** Límites de exportar y copiar en el navegador (R1 a R4 y R11 de la 1.12). */
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import AxeBuilder from "@axe-core/playwright";
import { test as base, type Page } from "@playwright/test";
import { analyzeToReference, goToSection, heading, openFolder, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";
import { brokenLinks, download } from "./zip.ts";

declare global {
  interface Window {
    packing: "pass" | "hold" | "break";
  }
}

async function controlWorker(page: Page) {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    window.packing = "pass";
    Worker.prototype.postMessage = function (this: Worker, message: { type: string }) {
      if (message.type !== "export" || window.packing === "pass") return post.call(this, message);
      if (window.packing === "break") return post.call(this, { ...message, model: {} });
    } as typeof post;
  });
}
const setPacking = (page: Page, mode: Window["packing"]) =>
  page.evaluate((next) => {
    window.packing = next;
  }, mode);

const FILES = {
  "a.ts": "/** Suma. */\nexport function sum(a: number) {\n  return a;\n}\n",
  "b.tsx": "export function Panel() {\n  return <p />;\n}\n",
  "c.js": "export function greet() {\n  return 1;\n}\n",
};

async function atExport(page: Page, files: Record<string, string> = FILES, name?: string) {
  await controlWorker(page);
  await openHome(page);
  await openFolder(page, files, name);
  await analyzeToReference(page);
  await goToSection(page, "Exportar");
  await expect(heading(page, "Exportar")).toBeVisible();
  await expect(page.getByText(/páginas, una por módulo|tu único módulo/)).toBeVisible();
}

const button = (page: Page) => page.getByRole("button", { name: "Descargar el .zip" });
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id);

test("R3: retrying with the keyboard does not lose the focus", async ({ page }) => {
  await atExport(page);
  await setPacking(page, "break");
  await button(page).click();
  const retry = page.getByRole("button", { name: "Reintentar" });
  await expect(retry).toBeFocused();

  await setPacking(page, "hold");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Cancelar" })).toBeVisible();
  // Como al pulsar «Descargar»: el foco sigue en el botón, no se cae al `body`.
  await expect(button(page)).toBeFocused();
});

test("R1: the accessible states of exporting, also at 360 px and 200 % text", async ({ page }) => {
  await atExport(page, FILES, `proyecto-${"muylargo".repeat(14)}`);
  await page.setViewportSize({ width: 360, height: 700 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await setPacking(page, "hold");
  await button(page).click();
  await expect(page.getByRole("progressbar")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(button(page)).toBeFocused();

  await setPacking(page, "break");
  await button(page).click();
  await expect(page.getByText("No se ha podido preparar el zip")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);

  await setPacking(page, "pass");
  await download(page, () => page.getByRole("button", { name: "Reintentar" }).click());
  await expect(page.getByText(/^Descargado: proyecto-/)).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);
});

test("R4: the text to copy by hand fits at 360 px and 200 % text", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "clipboard", { get: () => undefined });
  });
  await openHome(page);
  await openFolder(page, FILES);
  await analyzeToReference(page);
  await page.getByRole("main").getByRole("link", { name: "a.ts", exact: true }).click();
  await page.setViewportSize({ width: 360, height: 700 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await page.getByRole("button", { name: "Copiar en Markdown" }).click();
  await expect(page.getByRole("textbox", { name: /no ha dejado copiar/ })).toBeFocused();
  expect(await violations(page)).toEqual([]);
  expect(await overflow(page)).toBe(0);

  // Otra ficha no hereda ni el texto ni la confirmación.
  await page.getByRole("main").getByRole("link", { name: "sum", exact: true }).click();
  await expect(heading(page, "sum")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
});

for (const [folder, file] of [
  ["CON", "_CON-docs.zip|CON-docs.zip"],
  ["../x", "_x-docs.zip"],
  ["...", "proyecto-docs.zip"],
  // El WebKit de Linux cambia por `_` los espacios y las uniones del emoji: también vale.
  ["taller 👨‍👩‍👧", "taller[ _].*-docs.zip"],
  ["a\u202Egpj.exe", "a_gpj.exe-docs.zip"],
  [`${"l".repeat(300)}`, "l{100}-docs.zip"],
] as const) {
  test(`R2: the browser saves ${JSON.stringify(folder.slice(0, 20))} with a valid name`, async ({
    page,
  }, info) => {
    await atExport(page, FILES, folder);
    const zip = await download(page, () => button(page).click());
    info.annotations.push({ type: "name", description: zip.name });
    expect(zip.name).toMatch(new RegExp(`^(?:${file})$`));
    expect(brokenLinks(zip).broken).toEqual([]);
  });
}

test("R1: the screen counts the module pages that the zip really has", async ({ page }) => {
  await atExport(page, {
    ...FILES,
    "broken.ts": "export function (((( {{{{",
    "empty.ts": "",
    "a.test.ts": "it('x', () => {});\n",
  });
  const said = await page
    .getByRole("main")
    .getByText(/una por módulo/)
    .textContent();
  const zip = await download(page, () => button(page).click());
  const written = [...zip.pages.keys()].filter((name) => name.startsWith("modulos/")).length;
  expect(said).toContain(`${written} páginas`);
});

/**
 * Sin red de verdad: un servidor intermedio que se apaga. Sin `context.route`, que desactiva la
 * caché HTTP y haría fallar la carga del worker por algo que no pasa fuera de la prueba.
 */
base(
  "R11: offline, after cancelling, exporting works and the colors stay",
  async ({ browser, browserName }) => {
    const server = createServer((incoming, outgoing) => {
      const { method, url: path, headers } = incoming;
      const forwarded = httpRequest(
        { host: "localhost", port: 3100, method, path, headers },
        (real) => {
          outgoing.writeHead(real.statusCode ?? 500, real.headers);
          real.pipe(outgoing);
        },
      );
      incoming.pipe(forwarded);
    });
    const stop = () => {
      server.closeAllConnections();
      server.close();
    };
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    const context = await browser.newContext({ baseURL: `http://localhost:${port}` });
    try {
      const page = await context.newPage();
      await atExport(page);
      await page.waitForLoadState("networkidle");
      stop();

      await setPacking(page, "hold");
      await button(page).click();
      await page.getByRole("button", { name: "Cancelar" }).click();
      await setPacking(page, "pass");
      const zip = await download(page, () => button(page).click());
      expect(zip.pages.has("modulos/b.tsx.md")).toBe(true);

      await goToSection(page, "Referencia");
      await page.getByRole("main").getByRole("link", { name: "b.tsx", exact: true }).click();
      await page.getByRole("main").getByRole("link", { name: "Panel", exact: true }).click();
      await expect(heading(page, "Panel")).toBeVisible();
      // Límite anotado en la especificación: sin red, WebKit no sirve su copia de la gramática, y el
      // worker nuevo deja el código sin tonos. Lo demás funciona.
      if (browserName === "webkit") {
        await expect(page.locator(".annotated").first()).toBeVisible();
        return;
      }
      await page.locator(".annotated").first().scrollIntoViewIfNeeded();
      await expect(page.locator(".annotated-line .font-bold").first()).toBeVisible();
    } finally {
      await context.close();
      stop();
    }
  },
);

test("R11: offline, the colors of languages not visited yet", async ({ page, context }) => {
  await atExport(page);
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await goToSection(page, "Referencia");
  await page.getByRole("main").getByRole("link", { name: "c.js", exact: true }).click();
  await page.getByRole("main").getByRole("link", { name: "greet", exact: true }).click();
  await expect(heading(page, "greet")).toBeVisible();
  await page.locator(".annotated").first().scrollIntoViewIfNeeded();
  await expect(page.locator(".annotated-line .font-bold").first()).toBeVisible();
});
