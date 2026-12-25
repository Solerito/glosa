/** El editor de README (2.3) en sus límites: pestañas, fallos al guardar y textos enormes. */
import type { Page } from "@playwright/test";
import { analyzeToReference, goToSection, heading, openBare, openFolder, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const field = (page: Page, name: string) =>
  page.getByRole("textbox", { name: `Markdown de ${name}` });
const saved = (page: Page) => page.getByText("Borrador guardado.");

async function openReadme(page: Page) {
  await goToSection(page, "README");
  await expect(heading(page, "README")).toBeVisible();
  await expect(section(page, "Instalación")).toBeVisible();
}

async function sampleReadme(page: Page) {
  await openHome(page);
  await openBare(page);
  await analyzeToReference(page);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await openReadme(page);
}

async function rewrite(page: Page, name: string, text: string) {
  await button(page, `Editar ${name}`).click();
  await field(page, name).fill(text);
}

/** Todos los borradores guardados, leídos desde cualquier página de la web. */
const drafts = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<unknown[]>((resolve) => {
        const opening = indexedDB.open("glosa");
        opening.onsuccess = () => {
          const all = opening.result.transaction("drafts").objectStore("drafts").getAll();
          all.onsuccess = () => {
            opening.result.close();
            resolve(all.result);
          };
        };
      }),
  );

