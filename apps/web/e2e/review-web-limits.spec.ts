/** Límites de los arreglos de navegación y estado del repaso (3.9). El número es el del fallo. */
import type { Page } from "@playwright/test";
import { analyzeToReference, goToSection, heading, openFolder, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const SAVED = "Guardado en este navegador.";
const REMOVED = /se ha borrado en otra pestaña/;

const files = { "alfa.ts": "export const alfa = 1;\n" };

const toHome = async (page: Page) => {
  await page.getByRole("link", { name: "Glosa", exact: true }).click();
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeEnabled();
};

const projectId = (page: Page) =>
  new URLSearchParams(new URL(page.url()).hash.slice(1)).get("proyecto") as string;

test("121: deleting an older analysis in another tab does not say this one is gone", async ({
  page,
  context,
}) => {
  // La descarga falla: el proyecto de antes vuelve.
  let asked = 0;
  await page.route("**/api/repo**", (route) => {
    asked += 1;
    return route.fulfill({
      status: 404,
      contentType: "application/json",
      body: '{"code":"not-found"}',
    });
  });
  await openHome(page);
  await openFolder(page, files, "viejo");
  await analyzeToReference(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  const first = projectId(page);
  await toHome(page);
  await page.getByRole("textbox").first().fill("https://github.com/nadie/nada/tree/rama");
  // La rama la pone React desde la dirección: con ella puesta, Intro ya envía lo escrito.
  await expect(page.getByRole("textbox").nth(1)).toHaveValue("rama");
  await page.getByRole("textbox").first().press("Enter");
  await expect.poll(() => asked).toBe(1);
  await expect(page.getByRole("button", { name: "Abrir repositorio" })).toBeEnabled();

  // Se analiza otra vez: es otro guardado.
  await page.goBack();
  await expect(heading(page, "Referencia")).toBeVisible();
  await goToSection(page, "Revisión");
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  await expect(heading(page, "Referencia")).toBeVisible();
  await expect.poll(() => projectId(page)).not.toBe(first);
  await expect(page.getByText(SAVED)).toBeVisible();

  // Para saber cuándo ha llegado el aviso a esta pestaña.
  await page.evaluate(() => {
    new BroadcastChannel("glosa").onmessage = () => {
      (window as { glosaHeard?: boolean }).glosaHeard = true;
    };
  });
  const other = await context.newPage();
  await openHome(other);
  const remove = other.getByRole("button", { name: /^Borrar (?!todos)/ });
  await expect(remove).toHaveCount(2);
  // La lista va de más reciente a más antiguo.
  await remove.last().click();
  await other.getByRole("button", { name: /^Sí/ }).click();
  await expect(remove).toHaveCount(1);

  await expect
    .poll(() => page.evaluate(() => (window as { glosaHeard?: boolean }).glosaHeard))
    .toBe(true);
  await goToSection(page, "Resumen");
  await expect(heading(page, "Resumen")).toBeVisible();
  await expect(page.getByText(REMOVED)).toHaveCount(0);
  await expect(page.getByText(SAVED)).toBeVisible();
});

test("71: forty quick changes of section keep the page alive", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openHome(page);
  await openFolder(page, files, "uno");
  await analyzeToReference(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  // Desde dentro de la página, para que sean seguidas. Cada una espera a su dirección.
  const done = await page.evaluate(async () => {
    let changes = 0;
    for (let at = 0; at < 40; at++) {
      const view = at % 2 ? "cobertura" : "resumen";
      const link = document.querySelector<HTMLAnchorElement>(`header a[href^="#vista=${view}"]`);
      if (!link) break;
      link.click();
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
      if (!location.hash.startsWith(`#vista=${view}`)) break;
      changes += 1;
    }
    return changes;
  });
  expect(errors).toEqual([]);
  expect(done).toBe(40);
  await expect(heading(page, "Cobertura")).toBeVisible();
});

/** Retrasa el final de las transacciones mientras `window.glosaDelay` diga. */
const slowDatabase = (page: Page) =>
  page.addInitScript(() => {
    const add = IDBTransaction.prototype.addEventListener;
    IDBTransaction.prototype.addEventListener = function (
      this: IDBTransaction,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      const delay = (window as { glosaDelay?: number }).glosaDelay ?? 0;
      const late =
        delay && type === "complete" && typeof listener === "function"
          ? (event: Event) => setTimeout(() => listener.call(this, event), delay)
          : listener;
      return add.call(this, type, late, options);
    } as typeof add;
  });

const delay = (page: Page, ms: number) =>
  page.evaluate((value) => {
    (window as { glosaDelay?: number }).glosaDelay = value;
  }, ms);

async function write(page: Page, text: string) {
  await goToSection(page, "README");
  await page
    .getByRole("button", { name: /^Editar / })
    .first()
    .click();
  await page.getByRole("textbox").first().fill(text);
}

test("160: two projects saving at once keep what was written in each", async ({ page }) => {
  await slowDatabase(page);
  await openHome(page);
  for (const name of ["uno", "dos"]) {
    await openFolder(page, files, name);
    await delay(page, 6000);
    await analyzeToReference(page);
    await write(page, `Escrito en ${name}`);
    await expect(page.getByText(SAVED)).toHaveCount(0);
    await toHome(page);
  }
  await delay(page, 0);
  // Los dos textos se escriben al acabar cada guardado: hasta entonces no hay nada que reabrir.
  const drafts = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const opening = indexedDB.open("glosa");
          opening.onsuccess = () => {
            const count = opening.result.transaction("drafts").objectStore("drafts").count();
            count.onsuccess = () => {
              opening.result.close();
              resolve(count.result);
            };
          };
        }),
    );
  await expect.poll(drafts, { timeout: 15_000 }).toBe(2);
  for (const name of ["uno", "dos"]) {
    const open = page.getByRole("button", { name: `Abrir ${name}`, exact: true });
    await expect(open).toBeVisible({ timeout: 15_000 });
  }
  for (const name of ["uno", "dos"]) {
    await page.getByRole("button", { name: `Abrir ${name}`, exact: true }).click();
    await expect(heading(page, "Referencia")).toBeVisible();
    await goToSection(page, "README");
    await expect(page.getByText(`Escrito en ${name}`)).toBeVisible();
    await toHome(page);
  }
});

