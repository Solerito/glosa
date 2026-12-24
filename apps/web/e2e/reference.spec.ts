import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import {
  analyzeToReference,
  goToSection,
  heading,
  openFolder,
  openHome,
  openSample,
} from "./app.ts";
import { expect, test } from "./fixtures.ts";

const WIDTHS = [1360, 360];

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function sample(page: Page, width = 1360) {
  await page.setViewportSize({ width, height: 900 });
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
}

async function folder(page: Page, files: Record<string, string>, width = 1360) {
  await page.setViewportSize({ width, height: 900 });
  await openHome(page);
  await openFolder(page, files);
  await analyzeToReference(page);
}

/** Va a un destino como lo haría un enlace pegado en la barra. */
async function visit(page: Page, fragment: Record<string, string>) {
  await page.evaluate((value) => {
    window.location.hash = value;
  }, new URLSearchParams({ vista: "referencia", ...fragment }).toString());
}

const main = (page: Page) => page.getByRole("main");
/** El índice de la izquierda, o el del panel en estrecho. */
async function index(page: Page) {
  const button = page.getByRole("button", { name: "Índice", exact: true });
  if (await button.isVisible()) await button.click();
  return page.getByRole("navigation", { name: "Índice" });
}

async function openSlot(page: Page) {
  await main(page).getByRole("link", { name: "schedule.ts", exact: true }).click();
  await expect(heading(page, "schedule.ts")).toBeFocused();
  await main(page).getByRole("link", { name: "findNextSlot", exact: true }).first().click();
  await expect(heading(page, "findNextSlot")).toBeFocused();
}

test("R18 R6: opens the reference with the modules and the endpoints", async ({ page }) => {
  await sample(page);

  await expect(heading(page, "Referencia")).toBeFocused();
  await expect(page).toHaveTitle("Referencia · Glosa");
  await expect(main(page).getByRole("heading", { name: "Endpoints" })).toBeVisible();
  await expect(main(page).getByText("Lo atiende").first()).toBeVisible();
  await expect(main(page).getByRole("link", { name: "schedule.ts", exact: true })).toBeVisible();
});

test("the tab title follows the page when leaving the reference and coming back", async ({
  page,
}) => {
  // Un segundo `<title>` suelto se queda para siempre y tapa el de las páginas siguientes.
  const titled = async (title: string) => {
    await expect(page).toHaveTitle(title);
    await expect(page.locator("title")).toHaveCount(1);
  };
  await sample(page);
  await titled("Referencia · Glosa");
  await goToSection(page, "Privacidad");
  await expect(heading(page, "Privacidad")).toBeVisible();
  await titled("Privacidad · Glosa");
  await page.getByRole("link", { name: "Volver al proyecto" }).click();
  await expect(heading(page, "Referencia")).toBeVisible();
  await titled("Referencia · Glosa");
  await goToSection(page, "Exportar");
  await expect(heading(page, "Exportar")).toBeVisible();
  await titled("Proyecto · Glosa");
  await page.getByRole("banner").getByRole("link", { name: "Glosa" }).click();
  await expect(page).toHaveURL("/");
  await titled("Glosa");
});

test("R1 R2 R3 R4: walks to a function and back, without names leaving", async ({
  page,
  watch,
}) => {
  await sample(page);
  const link = main(page).getByRole("link", { name: "schedule.ts", exact: true });
  await link.scrollIntoViewIfNeeded();
  await link.focus();
  const left = await page.evaluate(() => window.scrollY);
  const before = watch.requests.length;

  await link.press("Enter");
  await expect(heading(page, "schedule.ts")).toBeFocused();
  await expect(page).toHaveTitle("Módulo · Glosa");
  await main(page).getByRole("link", { name: "findNextSlot", exact: true }).first().click();
  await expect(heading(page, "findNextSlot")).toBeFocused();
  await expect(page).toHaveTitle("Símbolo · Glosa");

  await page.goBack();
  await expect(heading(page, "schedule.ts")).toBeFocused();
  await page.goBack();
  await expect(heading(page, "Referencia")).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(left, -1);
  await page.goForward();
  await expect(heading(page, "schedule.ts")).toBeFocused();

  const url = new URL(page.url());
  expect(url.pathname).toBe("/proyecto");
  expect(url.search).toBe("");
  expect(watch.requests.slice(before).filter((u) => /schedule|findNextSlot/.test(u))).toEqual([]);
  expect(await watch.violations()).toEqual([]);
});

test("R2: a link opens in a tab of its own", async ({ page, isMobile }) => {
  test.skip(isMobile, "Sin teclado");
  await sample(page);
  const tab = page.context().waitForEvent("page");

  await main(page)
    .getByRole("link", { name: "schedule.ts", exact: true })
    .click({ modifiers: ["ControlOrMeta"] });

  await (await tab).close();
  await expect(heading(page, "Referencia")).toBeVisible();
});

