// El sistema visual de la 1.7, probado sobre las pantallas de verdad: notas, llaves, letra y foco.
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { analyzeToReference, heading, openFolder, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const PAPER = { light: "rgb(243, 246, 245)", dark: "rgb(20, 32, 31)" };
const WIDE = [1360, 900];
const NARROW = [899, 360];

/** Llamadas seguidas, unas dentro de otras, sobre las mismas líneas y en una línea muy larga. */
const names = ["a", "b", "c", "d", "e", "f", "g"];
const notes = {
  "src/piezas.ts": names.map((name) => `export function ${name}(x) {}\n`).join(""),
  "src/notas.ts": [
    `import { ${names.join(", ")} } from "./piezas";`,
    "",
    "export function todo(x) {",
    "  a(x);",
    "  b(x);",
    "  c(x);",
    "",
    "  d(",
    "    e(x),",
    "    f(x),",
    "  );",
    "",
    `  g("${"abcdefghi ".repeat(150)}");`,
    "  throw new RangeError(",
    '    "fin",',
    "  );",
    "}",
    "",
  ].join("\n"),
};

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await openHome(page);
  await openFolder(page, notes);
  await analyzeToReference(page);
  await page.getByRole("main").getByRole("link", { name: "notas.ts", exact: true }).click();
  await page.getByRole("main").getByRole("link", { name: "todo", exact: true }).click();
  await expect(heading(page, "todo")).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

const annotated = (page: Page) => page.locator(".annotated");
const range = (block: Locator, name: string) => block.getByRole("button", { name, exact: true });

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Parejas de notas de un mismo bloque que se pisan o se salen. */
const collisions = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".annotated")].flatMap((block) => {
      const boxes = [...block.querySelectorAll(".annotated-note")]
        .map((node) => node.getBoundingClientRect())
        .sort((a, b) => a.top - b.top);
      const limit = block.getBoundingClientRect().bottom;
      return boxes.flatMap((box, i) => {
        const found: string[] = [];
        const previous = boxes[i - 1];
        if (previous && box.top < previous.bottom - 0.5) found.push(`${i} pisa`);
        if (box.bottom > limit + 1) found.push(`${i} se sale del bloque`);
        return found;
      });
    }),
  );

/** Distancia entre los extremos de cada llave vertical y los de sus líneas. */
const braceError = (page: Page) =>
  annotated(page).evaluate((element) => {
    const gutter = element.querySelector(".annotated-gutter")?.getBoundingClientRect();
    const paths = [...element.querySelectorAll<SVGPathElement>("path[data-brace]")];
    return Math.max(
      ...paths.map((path) => {
        const [from, to] = (path.dataset.brace ?? "").split("-");
        const first = element.querySelector(`[data-line="${from}"]`)?.getBoundingClientRect();
        const last = element.querySelector(`[data-line="${to}"]`)?.getBoundingClientRect();
        const d = path.getAttribute("d") ?? "";
        const top = Number(/^M[\d.]+ ([\d.]+)/.exec(d)?.[1]);
        const bottom = Number(/ ([\d.]+)M[^M]*$/.exec(d)?.[1]);
        if (!first || !last || !gutter) return 1000;
        return Math.max(
          Math.abs(gutter.top + top - (first.top + 3)),
          Math.abs(gutter.top + bottom - (last.bottom - 3)),
        );
      }),
    );
  });

