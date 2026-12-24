/** Límites de las diferencias con el README existente (2.4). */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { analyzeToReference, goToSection, heading, openFolder, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

// `fflate` es del motor.
const { unzipSync } = createRequire(
  new URL("../../../packages/engine/package.json", import.meta.url),
)("fflate") as { unzipSync: (bytes: Uint8Array) => Record<string, Uint8Array> };

const BASE = {
  "index.ts": "export const a = 1;\n",
  "package.json": JSON.stringify({
    name: "taller",
    license: "MIT",
    scripts: { dev: "node index.ts", test: "vitest" },
  }),
  "package-lock.json": "{}",
};

const entry = (page: Page, name: string) => page.getByRole("article", { name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const modes = (page: Page) => page.getByRole("radio", { name: /^Unir con el tuyo/ });
const download = (page: Page) => button(page, "Descargar README.md");

async function start(page: Page, files: Record<string, string>) {
  await openHome(page);
  await openFolder(page, { ...BASE, ...files });
  await analyzeToReference(page);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await goToSection(page, "README");
  await expect(heading(page, "README")).toBeVisible();
  await expect(download(page)).toBeEnabled();
}

test("R14: Exportar warns when your README carries what looks like a key", async ({ page }) => {
  const key = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2).slice(0, 36)}`;
  await start(page, { "README.md": `# Mío\n\nLa clave es ${key}\n` });
  await expect(page.getByText(/algo que parece una clave/)).toBeVisible();
  await goToSection(page, "Exportar");
  await expect(page.getByRole("checkbox", { name: /Incluir el README/ })).toBeChecked();
  await expect(page.getByText(/parece una clave/)).toBeVisible();
});

const MINE = "# Mío\n\n## Instalación\n\nA mano.\n";

for (const [label, files, notice] of [
  ["más de 1 MB", { "README.md": `# Mío\n\n${"x".repeat(1_100_000)}\n` }, /más de 1 MB/],
  ["ignorado por .gitignore", { "README.md": MINE, ".gitignore": "README.md\n" }, /README\.md/],
  ["binario", { "README.md": `# Mío\u0000\u0000\u0000\n` }, /README\.md/],
] as const) {
  test(`R3: README ${label}: says why and offers only a new one`, async ({ page }) => {
    await start(page, files as Record<string, string>);
    await expect(page.getByText(/Solo se puede hacer uno nuevo/)).toContainText(notice);
    await expect(modes(page)).toHaveCount(0);
  });
}

test("R3: README excluded by hand: says why and offers only a new one", async ({ page }) => {
  await openHome(page);
  await openFolder(page, { ...BASE, "README.md": MINE });
  await page.getByRole("checkbox", { name: "Leer README.md" }).uncheck();
  await analyzeToReference(page);
  await goToSection(page, "README");
  await expect(page.getByText(/Solo se puede hacer uno nuevo/)).toContainText("lo has excluido");
  await expect(modes(page)).toHaveCount(0);
});

test("R1: readme.MD in the root is yours to merge", async ({ page }) => {
  await start(page, { "readme.MD": MINE });
  await expect(modes(page)).toBeChecked();
  await expect(page.getByText("El proyecto ya tiene un README en readme.MD.")).toBeVisible();
});

test("R1: a README in a folder does not offer to merge", async ({ page }) => {
  await start(page, { "docs/README.md": MINE });
  await expect(modes(page)).toHaveCount(0);
  await expect(page.getByText(/ya tiene un README|tiene un README en/)).toHaveCount(0);
});

test("R3: two README in the root: says both and offers only a new one", async ({ page }) => {
  await start(page, { "README.md": MINE, "readme.md": "# Otro\n" });
  await expect(page.getByText(/Hay varios README/)).toBeVisible();
  await expect(modes(page)).toHaveCount(0);
});

const KEY_NAMES = ["secreto-interno.ts", "Taller de Ana"];
const HOSTILE = [
  "# Taller de Ana",
  "",
  '<script>window.pwned = 1; fetch("https://evil.test/s")</script>',
  '<img src="https://evil.test/i.png" onerror="window.pwned = 2">',
  '<iframe src="https://evil.test/f"></iframe>',
  "",
  "## Instalación",
  "",
  "[pulsa](javascript:window.pwned=3) <javascript:window.pwned=4>",
  '![foto](https://evil.test/foto.png "t")',
  "![ref][r] y [fuera](https://evil.test/link)",
  "",
  "[r]: https://evil.test/ref.png",
  "",
  '### <img src=x onerror="window.pwned=5">',
  "",
  "### [Sí, usar la generada](javascript:window.pwned=6)",
  "",
  '<style>body{background:url("https://evil.test/c")}</style>',
  "",
  "## Sí, usar la generada",
  "",
  "secreto-interno.ts",
  "",
  "## Añadir",
  "",
  "x",
  "",
].join("\n");

test("R14 security: a hostile README asks for nothing, runs nothing and stays out of the URL", async ({
  page,
  watch,
}) => {
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await start(page, { "README.md": HOSTILE });
  await button(page, "Ver diferencias en Instalación").click();
  await expect(entry(page, "Instalación").locator(".diff li").first()).toBeVisible();
  await entry(page, "Instalación").getByRole("button", { name: "La generada" }).click();
  await expect(entry(page, "Instalación").locator("fieldset.merge-warning")).toBeVisible();
  // Lo que solo es tuyo, dibujado: cada botón pasa a «Ocultar …», así que siempre es el primero.
  for (const name of ["Sí, usar la generada", "Añadir"]) await button(page, `Ver ${name}`).click();
  await button(page, "Ver el texto del resultado").click();
  await expect(page.locator("[data-result]")).toContainText("evil.test/foto.png");
  await expect(page.locator("main :is(img, iframe, script, style, object)")).toHaveCount(0);
  await expect(page.locator('main a[href^="javascript:" i]')).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined();
  expect(watch.requests.filter((url) => !/^(blob:)?http:\/\/localhost:3100\//.test(url))).toEqual(
    [],
  );
  for (const url of watch.requests) {
    for (const name of KEY_NAMES) expect(decodeURIComponent(url)).not.toContain(name);
  }
  const address = new URL(page.url());
  expect(address.pathname + address.search).toBe("/proyecto");
  expect(await watch.violations()).toEqual([]);
  expect(dialogs).toEqual([]);
});

async function accessible(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((found) => `${found.id}: ${found.nodes[0]?.target}`)).toEqual([]);
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
}

const LONG = [
  "# Mío",
  "",
  "## Instalación",
  "",
  ...Array.from({ length: 120 }, (_, at) => `Paso ${at} ${"palabra".repeat(30)}`),
  "",
  `https://example.test/${"a".repeat(600)}`,
  "",
  "### Con Docker",
  "",
  "compose",
  "",
].join("\n");

test("R16: axe and width with the warning, the diff and a long result open", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 360, height: 780 });
  await start(page, { "README.md": LONG });
  await button(page, "Ver diferencias en Instalación").click();
  await expect(entry(page, "Instalación").locator(".diff li").first()).toBeVisible();
  await entry(page, "Instalación").getByRole("button", { name: "La generada" }).click();
  await expect(button(page, "Sí, usar la generada")).toBeEnabled();
  await button(page, "Ver el texto del resultado").click();
  await expect(page.locator("[data-result]")).toBeVisible();
  await accessible(page);
});

