/** El recorrido del editor de README (2.3). */
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { analyzeToReference, goToSection, heading, openBare, openFolder, openHome } from "./app.ts";
import { expect, settled, test } from "./fixtures.ts";

const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const names = (page: Page) => page.locator("[data-section] h2[id]").allTextContents();

async function openReadme(page: Page) {
  await goToSection(page, "README");
  await expect(heading(page, "README")).toBeVisible();
  await expect(section(page, "Instalación")).toBeVisible();
  await expect(page.locator("[data-markdown] > *").first()).toBeVisible();
}

async function axe(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
}

test("R1 R4 R15 R16 R20 R22: edits, keeps the draft and hands over the same text", async ({
  page,
  context,
  watch,
  browserName,
}) => {
  await openHome(page);
  await openBare(page);
  await analyzeToReference(page);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await openReadme(page);
  await axe(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 0,
  );

  await button(page, "Bajar Instalación").focus();
  await page.keyboard.press("Enter");
  const moved = await names(page);
  await expect(button(page, "Bajar Instalación")).toBeFocused();

  await button(page, "Editar Título y descripción").focus();
  await page.keyboard.press("Enter");
  const field = page.getByRole("textbox", { name: "Markdown de Título y descripción" });
  await field.fill("# Mi taller\n\nTexto propio.");
  // Sin esperar al segundo: recargar oculta la página y guarda.
  await page.reload();
  await expect(heading(page, "README")).toBeVisible();
  await expect(section(page, "Título y descripción").getByText("Texto propio.")).toBeVisible();
  expect(await names(page)).toEqual(moved);
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  await axe(page);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "Descargar README.md").click(),
  ]);
  const text = await readFile((await download.path()) as string, "utf8");
  expect(download.suggestedFilename()).toBe("README.md");
  expect(text.startsWith("# Mi taller\n\nTexto propio.\n\n## ")).toBe(true);
  expect(text.endsWith("\n")).toBe(true);
  expect(text).not.toContain("\r");

  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await button(page, "Copiar").click();
    await expect(page.getByText("Copiado en Markdown.")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    // El portapapeles de Windows devuelve los saltos con `\r`.
    expect(copied.replaceAll("\r\n", "\n")).toBe(text);
  }

  // Sin red, con el proyecto ya abierto.
  await settled(page);
  await context.setOffline(true);
  await goToSection(page, "Cobertura");
  await goToSection(page, "README");
  await expect(section(page, "Título y descripción").getByText("Texto propio.")).toBeVisible();
  await context.setOffline(false);

  expect(watch.requests.filter((url) => !url.startsWith("http://localhost:3100/"))).toEqual(
    watch.requests.filter((url) => url.startsWith("blob:")),
  );
  expect(await watch.violations()).toEqual([]);
});

test("R22: shows the README for the first time without a network", async ({ page, context }) => {
  await openHome(page);
  await openBare(page);
  await analyzeToReference(page);
  await settled(page);
  await context.setOffline(true);
  await openReadme(page);
  await expect(page.getByText("Borrador guardado.")).toHaveCount(0);
  await button(page, "Quitar Licencia").click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  await context.setOffline(false);
});