const putDraft = (page: Page, draft: unknown) =>
  page.evaluate(
    (value) =>
      new Promise<void>((resolve) => {
        const opening = indexedDB.open("glosa");
        opening.onsuccess = () => {
          const transaction = opening.result.transaction("drafts", "readwrite");
          const store = transaction.objectStore("drafts");
          const keys = store.getAllKeys();
          keys.onsuccess = () => store.put(value, keys.result[0] as IDBValidKey);
          transaction.oncomplete = () => {
            opening.result.close();
            resolve();
          };
        };
      }),
    draft,
  );

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("R10 R12 R14: hostile text as the first block of a section, in a real browser", async ({
  page,
  watch,
}) => {
  await sampleReadme(page);
  const uso = section(page, "Uso");
  const view = uso.locator("[data-markdown]");
  await button(page, "Editar Uso").click();
  const before = watch.requests.length;
  const hostile = [
    "<img src=x onerror=alert(1)>",
    "<script>alert(1)</script>",
    "![a](https://evil.test/a.png)",
    "[a](javascript:alert(1))",
    "[a](//evil.test)",
    "[a](\\\\evil.test)",
    "[a](https:src/a.ts)",
    "[a](&Tab;javascript:x)",
    "<https://ok.test/a>",
    "[r]\n\n[r]: LICENSE",
    "| a |\n|:-:|\n| [t](src/a.ts) |",
    "## Primero",
  ];
  for (const source of hostile) {
    await field(page, "Uso").fill(source);
    await button(page, "Ver Uso").click();
    await expect(view.locator(":scope > *").first(), source).toBeAttached();
    const bad = await view.evaluate((node) =>
      [...node.querySelectorAll("*")].flatMap((element) => [
        ...(element.matches("img, script, style, iframe, form, input") ? [element.tagName] : []),
        ...[...element.attributes]
          .filter(({ name }) => /^(on|style$|id$|src)/.test(name))
          .map(({ name }) => name),
        ...(element.matches("a") &&
        !/^(https?:\/\/|mailto:|#)/.test(element.getAttribute("href") ?? "")
          ? [`href ${element.getAttribute("href")}`]
          : []),
      ]),
    );
    expect(bad, source).toEqual([]);
    await button(page, "Editar Uso").click();
  }
  // El primer bloque conserva su etiqueta.
  await button(page, "Ver Uso").click();
  await expect(view.locator(":scope > h3")).toHaveText("Primero");

  // Tabla y código anchos se desplazan dentro de su bloque, también a 360 px.
  await button(page, "Editar Uso").click();
  const wide = "x".repeat(400);
  await field(page, "Uso").fill(
    `| a | b |\n|-|-|\n| ${wide} | ${wide} |\n\n\`\`\`\n${wide}\n\`\`\`\n\n${wide}`,
  );
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await button(page, "Ver Uso").click();
  await expect(view.locator("table")).toBeVisible();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  // Los trozos de JavaScript de la propia web se cargan aparte y, en una máquina lenta, llegan tarde.
  const own = `${new URL(page.url()).origin}/_next/static/chunks/`;
  expect(watch.requests.slice(before).filter((url) => !url.startsWith(own))).toEqual([]);
  expect(await watch.violations()).toEqual([]);
});

test("R11: a # link reaches a heading that carries a link", async ({ page }) => {
  await sampleReadme(page);
  await rewrite(page, "Uso", "[ir](#licencia)\n\n## [Licencia](LICENSE)");
  await button(page, "Ver Uso").click();
  const uso = section(page, "Uso");
  await uso.getByRole("link", { name: "ir" }).click();
  await expect(uso.getByRole("heading", { name: /^Licencia/ })).toBeFocused();
});

test("R19: with two tabs the last one to write wins, without errors", async ({ page, context }) => {
  const errors: string[] = [];
  await sampleReadme(page);
  const other = await context.newPage();
  for (const tab of [page, other]) tab.on("pageerror", (error) => errors.push(error.message));
  await other.goto(page.url());
  await expect(section(other, "Instalación")).toBeVisible();

  await rewrite(page, "Uso", "de la primera");
  await expect(saved(page)).toBeVisible();
  await rewrite(other, "Uso", "de la segunda");
  await expect(saved(other)).toBeVisible();
  await page.reload();
  await expect(section(page, "Uso").getByText("de la segunda")).toBeVisible();
  expect(errors).toEqual([]);
});

test("R17: a project deleted in another tab leaves no draft, even when this one closes", async ({
  page,
  context,
}) => {
  await sampleReadme(page);
  await rewrite(page, "Uso", "antes de borrar");
  await expect(saved(page)).toBeVisible();

  const other = await context.newPage();
  await other.goto("/");
  await button(other, "Borrar todos").click();
  await button(other, "Sí, borrar").click();
  await expect(other.getByText("Todavía no hay ninguno.")).toBeVisible();

  await field(page, "Uso").fill("después de borrar");
  await expect(page.getByRole("alert").filter({ hasText: /guardar|se guarda/ })).toBeVisible();
  expect(await drafts(other)).toEqual([]);

  // Cerrar la pestaña con el cambio aún sin guardar.
  await page.goto("/no-existe");
  await expect.poll(() => drafts(other)).toEqual([]);
});

test("R19: without room it says so, keeps the text and saves at the next change", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const commit = IDBTransaction.prototype.commit;
    IDBTransaction.prototype.commit = function () {
      if ("full" in window && this.objectStoreNames.contains("drafts")) this.abort();
      else commit.call(this);
    };
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await sampleReadme(page);
  await page.evaluate(() => Object.assign(window, { full: true }));
  await rewrite(page, "Uso", "sin sitio");
  await expect(page.getByRole("alert").filter({ hasText: /guardar|se guarda/ })).toBeVisible();
  await expect(saved(page)).toHaveCount(0);
  await goToSection(page, "Cobertura");
  await goToSection(page, "README");
  await expect(field(page, "Uso")).toHaveValue("sin sitio");

  await page.evaluate(() => Reflect.deleteProperty(window, "full"));
  await field(page, "Uso").fill("ya hay sitio");
  await expect(saved(page)).toBeVisible();
  expect(await drafts(page)).toMatchObject([{ texts: { usage: "ya hay sitio" } }]);
  expect(errors).toEqual([]);
});

