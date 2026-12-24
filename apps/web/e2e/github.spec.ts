/** Abrir un repositorio desde la portada, con `/api/repo` simulada: nada sale a la red. */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { analyze, heading, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const REVIEW = "Revisa qué se va a leer";
const address = (page: Page) => page.getByLabel("O pega un repositorio público de GitHub");
const ref = (page: Page) => page.getByLabel("Rama, etiqueta o commit (opcional)");
const submit = (page: Page) => page.getByRole("button", { name: "Abrir repositorio" });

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

/** Contesta a la ruta y apunta lo que se le pide. */
async function mockRoute(page: Page, reply: { status?: number; body?: Buffer | string }) {
  const bodies: unknown[] = [];
  await page.route("**/api/repo**", async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: reply.status ?? 200, body: reply.body ?? "" });
  });
  return bodies;
}

const sampleZip = async (page: Page) => (await page.request.get("/sample/taller.zip")).body();

test("opens a repository with the keyboard and keeps the name out of the URL", async ({
  page,
  watch,
}) => {
  const bodies = await mockRoute(page, { body: await sampleZip(page) });
  await openHome(page);
  await address(page).fill("https://github.com/marca-duena/marca-repo/tree/feature/login");
  await expect(ref(page)).toHaveValue("feature/login");
  await ref(page).press("Enter");

  await expect(heading(page, REVIEW)).toBeVisible();
  expect(bodies).toEqual([{ owner: "marca-duena", repo: "marca-repo", ref: "feature/login" }]);
  await analyze(page);
  expect(watch.requests.join()).not.toMatch(/marca-|feature/);
  expect(page.url()).not.toMatch(/marca-|feature/);
  expect(await watch.violations()).toEqual([]);
});

test("says what is wrong before asking for anything", async ({ page }) => {
  const bodies = await mockRoute(page, {});
  await openHome(page);
  await address(page).fill("https://gitlab.com/o/r");
  await address(page).press("Enter");
  await expect(page.getByText("No es una dirección de un repositorio de GitHub.")).toBeVisible();
  await expect(address(page)).toBeFocused();
  await expect(address(page)).toHaveAttribute("aria-invalid", "true");

  await address(page).fill("o/r");
  await ref(page).fill("a..b");
  await submit(page).click();
  await expect(page.getByText("No es un nombre de rama válido.")).toBeVisible();
  await expect(ref(page)).toBeFocused();
  expect(bodies).toEqual([]);
});

const failures: [name: string, status: number, body: string, message: string][] = [
  ["missing", 404, '{"code":"not-found"}', "o no existe o es privado"],
  ["too large", 413, '{"code":"too-large"}', "pasa de 40 MB"],
  ["slow", 504, '{"code":"timeout"}', "más de 55 segundos"],
  ["github down", 502, '{"code":"unavailable"}', "GitHub no ha respondido bien"],
  ["too many", 429, "<html>firewall</html>", "Demasiadas descargas"],
  ["not a zip", 200, "PK no es un zip", "GitHub no ha respondido bien"],
];

for (const [name, status, body, message] of failures) {
  test(`keeps what was written when it fails: ${name}`, async ({ page }) => {
    await mockRoute(page, { status, body });
    await openHome(page);
    await address(page).fill("o/r");
    await address(page).press("Enter");

    await expect(page.getByText(message)).toBeVisible();
    await expect(address(page)).toHaveValue("o/r");
    await expect(address(page)).toBeFocused();
  });
}

test("mentions the branch in a 404 and works offline after retrying", async ({ page }) => {
  await mockRoute(page, { status: 404, body: '{"code":"not-found"}' });
  await openHome(page);
  await address(page).fill("o/r");
  await ref(page).fill("nope");
  await ref(page).press("Enter");
  await expect(page.getByText("no existir la rama")).toBeVisible();

  await page.unrouteAll();
  await page.route("**/api/repo**", (route) => route.abort("internetdisconnected"));
  await submit(page).click();
  await expect(page.getByText("No hay conexión con Glosa.")).toBeVisible();
});

/** Un `fetch` que entrega un megabyte y medio y se queda esperando. */
async function stalledDownload(page: Page) {
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = async (input, init) => {
      if (input !== "/api/repo") return real(input, init);
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(1_500_000));
            init?.signal?.addEventListener("abort", () => {
              document.body.dataset.aborted = "true";
              controller.error(init.signal?.reason);
            });
          },
        }),
      );
    };
  });
}

test("shows the bytes and cancels the request", async ({ page }) => {
  await openHome(page);
  await stalledDownload(page);
  await address(page).fill("o/r");
  await address(page).press("Enter");

  await expect(page.getByTestId("drop-zone")).toContainText("Descargando el repositorio: 1,5 MB.");
  await expect(page.getByRole("status")).toHaveText("Descargando el repositorio: 1 MB.");
  await page.getByRole("button", { name: "Cancelar" }).click();

  await expect(page.locator("body")).toHaveAttribute("data-aborted", "true");
  await expect(address(page)).toHaveValue("o/r");
  await expect(address(page)).toBeFocused();
});

test("a failed download leaves the open project alone", async ({ page }) => {
  await mockRoute(page, { status: 502, body: '{"code":"unavailable"}' });
  await openHome(page);
  await page.getByRole("button", { name: "Abrir el ejemplo" }).click();
  await expect(heading(page, REVIEW)).toBeVisible();
  await page.goBack();

  await address(page).fill("o/r");
  await address(page).press("Enter");
  await expect(page.getByText("GitHub no ha respondido bien")).toBeVisible();
  await page.goForward();
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("is accessible and fits with an error in view", async ({ page }) => {
  await mockRoute(page, { status: 404, body: '{"code":"not-found"}' });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await openHome(page);
    await address(page).fill(`o/${"r".repeat(100)}`);
    await address(page).press("Enter");
    await expect(page.getByText("o no existe o es privado")).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  }
});

test("leaves you where you are when the download ends on another screen", async ({ page }) => {
  const zip = await sampleZip(page);
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/repo**", async (route) => {
    await held;
    await route.fulfill({ status: 200, body: zip });
  });
  await openHome(page);
  await page.getByRole("button", { name: "Abrir el ejemplo" }).click();
  await expect(heading(page, REVIEW)).toBeVisible();
  await page.goBack();
  await address(page).fill("o/r");
  await address(page).press("Enter");
  await expect(page.getByRole("button", { name: "Cancelar" })).toBeVisible();

  await page.goForward();
  await expect(page.getByText("Descargando el repositorio…")).toBeVisible();
  answer();
  await expect(heading(page, REVIEW)).toBeVisible();
  await page.goBack();
  await expect(address(page)).toHaveValue("o/r");
  await expect(page).toHaveURL(/\/$/);

  await page.getByRole("link", { name: "Ver el proyecto" }).click();
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("describes each field with its own error", async ({ page }) => {
  await openHome(page);
  await address(page).fill("o/r");
  await ref(page).fill("a..b");
  await ref(page).press("Enter");
  await expect(ref(page)).toHaveAccessibleDescription(/No es un nombre de rama/);
  await expect(address(page)).not.toHaveAccessibleDescription(/No es un nombre de rama/);
});
