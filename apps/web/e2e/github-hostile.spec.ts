/** Intentos de romper la portada al abrir un repositorio. `/api/repo` simulada: nada sale fuera. */
import type { Page, Route } from "@playwright/test";
import { heading, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const REVIEW = "Revisa qué se va a leer";
const address = (page: Page) => page.getByLabel("O pega un repositorio público de GitHub");
const ref = (page: Page) => page.getByLabel("Rama, etiqueta o commit (opcional)");
const submit = (page: Page) => page.getByRole("button", { name: "Abrir repositorio" });
const cancel = (page: Page) => page.getByRole("button", { name: "Cancelar" });
const zone = (page: Page) => page.getByTestId("drop-zone");

let outside: string[];
test.beforeEach(({ page }) => {
  outside = [];
  page.on("request", (request) => {
    if (/github/i.test(new URL(request.url()).hostname)) outside.push(request.url());
  });
});
test.afterEach(() => {
  expect(outside).toEqual([]);
});

/** Retiene la petición hasta que la prueba la conteste. */
async function holdRoute(page: Page) {
  const held: Route[] = [];
  await page.route("**/api/repo**", (route) => {
    held.push(route);
  });
  return held;
}
const fail = (route: Route | undefined) =>
  route?.fulfill({ status: 502, body: '{"code":"unavailable"}' }) ?? Promise.resolve();

const sample = async (page: Page) => (await page.request.get("/sample/taller.zip")).body();

/** Abre el ejemplo y vuelve a la portada: hay proyecto, y `/proyecto` queda delante. */
async function withProject(page: Page) {
  await openHome(page);
  await openSample(page);
  await page.goBack();
  await expect(address(page)).toBeEnabled();
}

async function startDownload(page: Page) {
  await address(page).fill("o/r");
  await address(page).press("Enter");
  await expect(cancel(page)).toBeVisible();
}

test("R4: el fallo se ve aunque se haya cambiado de pantalla durante la descarga", async ({
  page,
}) => {
  const held = await holdRoute(page);
  await withProject(page);
  await startDownload(page);
  await page.goForward();
  await expect(page.getByText("Descargando el repositorio…")).toBeVisible();
  await expect.poll(() => held.length).toBe(1);
  await fail(held[0]);
  await expect(heading(page, REVIEW)).toBeVisible();
  await page.goBack();
  await expect(page.getByText("GitHub no ha respondido bien")).toBeVisible();
});

test("R3: los bytes se siguen viendo al ir y volver durante la descarga", async ({ page }) => {
  await withProject(page);
  // Un `fetch` que entrega un megabyte y medio, y otro medio cuando se le pide.
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = async (input, init) => {
      if (input !== "/api/repo") return real(input, init);
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(1_500_000));
            Object.assign(window, {
              more: () => controller.enqueue(new Uint8Array(500_000)),
            });
          },
        }),
      );
    };
  });
  await startDownload(page);
  await expect(zone(page)).toContainText("1,5 MB");
  await page.goForward();
  await expect(page.getByText("Descargando el repositorio…")).toBeVisible();
  await page.goBack();
  await expect(cancel(page)).toBeVisible();
  await page.evaluate(() => (window as unknown as { more: () => void }).more());
  await expect(zone(page)).toContainText("MB");
});

test("R3: pulsar dos veces pide una sola descarga", async ({ page }) => {
  const held = await holdRoute(page);
  await openHome(page);
  await address(page).fill("o/r");
  await submit(page).dblclick();
  await expect(cancel(page)).toBeVisible();
  await expect.poll(() => held.length).toBe(1);
  await fail(held[0]);
  await expect(page.getByText("GitHub no ha respondido bien")).toBeVisible();
  expect(held.length).toBe(1);
});

test("R3: un zip soltado durante la descarga gana, y la respuesta tardía no pinta", async ({
  page,
}) => {
  const held = await holdRoute(page);
  const zip = (await sample(page)).toString("base64");
  await openHome(page);
  await startDownload(page);
  await page.evaluate((base64) => {
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    transfer.items.add(new File([bytes], "soltado.zip"));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, cancelable: true }));
  }, zip);
  await expect(heading(page, REVIEW)).toBeVisible();
  await fail(held[0]).catch(() => {});
  await page.goBack();
  await expect(address(page)).toBeEnabled();
  await expect(page.getByText("GitHub no ha respondido bien")).toHaveCount(0);
});

test("R3: cancelar con el teclado conserva el proyecto y la respuesta tardía no navega", async ({
  page,
}) => {
  const held = await holdRoute(page);
  const body = await sample(page);
  await withProject(page);
  await startDownload(page);
  await cancel(page).focus();
  await page.keyboard.press("Enter");
  await expect(address(page)).toBeFocused();
  await held[0]?.fulfill({ status: 200, body }).catch(() => {});
  await expect(address(page)).toHaveValue("o/r");
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("R4: una respuesta 200 que no es un zip no tira el proyecto abierto", async ({ page }) => {
  await page.route("**/api/repo**", (route) =>
    route.fulfill({ status: 200, body: "<html>portal cautivo</html>" }),
  );
  await withProject(page);
  await address(page).fill("o/r");
  await address(page).press("Enter");
  await expect(page.getByText("GitHub no ha respondido bien")).toBeVisible();
  await expect(address(page)).toHaveValue("o/r");
  await page.goForward();
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("R4: un zip que llega cortado como si estuviera entero no culpa al zip", async ({ page }) => {
  const zip = await sample(page);
  await page.route("**/api/repo**", (route) =>
    route.fulfill({ status: 200, body: zip.subarray(0, zip.length / 2) }),
  );
  await openHome(page);
  await address(page).fill("o/r");
  await address(page).press("Enter");
  await expect(page.getByText("GitHub no ha respondido bien")).toBeVisible();
  await expect(page.getByText("No se puede leer el zip")).toHaveCount(0);
});

test("R4: un repositorio vacío da el mensaje de la 1.8", async ({ page }) => {
  const body = Buffer.from([0x50, 0x4b, 5, 6, ...new Array(18).fill(0)]);
  await page.route("**/api/repo**", (route) => route.fulfill({ status: 200, body }));
  await openHome(page);
  await address(page).fill("o/r");
  await address(page).press("Enter");
  await expect(page.getByText("No hay código compatible")).toBeVisible();
});

test("R2: cabe a 360 px con textos larguísimos y se recorre con el tabulador", async ({
  page,
  browserName,
}) => {
  const held = await holdRoute(page);
  await page.setViewportSize({ width: 360, height: 780 });
  await openHome(page);
  const overflow = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  await address(page).fill(
    `github.com/${"o".repeat(39)}/${"r".repeat(100)}/tree/${"b".repeat(255)}`,
  );
  await expect(ref(page)).toHaveValue("b".repeat(255));
  await address(page).focus();
  // WebKit de escritorio no tabula a los botones sin Alt.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  await expect(ref(page)).toBeFocused();
  await page.keyboard.press(tab);
  await expect(submit(page)).toBeFocused();
  expect(await overflow()).toBe(0);
  await page.keyboard.press("Enter");
  await expect(cancel(page)).toBeVisible();
  expect(await overflow()).toBe(0);
  await expect.poll(() => held.length).toBe(1);
  await fail(held[0]);
  await expect(page.getByText("GitHub no ha respondido bien")).toBeVisible();
  expect(await overflow()).toBe(0);
});