test("R1: says that a broken link leads nowhere", async ({ page }) => {
  await sample(page);

  for (const fragment of [
    { simbolo: "%" },
    { simbolo: "__proto__" },
    { simbolo: "a".repeat(10_000) },
    { modulo: "no/existe.ts" },
    { modulo: "src/domain/schedule.ts", linea: "99999" },
  ] as Record<string, string>[]) {
    await visit(page, {});
    await expect(heading(page, "Referencia")).toBeVisible();
    await visit(page, fragment);
    await expect(heading(page, "Ese enlace no lleva a nada")).toBeFocused();
  }
  await main(page).getByRole("link", { name: "Ir al índice de la referencia" }).click();
  await expect(heading(page, "Referencia")).toBeFocused();
});

for (const width of WIDTHS) {
  test(`R10 to R13: shows the card of findNextSlot at ${width} px`, async ({ page }) => {
    await sample(page, width);
    await openSlot(page);
    const card = main(page);

    await expect(card.getByText("Función, exportada")).toBeVisible();
    await expect(card.getByText("Sin documentar", { exact: true }).first()).toBeVisible();
    await expect(card.getByText(/^Complejidad \d+$/)).toBeVisible();
    await expect(card.getByRole("heading", { name: "A quién llama" })).toBeVisible();
    await expect(card.getByRole("heading", { name: "Quién la llama" })).toBeVisible();
    await expect(card.getByRole("link", { name: "bookAppointment" })).toBeVisible();

    const code = card.locator(".annotated");
    await expect(code).toHaveAttribute("data-layout", width > 900 ? "margin" : "flow");
    await expect(code.locator("[data-line]").first()).toHaveAttribute("data-line", /\d+/);
    // Los tonos se piden al verlo y llegan del worker: la palabra clave acaba en negrita.
    await code.scrollIntoViewIfNeeded();
    await expect(code.locator("[data-line] .font-bold").first()).toHaveText("export");
    await expect(code.locator("[data-note]").filter({ hasText: "overlaps" })).toBeVisible();
    await expect(code.locator("[data-note]").filter({ hasText: "Lanza" })).toHaveCount(2);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`R16: has no accessibility issues at ${width} px in ${colorScheme} mode`, async ({
      page,
      watch,
    }) => {
      await page.emulateMedia({ colorScheme });
      await sample(page, width);
      const check = async () => {
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        expect(await overflow(page)).toBeLessThanOrEqual(0);
      };
      await check();
      await main(page).getByRole("link", { name: "schedule.ts", exact: true }).click();
      await main(page).locator(".annotated").scrollIntoViewIfNeeded();
      await expect(main(page).locator("[data-line] .font-bold").first()).toBeVisible();
      await check();
      await main(page).getByRole("link", { name: "findNextSlot", exact: true }).first().click();
      await expect(heading(page, "findNextSlot")).toBeVisible();
      await check();
      if (width === 360) {
        await page.getByRole("button", { name: "Índice", exact: true }).click();
        await check();
      }
      expect(await watch.violations()).toEqual([]);
    });
  }
}

test("R8: stays readable when the tones never arrive", async ({ page }) => {
  await page.context().route(/\/grammars\/.*\.scm/, (route) => route.abort());
  await sample(page);
  await openSlot(page);

  const code = main(page).locator(".annotated");
  await expect(code.locator("[data-line]").first()).toContainText("export function findNextSlot");
  await expect(main(page).getByRole("alert")).toHaveCount(0);
});

test("R5: moves around with the index and the keyboard at 360 px", async ({ page }) => {
  await sample(page, 360);
  const opener = page.getByRole("button", { name: "Índice", exact: true });
  await opener.focus();
  await opener.press("Enter");
  const panel = page.getByRole("dialog", { name: "Índice" });
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();

  const nav = await index(page);
  await nav.getByRole("link", { name: /^schedule\.ts/ }).click();

  await expect(panel).toBeHidden();
  await expect(heading(page, "schedule.ts")).toBeFocused();
});

test("R5: folds a folder of the index", async ({ page }) => {
  await sample(page);
  const nav = await index(page);
  const domain = nav.getByRole("button", { name: "domain/" });
  await expect(domain).toHaveAttribute("aria-expanded", "true");

  await domain.press("Enter");

  await expect(domain).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByRole("link", { name: /^schedule\.ts/ })).toHaveCount(0);
  await expect(domain).toBeFocused();
});