test("R8 R11 R12 R13: previews a hostile text without asking for anything", async ({
  page,
  watch,
}) => {
  await openHome(page);
  await openFolder(page, {
    "index.ts": "export const a = 1;\n",
    "README.md": "# Antes\n",
  });
  await analyzeToReference(page);
  await goToSection(page, "README");
  await expect(page.getByText("ya tiene un README en README.md")).toBeVisible();
  await page.getByRole("radio", { name: /^Hacer uno nuevo/ }).check();
  await expect(section(page, "Instalación")).toBeVisible();

  await button(page, "Editar Uso").click();
  await page
    .getByRole("textbox", { name: "Markdown de Uso" })
    .fill(
      [
        "## Uso",
        '<img src="https://evil.test/a.png" onerror="alert(1)">',
        "![logo](https://evil.test/b.png) ![local](c.png)",
        "[malo](javascript:alert(1)) [fuera](//evil.test) [archivo](LICENSE) [abajo](#fin)",
        "| a | b |\n|:-:|--:|\n| 1 | 2 |",
        `\`\`\`\n${"largo ".repeat(80)}\n\`\`\``,
        "### Fin",
      ].join("\n\n"),
    );
  const before = watch.requests.length;
  await button(page, "Ver Uso").click();
  const usage = section(page, "Uso");
  await expect(usage.getByText("[Imagen: logo]")).toBeVisible();
  await expect(usage.locator("img")).toHaveCount(0);
  await expect(usage.getByRole("link")).toHaveCount(1);
  const address = page.url();
  await usage.getByRole("link", { name: "abajo" }).click();
  await expect(usage.getByRole("heading", { name: "Fin" })).toBeFocused();
  expect(page.url()).toBe(address);
  await axe(page);
  expect(watch.requests.slice(before)).toEqual([]);
  expect(await watch.violations()).toEqual([]);
});

test("R17: a database of the first version keeps its projects and deleting takes the draft", async ({
  page,
}) => {
  // Una dirección sin la aplicación: nada abre la base antes de escribirla a mano.
  await page.goto("/no-existe");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const opening = indexedDB.open("glosa", 1);
        opening.onupgradeneeded = () => {
          opening.result.createObjectStore("projects", { keyPath: "id" });
          opening.result.createObjectStore("contents");
        };
        opening.onsuccess = () => {
          const transaction = opening.result.transaction("projects", "readwrite");
          transaction.objectStore("projects").put({
            id: "viejo",
            name: "antiguo",
            origin: { kind: "sample" },
            savedAt: 0,
            size: 1,
          });
          transaction.oncomplete = () => {
            opening.result.close();
            resolve();
          };
        };
      }),
  );
  await openHome(page);
  await expect(button(page, "Borrar antiguo")).toBeVisible();

  await openBare(page);
  await analyzeToReference(page);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await openReadme(page);
  await button(page, "Quitar Licencia").click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();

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
  expect(await drafts()).toBe(1);
  await page.goto("/");
  await expect(button(page, "Borrar antiguo")).toBeVisible();
  await button(page, "Borrar todos").click();
  await button(page, "Sí, borrar").click();
  await expect(page.getByText("Todavía no hay ninguno.")).toBeVisible();
  expect(await drafts()).toBe(0);
});

const field = (page: Page, name: string) =>
  page.getByRole("textbox", { name: `Markdown de ${name}` });
const alert = (page: Page) => page.getByRole("alert").filter({ hasText: /guardar|se guarda/ });

/** Con `window.full`, guardar un borrador falla como cuando no queda sitio. */
const breakableSaving = (page: Page) =>
  page.addInitScript(() => {
    const commit = IDBTransaction.prototype.commit;
    IDBTransaction.prototype.commit = function () {
      if ("full" in window && this.objectStoreNames.contains("drafts")) this.abort();
      else commit.call(this);
    };
  });
const setFull = (page: Page, full: boolean) =>
  page.evaluate((value) => {
    if (value) Object.assign(window, { full: true });
    else Reflect.deleteProperty(window, "full");
  }, full);

/** Los textos de cada borrador guardado, con su clave. */
const storedTexts = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<[string, Record<string, string>][]>((resolve) => {
        const opening = indexedDB.open("glosa");
        opening.onsuccess = () => {
          const found: [string, Record<string, string>][] = [];
          const cursor = opening.result.transaction("drafts").objectStore("drafts").openCursor();
          cursor.onsuccess = () => {
            const at = cursor.result;
            if (at) {
              found.push([String(at.key), at.value.texts]);
              at.continue();
              return;
            }
            opening.result.close();
            resolve(found);
          };
        };
      }),
  );