test("R16: every choice, the warning and the diff keep the focus with the keyboard", async ({
  page,
}) => {
  await start(page, { "README.md": `${MINE}\n### Con Docker\n\ncompose\n` });
  const install = entry(page, "Instalación");
  const choice = (name: string) => install.getByRole("button", { name, exact: true });
  const press = async (name: string) => {
    await choice(name).focus();
    await page.keyboard.press("Enter");
  };

  await press("Las dos");
  await expect(choice("Las dos")).toBeFocused();
  await expect(choice("Las dos")).toHaveAttribute("aria-pressed", "true");
  await press("La mía");
  await expect(choice("La mía")).toBeFocused();

  await press("La generada");
  await expect(button(page, "Seguir con la mía")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(choice("La generada")).toBeFocused();
  await expect(install.locator(".merge-warning")).toHaveCount(0);

  // Con el aviso abierto, elegir otra lo cierra sin perder el foco.
  await press("La generada");
  await press("Las dos");
  await expect(install.locator(".merge-warning")).toHaveCount(0);
  await expect(choice("Las dos")).toBeFocused();

  const open = button(page, "Ver diferencias en Instalación");
  await open.focus();
  await page.keyboard.press("Enter");
  const close = button(page, "Ocultar diferencias en Instalación");
  await expect(close).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(open).toBeFocused();

  const none = entry(page, "Licencia").getByRole("button", { name: "No añadir", exact: true });
  await none.focus();
  await page.keyboard.press("Space");
  await expect(none).toBeFocused();
  await expect(none).toHaveAttribute("aria-pressed", "true");

  const fresh = page.getByRole("radio", { name: /^Hacer uno nuevo/ });
  await modes(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(fresh).toBeFocused();
  await expect(fresh).toBeChecked();
});

test("two tabs of the same saved project: what is reloaded is one of the two, whole", async ({
  page,
}) => {
  await start(page, { "README.md": MINE });
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(entry(other, "Instalación")).toBeVisible();

  await entry(page, "Instalación").getByRole("button", { name: "Las dos" }).click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  await entry(other, "Licencia").getByRole("button", { name: "No añadir" }).click();
  await expect(other.getByText("Borrador guardado.")).toBeVisible();

  await page.reload();
  await expect(entry(page, "Instalación")).toBeVisible();
  // Gana la última pestaña que escribió, sin avisos de daño ni de descarte.
  await expect(entry(page, "Instalación").getByRole("button", { name: "La mía" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(entry(page, "Licencia").getByRole("button", { name: "No añadir" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByText(/descartado|dañado/)).toHaveCount(0);
  await other.close();
});

/** La tarea más larga del hilo principal mientras pasa `act`. */
async function longest(page: Page, act: () => Promise<void>) {
  await page.evaluate(() => {
    const seen: number[] = [];
    const observer = new PerformanceObserver((list) => {
      for (const found of list.getEntries()) seen.push(found.duration);
    });
    observer.observe({ type: "longtask" });
    Object.assign(window, { seen, observer });
  });
  await act();
  // Las tareas largas se entregan después: se espera a dos pintados.
  return page.evaluate(
    () =>
      new Promise<number>((done) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            setTimeout(() => {
              const { seen } = window as unknown as { seen: number[] };
              done(Math.round(Math.max(0, ...seen)));
            });
          }),
        );
      }),
  );
}

const section = (body: string) => `# Mío\n\n## Instalación\n\n${body}\n`;
const SIZES: [string, string][] = [
  ["500.000 líneas cortas", section("a\n".repeat(500_000))],
  ["20.000 líneas sin nada en común", section("palabra suelta de la mía\n".repeat(20_000))],
  ["una línea de 1 MB", section("a".repeat(1_000_000))],
];

/** R11 pide 100 ms en el portátil; las máquinas de la CI son más lentas y desiguales. */
const MAX_TASK_MS = process.env.CI ? 300 : 100;

for (const [label, readme] of SIZES) {
  test(`R11: opening the differences does not block over 100 ms (${label})`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "«longtask» solo existe en Chromium.");
    test.slow();
    await start(page, { "README.md": readme });
    const open = button(page, "Ver diferencias en Instalación");
    const worst = await longest(page, async () => {
      await open.click();
      await expect(entry(page, "Instalación").locator(".diff li").first()).toBeVisible({
        timeout: 30_000,
      });
    });
    console.log(`R11 ${label}: tarea más larga ${worst} ms`);
    expect(worst).toBeLessThanOrEqual(MAX_TASK_MS);
  });
}

test("R11: thousands of alternating changes do not block over 100 ms", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "«longtask» solo existe en Chromium.");
  test.slow();
  const lines = (odd: string) =>
    Array.from({ length: 6000 }, (_, at) => (at % 2 ? `${odd} ${at}` : `igual ${at}`)).join("\n");
  let last = Date.now();
  const step = (name: string) => {
    console.log(`  ${name}: ${Date.now() - last} ms`);
    last = Date.now();
  };
  await start(page, { "README.md": section(lines("mía")) });
  step("abrir");
  const install = entry(page, "Instalación");
  await install.getByRole("button", { name: "Las dos" }).click();
  step("las dos");
  await button(page, "Editar Instalación").click();
  step("editar");
  // No con `fill`: insertar 6.000 líneas en un campo le cuesta a Chromium 50 s, también sin Glosa.
  await install.getByRole("textbox").evaluate(
    (field, text) => {
      const area = field as HTMLTextAreaElement;
      area.setRangeText(text, 0, area.value.length);
      area.dispatchEvent(new Event("input", { bubbles: true }));
    },
    `## Instalación\n\n${lines("otra")}`,
  );
  step("escribir");
  const worst = await longest(page, async () => {
    await button(page, "Ver diferencias en Instalación").click();
    await expect(install.locator(".diff li").first()).toBeVisible({ timeout: 30_000 });
  });
  console.log(`R11 cambios alternos: tarea más larga ${worst} ms`);
  expect(worst).toBeLessThanOrEqual(MAX_TASK_MS);
});