const hostile = {
  "src/a.ts": [
    "/**",
    ' * <img src="x" onerror="alert(1)"> y [x](javascript:alert(1)).',
    " *",
    " * - usa `uno` y {@link ayuda}",
    " * - y {@link nadie}",
    " */",
    "export function uno() {}",
    "export function ayuda() {}",
    `export class ${"Nombre".repeat(50)} {`,
    ...Array.from({ length: 150 }, (_, i) => `  m${i}() {}`),
    "}",
    "",
  ].join("\n"),
  "src/roto.ts": "export function (\n",
};

test("R7 R14 R16: shows hostile comments as text, long names and long lists", async ({ page }) => {
  await folder(page, hostile, 360);
  await visit(page, { modulo: "src/a.ts" });
  await main(page).getByRole("link", { name: "uno", exact: true }).click();

  await expect(main(page).getByText('<img src="x" onerror="alert(1)">')).toBeVisible();
  await expect(main(page).locator("img")).toHaveCount(0);
  await expect(main(page).locator('a[href^="javascript"]')).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: "ayuda", exact: true })).toBeVisible();
  await expect(main(page).getByRole("link", { name: "nadie" })).toHaveCount(0);
  await expect(
    main(page).getByText("No se ha visto ninguna llamada en este proyecto."),
  ).toBeVisible();

  await page.goBack();
  await main(page)
    .getByRole("link", { name: "Nombre".repeat(50), exact: true })
    .click();
  const members = main(page).getByRole("link", { name: /^m\d+$/ });
  await expect(members).toHaveCount(100);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await main(page).getByRole("button", { name: "Ver más (quedan 50)" }).click();
  await expect(members).toHaveCount(150);

  await visit(page, { modulo: "src/roto.ts" });
  await expect(main(page).getByText("tiene errores de sintaxis")).toBeVisible();
});

/** Cada llave vertical empieza y acaba en sus líneas, y su nota le llega a la altura del rango. */
const misalignments = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<SVGPathElement>(".annotated path[data-brace]")].map((path) => {
      const annotated = path.closest(".annotated") as Element;
      const box = (selector: string) => annotated.querySelector(selector)?.getBoundingClientRect();
      const [from, to = from] = (path.dataset.brace ?? "").split("-");
      const gutter = box(".annotated-gutter");
      const first = box(`[data-line="${from}"]`);
      const last = box(`[data-line="${to}"]`);
      const text = box(`[data-note="${path.dataset.brace}"] button span`);
      const d = path.getAttribute("d") ?? "";
      if (!gutter || !first || !last || !text) return 1000;
      const top = Number(/^M[\d.]+ ([\d.]+)/.exec(d)?.[1]);
      const bottom = Number(/ ([\d.]+)M[^M]*$/.exec(d)?.[1]);
      const end = Number(d.split(" ").at(-1));
      return Math.max(
        Math.abs(gutter.top + top - (first.top + 3)),
        Math.abs(gutter.top + bottom - (last.bottom - 3)),
        Math.abs(gutter.top + end - (text.top + text.height / 2)),
      );
    }),
  );

test("R13: joins each note to its brace and keeps its button inside the block", async ({
  page,
}) => {
  await folder(page, {
    "src/a.ts": [
      "export function a() {}",
      "export function b() {}",
      "export function junta(x: number) {",
      "  a();",
      "  b();",
      "  if (x) throw new RangeError();",
      "}",
      "",
    ].join("\n"),
  });
  await visit(page, { modulo: "src/a.ts" });
  await main(page).getByRole("link", { name: "junta", exact: true }).first().click();
  const code = main(page).locator(".annotated");
  await expect(code).toHaveAttribute("data-layout", "margin");
  await expect(code.locator("path[data-brace]")).toHaveCount(3);
  await expect.poll(async () => Math.max(...(await misalignments(page)))).toBeLessThan(1.5);

  const top = (await code.boundingBox())?.y ?? 0;
  const button = await code.getByRole("button", { name: "Línea 4" }).boundingBox();
  expect(button?.y).toBeGreaterThanOrEqual(top - 0.5);
});

test("R6 R7: shows why a module failed and that a route may be incomplete", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  await openHome(page);
  await openFolder(page, {
    "src/a.ts": [
      'import express from "express";',
      "const router = express.Router();",
      "const base = process.env.BASE;",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: es el código que se analiza.
      "router.get(`${base}/citas`, (req, res) => res.end());",
      "",
    ].join("\n"),
    // Sin permiso para abrirlo.
    "src/roto.ts": null,
  });
  await analyzeToReference(page);
  const reason = "falló: no se ha podido leer";

  await expect(main(page).getByText("La ruta puede estar incompleta")).toBeVisible();
  await expect(main(page).getByText(reason)).toBeVisible();
  const nav = await index(page);
  await expect(nav.getByRole("link", { name: /^roto\.ts/ })).toContainText(reason);
});