async function savedSample(page: Page) {
  await openHome(page);
  await openBare(page);
  await analyzeToReference(page);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await openReadme(page);
}

/** A la portada sin recargar: lo que hay en memoria sigue. */
async function home(page: Page) {
  await page.getByRole("banner").getByRole("link", { name: "Glosa" }).click();
  await expect(page.getByRole("button", { name: "Elegir un .zip" })).toBeEnabled();
}

async function otherProject(page: Page) {
  await home(page);
  await openFolder(page, { "index.ts": "export const a = 1;\n" });
  await analyzeToReference(page);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await openReadme(page);
}

async function backToSample(page: Page) {
  await home(page);
  await button(page, "Abrir taller").click();
  await expect(heading(page, "Referencia")).toBeVisible();
  await openReadme(page);
}

test("R16 R19: what could not be saved is still there, and never overwrites what came after", async ({
  page,
}) => {
  await breakableSaving(page);
  await savedSample(page);
  await setFull(page, true);
  await button(page, "Editar Uso").click();
  await field(page, "Uso").fill("lo que no se guardó");
  await expect(alert(page)).toBeVisible();
  // El aviso, también junto al campo.
  await expect(section(page, "Uso").getByText("Esto no se está guardando.")).toBeVisible();

  await otherProject(page);
  await expect(page.getByText("lo que no se guardó")).toHaveCount(0);
  await backToSample(page);
  await expect(field(page, "Uso")).toHaveValue("lo que no se guardó");
  await expect(alert(page)).toBeVisible();

  await setFull(page, false);
  await field(page, "Uso").fill("lo último");
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  await otherProject(page);
  await backToSample(page);
  await expect(section(page, "Uso").getByText("lo último")).toBeVisible();
  expect((await storedTexts(page)).map(([, texts]) => texts.usage)).toEqual(["lo último"]);
});

test("R16 R19: a text too large to store is still there after opening another project", async ({
  page,
}) => {
  await savedSample(page);
  await button(page, "Editar Licencia").click();
  await field(page, "Licencia").fill("y".repeat(1_000_001));
  await expect(alert(page)).toBeVisible();
  await otherProject(page);
  await backToSample(page);
  await expect(alert(page)).toBeVisible();
  expect(
    await field(page, "Licencia").evaluate((node) => (node as HTMLTextAreaElement).value.length),
  ).toBe(1_000_001);
});

test("R19: closing asks only while there are changes that could not be saved", async ({ page }) => {
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void dialog.accept();
  });
  await breakableSaving(page);
  await savedSample(page);
  await button(page, "Quitar Licencia").click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  await page.reload();
  await expect(section(page, "Instalación")).toBeVisible();
  expect(asked).toEqual([]);

  await setFull(page, true);
  await button(page, "Quitar Uso").click();
  await expect(alert(page)).toBeVisible();
  await page.reload();
  await expect(section(page, "Instalación")).toBeVisible();
  expect(asked).toEqual(["beforeunload"]);
});

test("R17: removing one project takes its draft, and a stray draft goes when listing", async ({
  page,
}) => {
  await savedSample(page);
  await button(page, "Quitar Licencia").click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  expect(await storedTexts(page)).toHaveLength(1);

  await home(page);
  await page.getByRole("button", { name: /^Borrar (?!todos).+/ }).click();
  await button(page, "Sí, borrar").click();
  await expect(page.getByText("Todavía no hay ninguno.")).toBeVisible();
  expect(await storedTexts(page)).toEqual([]);

  // Uno sin proyecto, como lo dejaría algo que se cortó a mitad.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const opening = indexedDB.open("glosa");
        opening.onsuccess = () => {
          const transaction = opening.result.transaction("drafts", "readwrite");
          transaction.objectStore("drafts").put({ texts: {} }, "huerfano");
          transaction.oncomplete = () => {
            opening.result.close();
            resolve();
          };
        };
      }),
  );
  await page.reload();
  await expect.poll(() => storedTexts(page)).toEqual([]);
});
