/** Cobertura, guardado y buscador de la 1.11. */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { analyzeToReference, heading, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const SAVED = "Guardado en este navegador.";

async function sample(page: Page) {
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
}

async function savedSample(page: Page) {
  await sample(page);
  await expect(page.getByText(SAVED)).toBeVisible();
}

const list = (page: Page) => page.getByRole("region", { name: "Guardados en este navegador" });

/** Cambia algo de la base a mano, como lo dejaría otra versión. */
const tamper = (page: Page, change: "old" | "damaged") =>
  page.evaluate(
    (kind) =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open("glosa");
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const transaction = opening.result.transaction("contents", "readwrite");
          const cursor = transaction.objectStore("contents").openCursor();
          cursor.onsuccess = () => {
            const at = cursor.result;
            if (!at) return;
            const value = at.value;
            if (kind === "old") value.model.modelVersion = 0;
            else value.model.symbols = "<img src=x onerror=alert(1)>";
            at.update(value);
          };
          transaction.oncomplete = () => {
            opening.result.close();
            resolve();
          };
        };
      }),
    change,
  );

const axe = async (page: Page) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
};

test("R10 R16: keeps the project and the view after reloading", async ({ page, watch }) => {
  await savedSample(page);
  await page.getByRole("link", { name: "schedule.ts", exact: true }).first().click();
  await expect(heading(page, "schedule.ts")).toBeVisible();
  const url = page.url();
  expect(url).toMatch(/&proyecto=[0-9a-f-]{36}$/);

  await page.reload();
  await expect(heading(page, "schedule.ts")).toBeVisible();
  expect(page.url()).toBe(url);
  for (const requested of watch.requests) expect(requested).not.toContain("proyecto=");
  expect(await watch.violations()).toEqual([]);
});

test("R11 R14: lists, opens and deletes with confirmation", async ({ page }) => {
  await savedSample(page);
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  await openHome(page);

  const rows = list(page).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("taller");
  await rows
    .first()
    .getByRole("button", { name: /^Abrir / })
    .click();
  await expect(heading(page, "Referencia")).toBeVisible();
  await expect(page.getByRole("link", { name: "Revisión" })).toHaveCount(0);

  await openHome(page);
  await rows
    .first()
    .getByRole("button", { name: /^Borrar / })
    .click();
  await expect(page.getByRole("button", { name: "No borrar" })).toBeFocused();
  await expect(page.getByRole("group", { name: /^¿Borrar taller/ })).toBeVisible();
  await axe(page);
  await page.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(rows).toHaveCount(1);

  await page.getByRole("button", { name: "Borrar todos" }).click();
  await page.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(list(page).getByText("Todavía no hay ninguno.")).toBeVisible();
  const left = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const opening = indexedDB.open("glosa");
        opening.onsuccess = () => {
          const count = opening.result.transaction("contents").objectStore("contents").count();
          count.onsuccess = () => resolve(count.result);
        };
      }),
  );
  expect(left).toBe(0);
});

for (const [change, reason] of [
  ["old", "Es de otra versión de Glosa"],
  ["damaged", "Está dañado"],
] as const) {
  test(`R12: says that a saved project is ${change} and deletes it`, async ({ page }) => {
    await savedSample(page);
    await tamper(page, change);
    await page.reload();
    await expect(heading(page, "No se puede abrir este proyecto guardado")).toBeVisible();
    await expect(page.getByText(reason)).toBeVisible();
    await axe(page);
    await page.getByRole("button", { name: "Borrar", exact: true }).click();
    await expect(page.getByRole("button", { name: "No borrar" })).toBeFocused();
    await axe(page);
    await page.getByRole("button", { name: "Sí, borrar" }).click();
    await expect(heading(page, "No hay ningún proyecto abierto")).toBeVisible();
  });
}

