/** Límites del guardado y del buscador de la 1.11. */
import type { Page } from "@playwright/test";
import { analyzeToReference, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const SAVED = "Guardado en este navegador.";
const list = (page: Page) => page.getByRole("region", { name: "Guardados en este navegador" });

async function sample(page: Page) {
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
}

/** Cuántas entradas tiene cada almacén. */
const counts = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const opening = indexedDB.open("glosa");
        opening.onsuccess = () => {
          const transaction = opening.result.transaction(["projects", "contents"]);
          const a = transaction.objectStore("projects").count();
          const b = transaction.objectStore("contents").count();
          transaction.oncomplete = () => {
            opening.result.close();
            resolve([a.result, b.result]);
          };
        };
      }),
  );

test("R10: a failure writing the content leaves no half saved project", async ({ page }) => {
  await page.addInitScript(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (value: unknown, key?: IDBValidKey) {
      // Como un clonado que no cabe en memoria: falla al pedirlo, no al confirmar.
      if (this.name === "contents") throw new DOMException("no cabe", "DataCloneError");
      return add.call(this, value, key);
    };
  });
  await sample(page);
  await expect(page.getByText("el navegador no lo permite")).toBeVisible();
  expect(await counts(page)).toEqual([0, 0]);
});

test("R10: reloading while saving leaves it whole or not at all", async ({ page }) => {
  await sample(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    /^(Referencia|Este proyecto ya no está guardado)$/,
  );
  const [meta, contents] = await counts(page);
  expect(meta).toBe(contents);
});

test("R12: a damaged date in the list does not take the home page down", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await sample(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const opening = indexedDB.open("glosa");
        opening.onsuccess = () => {
          const transaction = opening.result.transaction("projects", "readwrite");
          const store = transaction.objectStore("projects");
          store.getAll().onsuccess = (event) => {
            const [first] = (event.target as IDBRequest).result;
            store.put({ ...first, savedAt: 1e20 });
          };
          transaction.oncomplete = () => {
            opening.result.close();
            resolve();
          };
        };
      }),
  );
  await openHome(page);
  await expect(list(page).getByRole("listitem")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("R12: a damaged entry can be deleted and the others stay", async ({ page }) => {
  await sample(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const opening = indexedDB.open("glosa");
        opening.onsuccess = () => {
          const transaction = opening.result.transaction("projects", "readwrite");
          transaction.objectStore("projects").put({ id: "roto", name: { toString: 1 } });
          transaction.oncomplete = () => {
            opening.result.close();
            resolve();
          };
        };
      }),
  );
  await openHome(page);
  const rows = list(page).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await rows
    .last()
    .getByRole("button", { name: /^Borrar / })
    .click();
  await page.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("taller");
});

test("R15: deleting the open project here, then going back, does not break", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await sample(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  await page.getByRole("link", { name: "Glosa" }).first().click();
  await list(page).getByRole("button", { name: "Borrar todos" }).click();
  await page.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(list(page).getByText("Todavía no hay ninguno.")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});

test("R16: a hostile identifier in the fragment opens nothing", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const id of ["__proto__", "%3Cimg%20src%3Dx%3E", "a".repeat(9000), "constructor"]) {
    await page.goto(`/proyecto#vista=referencia&proyecto=${id}`);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "No hay ningún proyecto abierto",
    );
  }
  expect(errors).toEqual([]);
});

test("R4 R6: hostile queries and the keyboard, with nothing kept", async ({ page, watch }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await sample(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  await page.keyboard.press("Control+k");
  const field = page.getByRole("combobox");
  for (const query of [" ", "__proto__", ".*(", "a".repeat(5000), "👩‍👩‍👧"]) {
    await field.fill(query);
    await expect(field).toHaveValue(query);
  }
  await field.fill("e");
  const options = page.getByRole("option");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await field.press("ArrowUp");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await field.press("ArrowDown");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(() => {
        const at = document.activeElement;
        return at === document.body || !!at?.closest("dialog");
      }),
    ).toBe(true);
  }
  await field.fill("zanahoriasecreta");
  const kept = await page.evaluate(async () => {
    const stored = await new Promise<string>((resolve) => {
      const opening = indexedDB.open("glosa");
      opening.onsuccess = () => {
        const transaction = opening.result.transaction(["projects", "contents"]);
        const a = transaction.objectStore("projects").getAll();
        const b = transaction.objectStore("contents").getAll();
        transaction.oncomplete = () => resolve(JSON.stringify([a.result, b.result]));
      };
    });
    return [stored, JSON.stringify(localStorage), JSON.stringify(sessionStorage), location.href]
      .join(" ")
      .concat(document.cookie);
  });
  expect(kept).not.toContain("zanahoriasecreta");
  expect(watch.requests.join(" ")).not.toContain("zanahoriasecreta");
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  expect(errors).toEqual([]);
});