for (const [kind, stored] of [
  ["damaged", { version: 1, template: "complete", sections: "todo", texts: {} }],
  ["of another version", { version: 3, template: "complete", sections: ["usage"], texts: {} }],
] as const) {
  test(`R18: a draft ${kind} is told, and stays until there is a change`, async ({ page }) => {
    await sampleReadme(page);
    await button(page, "Quitar Licencia").click();
    await expect(saved(page)).toBeVisible();
    await putDraft(page, stored);

    await page.reload();
    await expect(page.getByText("El borrador guardado no se entiende")).toBeVisible();
    await expect(section(page, "Licencia")).toBeVisible();
    await goToSection(page, "Cobertura");
    await goToSection(page, "README");
    await expect(section(page, "Licencia")).toBeVisible();
    await page.reload();
    await expect(page.getByText("El borrador guardado no se entiende")).toBeVisible();
    expect(await drafts(page)).toEqual([stored]);

    await button(page, "Quitar Licencia").click();
    await expect(saved(page)).toBeVisible();
    expect(await drafts(page)).toMatchObject([{ version: 2, template: "complete" }]);
  });
}

test("R15 R19: huge texts keep the field usable and past a million are not stored", async ({
  page,
}) => {
  await sampleReadme(page);
  await rewrite(page, "Uso", "palabra ".repeat(25_000));
  await expect(saved(page)).toBeVisible();
  await field(page, "Uso").press("Control+End");
  await field(page, "Uso").pressSequentially("fin escrito", { timeout: 30_000 });
  await expect(field(page, "Uso")).toHaveValue(/fin escrito$/);
  await expect(saved(page)).toBeVisible();
  await button(page, "Ver Uso").click();
  await expect(section(page, "Uso").getByText(/fin escrito$/)).toBeVisible();

  await rewrite(page, "Licencia", "y".repeat(850_000));
  await expect(page.getByRole("alert").filter({ hasText: /guardar|se guarda/ })).toBeVisible();
  await expect(field(page, "Licencia")).toHaveValue(/^y/);
  // Lo guardado se queda en lo último que cabía.
  const [stored] = (await drafts(page)) as { texts: Record<string, string> }[];
  expect(Object.keys(stored?.texts ?? {})).toEqual(["usage"]);
  await field(page, "Licencia").fill("corta");
  await expect(saved(page)).toBeVisible();
});

test("R16 R11: each project keeps its draft, also going back and forward", async ({ page }) => {
  await sampleReadme(page);
  await rewrite(page, "Uso", "del ejemplo");
  const sample = new URL(page.url()).hash;

  // Otro proyecto, sin esperar a que el primero diga que está guardado.
  await openHome(page);
  await openFolder(page, { "index.ts": "export const a = 1;\n" });
  await analyzeToReference(page);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await openReadme(page);
  await expect(page.getByText("del ejemplo")).toHaveCount(0);
  await rewrite(page, "Uso", "de la carpeta");
  await expect(saved(page)).toBeVisible();
  await goToSection(page, "Cobertura");
  await page.goBack();
  await expect(field(page, "Uso")).toHaveValue("de la carpeta");
  await page.goForward();
  await expect(heading(page, "Cobertura")).toBeVisible();
  await page.goBack();
  const folder = new URL(page.url()).hash;

  // En el mismo documento, de un guardado a otro y vuelta. Tras recargar: con un análisis recién
  // hecho delante, un enlace a otro guardado no lo sustituye (1.11).
  await page.reload();
  await expect(page.getByText("de la carpeta")).toBeVisible();
  const to = (hash: string) =>
    page.evaluate((value) => {
      location.hash = value;
    }, hash);
  await to(sample);
  await expect(section(page, "Uso").getByText("del ejemplo")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("de la carpeta")).toBeVisible();
  await to(sample);
  await expect(section(page, "Uso").getByText("del ejemplo")).toBeVisible();
  await to(folder);
  await expect(page.getByText("de la carpeta")).toBeVisible();
  const texts = (await drafts(page)) as { texts: { usage: string } }[];
  expect(texts.map((draft) => draft.texts.usage).sort()).toEqual(["de la carpeta", "del ejemplo"]);
});