test("R13: goes on when there is no room", async ({ page }) => {
  await page.addInitScript(() => {
    IDBObjectStore.prototype.add = () => {
      throw new DOMException("sin sitio", "QuotaExceededError");
    };
  });
  await sample(page);
  await expect(page.getByText("no queda sitio en el navegador")).toBeVisible();
  await expect(page.getByRole("link", { name: "schedule.ts", exact: true }).first()).toBeVisible();
  expect(page.url()).not.toContain("proyecto=");
});

test("R13: goes on without IndexedDB", async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException("bloqueada", "SecurityError");
    };
  });
  await openHome(page);
  await expect(list(page).getByText("no deja ver ni guardar")).toBeVisible();
  await openSample(page);
  await analyzeToReference(page);
  await expect(page.getByText("el navegador no lo permite")).toBeVisible();
});

test("R15: deleting in another tab does not break this one", async ({ page, context }) => {
  await savedSample(page);
  const other = await context.newPage();
  await openHome(other);
  await other.getByRole("button", { name: "Borrar todos" }).click();
  await other.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(list(other).getByText("Todavía no hay ninguno.")).toBeVisible();

  await page.getByRole("link", { name: "schedule.ts", exact: true }).first().click();
  await expect(heading(page, "schedule.ts")).toBeVisible();
  // Una versión nueva de la base no se queda esperando a las pestañas abiertas.
  const upgraded = await other.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const opening = indexedDB.open("glosa", 2);
        opening.onblocked = () => resolve("blocked");
        opening.onsuccess = () => resolve("upgraded");
      }),
  );
  expect(upgraded).toBe("upgraded");
  await page.reload();
  await expect(heading(page, "No se puede abrir este proyecto guardado")).toBeVisible();
});

test("says that a project is no longer saved", async ({ page }) => {
  await page.goto("/proyecto#vista=referencia&proyecto=0f8fad5b-d9cb-469f-a165-70867728950e");
  await expect(heading(page, "Este proyecto ya no está guardado")).toBeVisible();
  await expect(page.getByRole("link", { name: "Volver al inicio" })).toBeVisible();
  await axe(page);
});

test("R1 R4 R6: searches with the keyboard without anything leaving", async ({ page, watch }) => {
  await savedSample(page);
  const button = page.getByRole("button", { name: "Buscar" });
  await button.focus();
  await page.keyboard.press("Control+k");
  const field = page.getByRole("combobox");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(button).toBeFocused();

  await page.keyboard.press("/");
  await expect(field).toBeFocused();
  const before = watch.requests.length;
  const url = page.url();
  await field.fill("findNextSlot");
  await expect(page.getByRole("option").first()).toContainText("findNextSlot");
  expect(page.url()).toBe(url);
  await axe(page);
  await field.press("Enter");
  await expect(heading(page, "findNextSlot")).toBeFocused();
  for (const requested of watch.requests.slice(before)) {
    expect(requested.toLowerCase()).not.toContain("findnextslot");
  }
  expect(await watch.violations()).toEqual([]);
});

test("R7 R17: shows the coverage, and everything fits at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await savedSample(page);
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
  await page.evaluate(() => {
    const project = window.location.hash.split("&proyecto=")[1];
    window.location.hash = `vista=cobertura&proyecto=${project}`;
  });
  await expect(heading(page, "Cobertura")).toBeVisible();
  await expect(page.getByText(/% documentado: \d+ de \d+\./)).toBeVisible();
  await page.getByRole("button", { name: "Hecho" }).click();
  await expect(page.getByRole("columnheader", { name: "Hecho" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  expect(await fits()).toBe(true);
  await axe(page);

  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("combobox").fill("slot");
  await expect(page.getByRole("option").first()).toBeVisible();
  expect(await fits()).toBe(true);
  await page.getByRole("button", { name: "Cerrar" }).click();

  await openHome(page);
  await expect(list(page).getByRole("listitem")).toHaveCount(1);
  expect(await fits()).toBe(true);
  await axe(page);
});
