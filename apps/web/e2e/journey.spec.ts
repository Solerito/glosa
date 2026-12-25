/** El recorrido entero de la 1.12: de la portada a borrar, con y sin red. */
import type { Page, Request } from "@playwright/test";
import { analyzeToReference, goToSection, heading, openHome, openSample } from "./app.ts";
import { expect, settled, test } from "./fixtures.ts";
import { brokenLinks, download } from "./zip.ts";

const SAVED = "Guardado en este navegador.";
/** Nombres y código del ejemplo, y lo que iría en el fragmento. */
const PRIVATE =
  /taller|schedule|findNextSlot|OPENING_HOURS|WorkshopError|appointment|invoice|inventory|estimate|notice|pricing|catalog|vista=|simbolo=|modulo=|proyecto=/i;

/** Todo lo que se pide, con sus cabeceras y su cuerpo. */
function recordRequests(page: Page) {
  const seen: Request[] = [];
  page.context().on("request", (request) => seen.push(request));
  return async function check(origin: string) {
    expect(seen.length).toBeGreaterThan(5);
    for (const request of seen) {
      const url = new URL(request.url());
      // El zip descargado no sale del navegador.
      if (url.protocol === "blob:") continue;
      expect(url.origin, request.url()).toBe(origin);
      // El zip del ejemplo es público y se llama como él.
      const address = url.pathname === "/sample/taller.zip" ? "/sample/" : request.url();
      expect(address).not.toMatch(PRIVATE);
      expect(JSON.stringify(await request.allHeaders().catch(() => request.headers()))).not.toMatch(
        PRIVATE,
      );
      expect(request.postData() ?? "").toBe("");
    }
  };
}

async function exportZip(page: Page) {
  await goToSection(page, "Exportar");
  await expect(heading(page, "Exportar")).toBeVisible();
  await expect(page.getByText(/páginas, una por módulo/)).toBeVisible();
  const zip = await download(page, () =>
    page.getByRole("button", { name: "Descargar el .zip" }).click(),
  );
  expect(zip.name).toBe("taller-docs.zip");
  expect([...zip.pages.keys()]).toEqual(
    expect.arrayContaining(["indice.md", "cobertura.md", "endpoints.md"]),
  );
  const { broken, checked } = brokenLinks(zip);
  // El README está escrito para la raíz del proyecto, y lo que enlaza de allí no va en el zip. La
  // lista es exacta: cualquier otro enlace que no lleve a nada es un fallo.
  expect(broken).toEqual(["README.md -> LICENSE"]);
  expect(checked).toBeGreaterThan(50);
  await expect(page.getByText("Descargado: taller-docs.zip")).toBeVisible();
  return zip;
}

/** Referencia, ficha, buscador y cobertura. */
async function lookAround(page: Page) {
  await goToSection(page, "Referencia");
  await expect(heading(page, "Referencia")).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "schedule.ts", exact: true }).click();
  await expect(heading(page, "schedule.ts")).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "findNextSlot" }).first().click();
  await expect(heading(page, "findNextSlot")).toBeVisible();
  // Los tonos se piden al verlo: la palabra clave acaba en negrita.
  await page.locator(".annotated").first().scrollIntoViewIfNeeded();
  await expect(page.locator(".annotated-line .font-bold").first()).toBeVisible();

  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("combobox").fill("overlaps");
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(heading(page, "overlaps")).toBeVisible();

  await goToSection(page, "Cobertura");
  await expect(heading(page, "Cobertura")).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
}

test("R9 R10: from the home page to deleting everything", async ({ page, baseURL, watch }) => {
  const check = recordRequests(page);
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  await lookAround(page);
  await exportZip(page);
  expect(await watch.violations()).toEqual([]);

  await page.reload();
  await expect(heading(page, "Exportar")).toBeVisible();
  // Un guardado reabierto exporta lo mismo.
  await exportZip(page);

  await goToSection(page, "Privacidad");
  await expect(heading(page, "Privacidad")).toBeVisible();
  await expect(page.getByText("Hay 1 proyecto guardado en este navegador.")).toBeVisible();
  await page.getByRole("button", { name: "Borrar todo" }).click();
  await page.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(page.getByText(/no hay nada que borrar/)).toBeVisible();
  await page.getByRole("link", { name: "Glosa", exact: true }).click();
  await expect(page.getByText("Todavía no hay ninguno.")).toBeVisible();

  await check(new URL(baseURL as string).origin);
  expect(await watch.violations()).toEqual([]);
});

for (const [how, reload] of [
  ["just analyzed", false],
  ["saved and reopened", true],
] as const) {
  test(`R11: works without network, ${how}`, async ({ page, context, watch }) => {
    await openHome(page);
    await openSample(page);
    await analyzeToReference(page);
    await expect(page.getByText(SAVED)).toBeVisible();
    if (reload) await page.reload();
    await expect(heading(page, "Referencia")).toBeVisible();
    // Lo que se descarga tarde llega solo, sin haber visitado ninguna de sus pantallas.
    await settled(page);

    await context.setOffline(true);
    await lookAround(page);
    await exportZip(page);
    expect(await watch.violations()).toEqual([]);
  });
}