test("64: back and forward in a hurry end in the project the address says", async ({ page }) => {
  await openHome(page);
  const names = new Map<string, string>();
  for (const name of ["uno", "dos"]) {
    await openFolder(page, { [`${name}.ts`]: "export const a = 1;\n" }, name);
    await analyzeToReference(page);
    await expect(page.getByText(SAVED)).toBeVisible();
    names.set(projectId(page), name);
    await toHome(page);
  }
  await page.getByRole("button", { name: "Abrir uno", exact: true }).click();
  await expect(heading(page, "Referencia")).toBeVisible();

  /** La dirección entera: dos entradas del mismo proyecto no son el mismo destino. */
  const address = () => {
    const { pathname, hash } = new URL(page.url());
    return `${pathname}${hash}`;
  };
  // Se recorre una vez, despacio, para saber adónde lleva cada salto.
  const move = (step: number) =>
    page.evaluate(
      (by) =>
        new Promise<boolean>((resolve) => {
          const stuck = setTimeout(() => resolve(false), 2000);
          addEventListener(
            "popstate",
            () => {
              clearTimeout(stuck);
              resolve(true);
            },
            { once: true },
          );
          history.go(by);
        }),
      step,
    );
  // Los saltos de abajo llegan como mucho seis entradas atrás: más allá puede haber otro documento.
  const BACK = 6;
  const entries = [address()];
  for (let step = 0; step < BACK; step++) {
    expect(await move(-1)).toBe(true);
    entries.unshift(address());
  }
  for (let step = 0; step < BACK; step++) expect(await move(1)).toBe(true);
  let at = BACK;
  expect(address()).toBe(entries[at]);

  for (const steps of [-2, -4, 2, -1, 3]) {
    await page.evaluate(async (count) => {
      for (let step = 0; step < Math.abs(count); step++) {
        history.go(Math.sign(count));
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }, steps);
    // `history.go` no espera: primero, a que la dirección sea la de destino.
    at += steps;
    await expect.poll(address).toBe(entries[at]);
    // La portada no tiene dirección de proyecto: allí no hay nada que comparar.
    await expect
      .poll(async () => {
        const { pathname } = new URL(page.url());
        const name = names.get(projectId(page));
        if (pathname !== "/proyecto" || !name) return "nada que comparar";
        return (await page.locator("#contenido").getByText(`${name}.ts`).count()) > 0
          ? "coincide"
          : `no coincide con ${name}`;
      })
      .toMatch(/^(coincide|nada que comparar)$/);
  }
});