test("R5: opens a folder among five thousand modules and goes to one", async ({
  page,
  browserName,
}) => {
  test.slow(browserName === "webkit", "Analizar 5.000 archivos tarda");
  await folder(
    page,
    Object.fromEntries(
      Array.from({ length: 5000 }, (_, i) => [
        `src/c${Math.floor(i / 100)}/m${i}.ts`,
        `export const v${i} = ${i};\n`,
      ]),
    ),
  );
  const nav = await index(page);
  await nav.getByRole("button", { name: "src/" }).click();
  await nav.getByRole("button", { name: "c0/" }).click();
  await nav.getByRole("link", { name: /^m7\.ts/ }).click();
  await expect(heading(page, "m7.ts")).toBeFocused({ timeout: 10_000 });
});

test("R5: keeps the focus in the index after the last «Ver más»", async ({ page }) => {
  await folder(
    page,
    Object.fromEntries(
      Array.from({ length: 101 }, (_, i) => [
        `m${String(i).padStart(3, "0")}.ts`,
        "export const a = 1;\n",
      ]),
    ),
  );
  const nav = await index(page);
  const more = nav.getByRole("button", { name: "Ver más (quedan 1)" });
  await more.focus();
  await more.press("Enter");
  await expect(nav.getByRole("link", { name: /^m100\.ts/ })).toBeFocused();
});

test("R10 R12: takes the facts of overloads from all of them, and says what is not written", async ({
  page,
}) => {
  await folder(page, {
    "src/a.ts": [
      "/** doc */",
      "export function f(a: string): void;",
      "export function f(a: number): void;",
      "export async function f(a: any) {",
      "  if (a) throw new RangeError();",
      "}",
      "/** @throws {TypeError} si no vale. */",
      "export function g(a: unknown) {",
      "  if (a) throw new RangeError();",
      "}",
      "export const sinTipo = 1;",
      "",
    ].join("\n"),
  });
  const card = main(page);
  const open = async (name: string) => {
    await visit(page, { modulo: "src/a.ts" });
    await card.getByRole("link", { name, exact: true }).first().click();
    await expect(heading(page, name)).toBeVisible();
  };
  const throws = card
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Errores que lanza" }) })
    .getByRole("listitem");

  await open("f");
  await expect(card.getByText("Función, exportada, asíncrona")).toBeVisible();
  await expect(card.getByText("Complejidad 2")).toBeVisible();
  await expect(throws).toHaveText(["RangeError"]);

  await open("g");
  await expect(throws).toHaveText(["TypeError si no vale.", "RangeError"]);

  await open("sinTipo");
  await expect(card.getByText("Tipo no escrito", { exact: true })).toBeVisible();
});

/** Un archivo de 10.000 líneas y otro con una línea de un millón de letras, casi. */
const big = {
  "src/largo.ts": Array.from({ length: 10_000 }, (_, i) => `export const v${i} = "${i}";`).join(
    "\n",
  ),
  "src/linea.ts": `export const x = "${"a".repeat(990_000)}";\n`,
};

test("R8: shows ten thousand lines without stopping the page", async ({ page, browserName }) => {
  await folder(page, big);
  // Lo más que tarda un fotograma en llegar mientras se pinta.
  await page.evaluate(() => {
    const state = window as unknown as { worst: number };
    state.worst = 0;
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      state.worst = Math.max(state.worst, now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const worst = () => page.evaluate(() => (window as unknown as { worst: number }).worst);

  await visit(page, { modulo: "src/largo.ts" });
  await expect(main(page).locator(".annotated")).toBeVisible();
  await main(page).locator(".annotated").scrollIntoViewIfNeeded();
  await expect(main(page).locator("[data-line] .font-bold").first()).toBeAttached();
  await page.waitForTimeout(1000);
  const opening = await worst();
  await visit(page, { modulo: "src/largo.ts", linea: "9000" });
  await expect(main(page).locator('[data-line="9000"]')).toBeInViewport();
  await expect(main(page).locator('[data-line="9000"] .font-bold').first()).toBeVisible();
  await page.waitForTimeout(500);
  const jumping = await worst();
  console.log(`10.000 líneas (${browserName}): abrir ${opening} ms, saltar ${jumping} ms`);
  // El objetivo del portátil es 200 ms; el margen es para una máquina de integración más lenta.
  expect(Math.max(opening, jumping)).toBeLessThan(process.env.CI ? 1000 : 400);

  await visit(page, { modulo: "src/linea.ts" });
  await expect(main(page).getByText("línea cortada")).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});
