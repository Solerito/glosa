/** Límites de la privacidad y de «Borrar todo» (R6 y R7 de la 1.12). */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { analyzeToReference, goToSection, heading, openFolder, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const FILES = { "a.ts": "export function sum() {\n  return 1;\n}\n" };
const SAVED = "Guardado en este navegador.";
const erase = (page: Page) => page.getByRole("button", { name: "Borrar todo" });

async function eraseAll(page: Page) {
  await erase(page).click();
  await page.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(page.getByText(/no hay nada que borrar/)).toBeVisible();
}

async function savedProject(page: Page, name?: string) {
  await openHome(page);
  await openFolder(page, FILES, name);
  await analyzeToReference(page);
  await expect(page.getByText(SAVED)).toBeVisible();
}

/** Lo que queda en cualquier almacén del navegador. */
const leftovers = (page: Page) =>
  page.evaluate(async () => {
    const records: Record<string, number> = {};
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const open = indexedDB.open(name as string);
        open.onsuccess = () => resolve(open.result);
      });
      for (const store of db.objectStoreNames) {
        records[`${name}/${store}`] = await new Promise<number>((resolve) => {
          const count = db.transaction(store).objectStore(store).count();
          count.onsuccess = () => resolve(count.result);
        });
      }
      db.close();
    }
    return {
      records,
      local: localStorage.length,
      session: Object.keys(sessionStorage),
      cookies: document.cookie,
      caches: await caches.keys(),
    };
  });

test("R7: after deleting everything, nothing is left in any storage", async ({ page }) => {
  await savedProject(page, "uno");
  await savedProject(page, "dos");
  // Una ficha dañada y un contenido sin ficha.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open("glosa");
        open.onsuccess = () => {
          const tx = open.result.transaction(["projects", "contents"], "readwrite");
          tx.objectStore("projects").add({ id: "rota", savedAt: "ayer" });
          tx.objectStore("contents").add({ secreto: 1 }, "huerfano");
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  await goToSection(page, "Privacidad");
  await expect(page.getByText("Hay 3 proyectos guardados en este navegador.")).toBeVisible();
  await eraseAll(page);
  const left = await leftovers(page);
  expect(left.records).toEqual({ "glosa/contents": 0, "glosa/drafts": 0, "glosa/projects": 0 });
  expect([left.local, left.cookies, left.caches]).toEqual([0, "", []]);
  // Lo que Next pueda dejar no es del proyecto.
  expect(left.session.join()).not.toMatch(/uno|dos|sum|glosa/i);
});

const PROMISE =
  "Un proyecto recién analizado seguirá a la vista hasta que cierres o recargues la pestaña; uno recuperado de lo guardado se cierra.";

test("R7: what it promises about an open project, analyzed or reopened", async ({ page }) => {
  const back = page.getByRole("link", { name: "Volver al proyecto" });
  // Recién analizado: sigue a la vista.
  await savedProject(page);
  await goToSection(page, "Privacidad");
  await expect(page.getByText(PROMISE)).toBeVisible();
  await eraseAll(page);
  await back.click();
  await expect(heading(page, "Referencia")).toBeVisible();

  // Recuperado de lo guardado, aquí al recargar: se cierra.
  await savedProject(page);
  await page.reload();
  await expect(heading(page, "Referencia")).toBeVisible();
  await goToSection(page, "Privacidad");
  await expect(page.getByText(PROMISE)).toBeVisible();
  await expect(back).toBeVisible();
  await eraseAll(page);
  await expect(back).toHaveCount(0);
});

/** El análisis no sale hasta llamar a `window.release()`: así se guarda con otra página a la vista. */
const holdAnalysis = (page: Page) =>
  page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, message: { type: string }) {
      if (message.type !== "analyze") return post.call(this, message);
      Object.assign(window, { release: () => post.call(this, message) });
    } as typeof post;
  });
const release = (page: Page) =>
  page.evaluate(() => (window as unknown as { release: () => void }).release());

test("R7: counts a project that finishes saving while the page is open", async ({ page }) => {
  await holdAnalysis(page);
  await openHome(page);
  await openFolder(page, FILES);
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  await goToSection(page, "Privacidad");
  await expect(page.getByText(/no hay nada que borrar/)).toBeVisible();

  await release(page);
  await expect.poll(async () => (await leftovers(page)).records["glosa/projects"]).toBe(1);
  await expect(page.getByText("Hay 1 proyecto guardado en este navegador.")).toBeVisible();
  await expect(erase(page)).toBeEnabled();
});

test("R7: the home list notices a project that finishes saving while it is up", async ({
  page,
}) => {
  await holdAnalysis(page);
  await openHome(page);
  await openFolder(page, FILES, "tarde");
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  // A la portada sin recargar, con el análisis todavía en marcha.
  await page.goBack();
  await expect(page.getByText("Todavía no hay ninguno.")).toBeVisible();

  await release(page);
  await expect(page.getByRole("button", { name: "Abrir tarde" })).toBeVisible();
});

test("R7: deleting from another tab leaves nothing, and the first one notices", async ({
  page,
  context,
}) => {
  await savedProject(page);
  const other = await context.newPage();
  await other.goto("/privacidad");
  await expect(other.getByText("Hay 1 proyecto guardado en este navegador.")).toBeVisible();
  await eraseAll(other);
  expect((await leftovers(other)).records).toEqual({
    "glosa/contents": 0,
    "glosa/drafts": 0,
    "glosa/projects": 0,
  });

  await page.bringToFront();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Referencia");
  expect((await leftovers(page)).records).toEqual({
    "glosa/contents": 0,
    "glosa/drafts": 0,
    "glosa/projects": 0,
  });
});

test("R7: the confirmation is accessible at 360 px and 200 % text", async ({ page }) => {
  await savedProject(page);
  await goToSection(page, "Privacidad");
  // Next deja el título vacío un instante al cambiar de página, y axe lo daría por un fallo.
  await expect(page).toHaveTitle("Privacidad · Glosa");
  await page.setViewportSize({ width: 360, height: 700 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  const check = async () => {
    expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
  };
  await check();
  await erase(page).click();
  await expect(page.getByRole("button", { name: "No borrar" })).toBeFocused();
  await check();
  await page.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(page.getByRole("heading", { name: "Borrar lo guardado" })).toBeFocused();
  await check();
});