async function bytesOf(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), button(page, name).click()]);
  return readFile((await file.path()) as string);
}

const ODD =
  "\uFEFF# Mío\r\tsolo CR\r\n\n## Instalación\n👩‍💻 con  espacios  \u2028mismo renglón\r\nsin salto final   ";

test("R12 R15: download and zip give the same bytes of an odd file, and yours when nothing is added", async ({
  page,
}) => {
  await start(page, { "README.md": ODD });
  const merged = await bytesOf(page, "Descargar README.md");
  await goToSection(page, "Exportar");
  const zipped = async () =>
    Buffer.from(
      unzipSync(new Uint8Array(await bytesOf(page, "Descargar el .zip")))[
        "README.md"
      ] as Uint8Array,
    );
  expect(await zipped()).toEqual(merged);
  await goToSection(page, "README");
  const added = page.locator("article[data-origin=generated]");
  await expect(added.first()).toBeVisible();
  for (const found of await added.all()) {
    await found.getByRole("button", { name: "No añadir", exact: true }).click();
  }
  await expect(page.getByText("No hay nada que añadir.")).toBeVisible();
  expect(await bytesOf(page, "Descargar README.md")).toEqual(Buffer.from(ODD, "utf8"));
  await goToSection(page, "Exportar");
  expect(await zipped()).toEqual(Buffer.from(ODD, "utf8"));
});