for (const width of WIDE) {
  test(`puts the notes in the margin next to their braces at ${width} px`, async ({ page }) => {
    await open(page, width);
    const block = annotated(page);

    await expect(block).toHaveAttribute("data-layout", "margin");
    await expect(block.locator("path[data-brace]")).toHaveCount(8);
    await expect.poll(() => braceError(page)).toBeLessThan(1.5);
    const code = await block.getByRole("region").boundingBox();
    const note = await block.locator(".annotated-note").first().boundingBox();
    expect(note?.x).toBeGreaterThan((code?.x ?? 0) + (code?.width ?? 0));
    await expect(page.getByRole("button", { name: "Índice" })).toBeHidden();
    await expect(page.getByRole("navigation", { name: "Índice" })).toBeVisible();
    expect(await collisions(page)).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
}

for (const width of NARROW) {
  test(`puts each note right under its lines at ${width} px`, async ({ page }) => {
    await open(page, width);
    const block = annotated(page);

    await expect(block).toHaveAttribute("data-layout", "flow");
    const line = await block.locator('[data-line="4"]').boundingBox();
    const note = await block.locator('[data-note="4-4"]').boundingBox();
    const next = await block.locator('[data-line="5"]').boundingBox();
    expect(Math.abs((note?.y ?? 0) - ((line?.y ?? 0) + (line?.height ?? 0)))).toBeLessThan(1);
    expect(next?.y).toBeGreaterThanOrEqual((note?.y ?? 0) + (note?.height ?? 0) - 1);
    await expect(block.locator(".annotated-flow-brace").first()).toBeVisible();
    await expect(block.locator(".annotated-gutter")).toBeHidden();
    expect(await collisions(page)).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test(`returns the focus after closing the index with the mouse at ${width} px`, async ({
    page,
  }) => {
    await open(page, width);
    const opener = page.getByRole("button", { name: "Índice" });
    await opener.click();

    await page.getByRole("button", { name: "Cerrar" }).click();

    await expect(opener).toBeFocused();
  });

  test(`skips to the content without changing the fragment at ${width} px`, async ({ page }) => {
    await open(page, width);
    const url = page.url();
    const skip = page.getByRole("link", { name: "Saltar al contenido" });

    await skip.focus();
    await skip.press("Enter");

    await expect(page.getByRole("main")).toBeFocused();
    expect(page.url()).toBe(url);
  });
}

test("lays the notes out again when the window crosses 900 px, keeping the choice", async ({
  page,
}) => {
  await open(page, 1360);
  const block = annotated(page);
  const chosen = range(block, "Líneas 14 a 16");
  await chosen.focus();
  await chosen.press("Enter");

  for (const [width, layout] of [
    [899, "flow"],
    [900, "margin"],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(block).toHaveAttribute("data-layout", layout);
    await expect(chosen).toBeFocused();
    await expect(chosen).toHaveAttribute("aria-pressed", "true");
    await expect(block.locator("[data-line][data-active]")).toHaveCount(3);
    await expect.poll(() => collisions(page)).toEqual([]);
  }
});

for (const width of [1360, 360]) {
  test(`chooses one note at a time with the keyboard at ${width} px`, async ({ page }) => {
    await open(page, width);
    const block = annotated(page);
    const first = range(block, "Línea 4");
    const second = range(block, "Líneas 14 a 16");

    await first.focus();
    await first.press("Enter");
    await expect(block.locator("[data-line][data-active]")).toHaveCount(1);
    await expect(block.locator('[data-line="4"]')).toHaveCSS(
      "background-color",
      "rgb(227, 239, 236)",
    );
    await second.focus();
    await second.press("Enter");

    await expect(block.locator("[data-line][data-active]")).toHaveCount(3);
    await expect(first).toHaveAttribute("aria-pressed", "false");
  });

  test(`scrolls a long line inside its block at ${width} px`, async ({ page }) => {
    await open(page, width);
    const block = annotated(page);
    const region = block.getByRole("region");
    const note = block.locator('[data-note="13-13"]');
    await region.scrollIntoViewIfNeeded();
    const before = await note.boundingBox();

    await region.evaluate((element) => {
      element.scrollLeft = 4000;
    });

    expect(await region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(1000);
    expect(await note.boundingBox()).toEqual(before);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
}

test("makes everything that is pressed at least 44 px tall", async ({ page }) => {
  const short = () =>
    page
      .locator("button, nav a, summary, header a:not([href='#contenido']), main a")
      .evaluateAll((nodes) =>
        nodes
          // Los enlaces dentro de una frase, como los de las notas, no cuentan (1.7, R15).
          .filter(
            (node) => !node.closest("[data-note] li, main p > a.underline:not([class*=min-h])"),
          )
          .map((node) => ({ text: node.textContent, height: node.getBoundingClientRect().height }))
          .filter(({ height }) => height > 0 && height < 44),
      );
  await open(page, 1360);
  expect(await short()).toEqual([]);
  await page.setViewportSize({ width: 360, height: 900 });
  await page.getByRole("button", { name: "Índice" }).click();
  expect(await short()).toEqual([]);
  await page.goto("/no-existe");
  expect(await short()).toEqual([]);
});

test("has no text under 14 px, or 13 for code at 360 px", async ({ page }) => {
  await open(page, 1360);
  for (const width of [1360, 360]) {
    await page.setViewportSize({ width, height: 900 });
    const small = await page.evaluate((narrow) => {
      return [...document.querySelectorAll("body *:not(script):not(style)")]
        .filter((node) =>
          [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent?.trim()),
        )
        .filter((node) => {
          const size = Number.parseFloat(getComputedStyle(node).fontSize);
          return size < (narrow && node.closest("pre") ? 13 : 14);
        })
        .map((node) => node.textContent);
    }, width === 360);
    expect(small).toEqual([]);
  }
});

test("has no transitions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, 1360);

  const moving = await page.evaluate(() =>
    [...document.querySelectorAll("body *")]
      .map((node) => getComputedStyle(node))
      .filter((style) => style.transitionDuration !== "0s" || style.animationName !== "none")
      .map((style) => `${style.transitionProperty} ${style.animationName}`),
  );

  expect(moving).toEqual([]);
});

test("still shows braces and chosen lines with forced colors", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit no tiene modo de colores forzados");
  await page.emulateMedia({ forcedColors: "active" });
  await open(page, 1360);
  const block = annotated(page);

  await range(block, "Líneas 14 a 16").click();

  await expect(block.locator("path[data-brace]")).toHaveCount(8);
  await expect(block.locator('[data-line="14"]')).toHaveCSS("border-left-width", "4px");
});

for (const width of [320, 680, 1360]) {
  test(`covers nothing at ${width} px with text at 200 %`, async ({ page }) => {
    await open(page, width);
    // Por CSSOM: una hoja inyectada la bloquearía la CSP.
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await expect(page.locator("html")).toHaveCSS("font-size", "32px");

    await expect.poll(() => collisions(page)).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
}

test("follows the system theme without reloading", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, 1360);
  await expect(page.locator("body")).toHaveCSS("background-color", PAPER.light);

  await page.emulateMedia({ colorScheme: "dark" });

  await expect(page.locator("body")).toHaveCSS("background-color", PAPER.dark);
  await expect(heading(page, "todo")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("serves its own fonts, within 200 kB, and asks nothing of other origins", async ({
  page,
  watch,
  baseURL,
}) => {
  await open(page, 1360);
  const fonts = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((entry) => entry.name.endsWith(".woff2"))
      .map((entry) => (entry as PerformanceResourceTiming).decodedBodySize),
  );

  expect(fonts.length).toBeGreaterThan(0);
  expect(fonts.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(200_000);
  expect(watch.requests.filter((url) => new URL(url).origin !== baseURL)).toEqual([]);
});

test("leaves the focus on the current section when the window widens past the panel", async ({
  page,
}) => {
  await open(page, 899);
  await page.getByRole("button", { name: "Índice" }).click();

  await page.setViewportSize({ width: 900, height: 900 });

  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("link", { name: "Referencia" }).first()).toBeFocused();
});

test("R15: keeps every project name away from translators", async ({ page }) => {
  await open(page, 1360);

  const exposed = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const found: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      if (!/notas\.ts|piezas|todo\b|RangeError/.test(text)) continue;
      if (!node.parentElement?.closest("[translate='no'], script")) found.push(text);
    }
    return found;
  });

  expect(exposed).toEqual([]);
});

test("R15: makes the link back home of the 404 at least 44 px tall", async ({ page }) => {
  await page.goto("/no-existe");

  const box = await page.getByRole("link", { name: "Volver al inicio" }).boundingBox();

  expect(box?.height).toBeGreaterThanOrEqual(44);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("R17: has no samples page any more", async ({ request }) => {
    expect((await request.get("/muestras")).status()).toBe(404);
  });
});
