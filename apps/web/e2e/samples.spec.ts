import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, isHydrated, test } from "./fixtures.ts";

// `/muestras` es provisional: estas pruebas del sistema visual se mueven con sus piezas en la 1.10.

const PAPER = { light: "rgb(243, 246, 245)", dark: "rgb(20, 32, 31)" };
const WIDE = [1360, 900];
const NARROW = [899, 360];

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/muestras");
  await expect.poll(() => isHydrated(page)).toBe(true);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

const block = (page: Page, name: string): Locator =>
  page.locator(".annotated", { has: page.getByRole("region", { name, exact: true }) });

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Parejas de notas de un mismo bloque que se pisan o están desordenadas. */
const collisions = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".annotated")].flatMap((annotated, blockIndex) => {
      const margin = annotated.getAttribute("data-layout") === "margin";
      // En el margen van por la altura de la punta de su llave (R9); debajo de las líneas, en el
      // orden del documento.
      const tip = (node: Element) => {
        const id = node.getAttribute("data-note");
        const path = annotated.querySelector(`path[data-brace="${id}"]`)?.getAttribute("d");
        const found = /M[\d.]+ ([\d.]+)C/.exec(path ?? "");
        return found ? Number(found[1]) : Number.POSITIVE_INFINITY;
      };
      const nodes = [...annotated.querySelectorAll(".annotated-note")];
      if (margin) nodes.sort((a, b) => tip(a) - tip(b));
      const notes = nodes.map((node) => node.getBoundingClientRect());
      const limit = annotated.getBoundingClientRect().bottom;
      return notes.flatMap((note, i) => {
        const found: string[] = [];
        const previous = notes[i - 1];
        if (previous && note.top < previous.bottom - 0.5) found.push(`${blockIndex}: ${i} pisa`);
        if (note.bottom > limit + 1) found.push(`${blockIndex}: ${i} se sale del bloque`);
        return found;
      });
    }),
  );

/** Distancia entre los extremos de cada llave vertical y los de sus líneas. */
const braceErrors = (annotated: Locator, ranges: Record<string, [number, number]>) =>
  annotated.evaluate((element, expected) => {
    return Object.entries(expected).map(([id, [from, to]]) => {
      const path = element.querySelector<SVGPathElement>(`path[data-brace="${id}"]`);
      const first = element.querySelector(`[data-line="${from}"]`)?.getBoundingClientRect();
      const last = element.querySelector(`[data-line="${to}"]`)?.getBoundingClientRect();
      const gutter = element.querySelector(".annotated-gutter")?.getBoundingClientRect();
      const d = path?.getAttribute("d") ?? "";
      // Empieza en `Mx y1` y la llave acaba en el último punto antes del segundo `M`.
      const top = Number(/^M[\d.]+ ([\d.]+)/.exec(d)?.[1]);
      const bottom = Number(/ ([\d.]+)M[^M]*$/.exec(d)?.[1]);
      if (!first || !last || !gutter) return 1000;
      return Math.max(
        Math.abs(gutter.top + top - (first.top + 3)),
        Math.abs(gutter.top + bottom - (last.bottom - 3)),
      );
    });
  }, ranges);

const slug = { diacritics: [10, 11], dashes: [13, 14], unique: [22, 26] } as const;

for (const width of WIDE) {
  test(`puts the notes in the margin next to their braces at ${width} px`, async ({ page }) => {
    await open(page, width);
    const annotated = block(page, "Código de slug.js");

    await expect(annotated).toHaveAttribute("data-layout", "margin");
    const errors = await braceErrors(annotated, structuredClone(slug) as never);
    expect(Math.max(...errors)).toBeLessThan(1.5);
    const code = await annotated.getByRole("region").boundingBox();
    const note = await annotated.locator(".annotated-note").first().boundingBox();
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
    const annotated = block(page, "Código de slug.js");

    await expect(annotated).toHaveAttribute("data-layout", "flow");
    const line = await annotated.locator('[data-line="11"]').boundingBox();
    const note = await annotated.locator('[data-note="diacritics"]').boundingBox();
    const next = await annotated.locator('[data-line="12"]').boundingBox();
    expect(Math.abs((note?.y ?? 0) - ((line?.y ?? 0) + (line?.height ?? 0)))).toBeLessThan(1);
    expect(next?.y).toBeGreaterThanOrEqual((note?.y ?? 0) + (note?.height ?? 0) - 1);
    await expect(annotated.locator(".annotated-flow-brace").first()).toBeVisible();
    await expect(annotated.locator(".annotated-gutter")).toBeHidden();
    expect(await collisions(page)).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test(`opens the index, closes it with Escape and returns the focus at ${width} px`, async ({
    page,
  }) => {
    await open(page, width);
    const opener = page.getByRole("button", { name: "Índice" });
    const panel = page.getByRole("dialog", { name: "Índice" });
    await opener.focus();

    await opener.press("Enter");
    await expect(panel).toBeVisible();
    await expect(opener).toHaveAttribute("aria-expanded", "true");

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();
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
}

test("lays the notes out again when the window crosses 900 px", async ({ page }) => {
  await open(page, 1360);
  const annotated = block(page, "Código de slug.js");
  await expect(annotated).toHaveAttribute("data-layout", "margin");

  await page.setViewportSize({ width: 899, height: 900 });
  await expect(annotated).toHaveAttribute("data-layout", "flow");
  await expect.poll(() => collisions(page)).toEqual([]);

  await page.setViewportSize({ width: 900, height: 900 });
  await expect(annotated).toHaveAttribute("data-layout", "margin");
  await expect.poll(() => collisions(page)).toEqual([]);
});

for (const width of [1360, 360]) {
  test(`chooses one note at a time with the keyboard at ${width} px`, async ({ page }) => {
    await open(page, width);
    const annotated = block(page, "Código de slug.js");
    const first = annotated.getByRole("button", { name: "Líneas 10 a 11" });
    const second = annotated.getByRole("button", { name: "Líneas 22 a 26" });

    await first.focus();
    await first.press("Enter");
    await expect(annotated.locator("[data-line][data-active]")).toHaveCount(2);
    await expect(annotated.locator('[data-line="10"]')).toHaveCSS(
      "background-color",
      "rgb(227, 239, 236)",
    );

    await second.focus();
    await second.press("Enter");
    await expect(annotated.locator("[data-line][data-active]")).toHaveCount(5);
    await expect(first).toHaveAttribute("aria-pressed", "false");
    const thick =
      width === 360
        ? annotated.locator('[data-note="unique"] .annotated-flow-brace line')
        : annotated.locator('path[data-brace="unique"]');
    if (width === 360) await expect(thick).toHaveCSS("stroke-width", "2.5px");
    else await expect(thick).toHaveAttribute("stroke-width", "2.5");
  });

  test(`scrolls a long line inside its block at ${width} px`, async ({ page }) => {
    await open(page, width);
    const annotated = block(page, "Ejemplo con una línea muy larga");
    const region = annotated.getByRole("region");
    const note = annotated.locator(".annotated-note");
    const brace =
      width === 360
        ? annotated.locator(".annotated-flow-brace")
        : annotated.locator("path[data-brace]");
    await region.scrollIntoViewIfNeeded();
    const before = [await note.boundingBox(), await brace.boundingBox()];

    await region.evaluate((element) => {
      element.scrollLeft = 4000;
    });

    expect(await region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(1000);
    expect([await note.boundingBox(), await brace.boundingBox()]).toEqual(before);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
}

test("draws no brace for bad ranges and no margin without notes", async ({ page }) => {
  await open(page, 1360);

  const invalid = block(page, "Ejemplo con rangos que no valen");
  await expect(invalid.locator("path")).toHaveCount(0);
  await expect(invalid.getByText("Líneas 25 a 22")).toBeVisible();
  await expect(invalid.getByText("Líneas 90 a 95")).toBeVisible();

  const plain = block(page, "Ejemplo sin notas");
  await expect(plain).toHaveCSS("padding-right", "0px");
});

/** Lo que se pulsa y mide menos de 44 px. Los enlaces dentro de un texto no cuentan (R15). */
const shortTargets = (page: Page) =>
  page
    .locator("button, nav a, summary, header a:not([href='#contenido']), main a")
    .evaluateAll((nodes) =>
      nodes
        .filter(
          (node) =>
            !node.matches("main a") ||
            ![...(node.parentElement?.childNodes ?? [])].some(
              (sibling) => sibling.nodeType === 3 && sibling.textContent?.trim(),
            ),
        )
        .map((node) => ({ text: node.textContent, height: node.getBoundingClientRect().height }))
        .filter(({ height }) => height > 0 && height < 44),
    );

test("makes everything that is pressed at least 44 px tall", async ({ page }) => {
  for (const width of [1360, 360]) {
    await open(page, width);
    if (width === 360) await page.getByRole("button", { name: "Índice" }).click();
    expect(await shortTargets(page)).toEqual([]);
  }
  await page.goto("/no-existe");
  expect(await shortTargets(page)).toEqual([]);
});

test("has no text under 14 px, or 13 for code at 360 px", async ({ page }) => {
  for (const width of [1360, 360]) {
    await open(page, width);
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
  const annotated = block(page, "Código de slug.js");

  await annotated.getByRole("button", { name: "Líneas 22 a 26" }).click();

  await expect(annotated.locator("path[data-brace]")).toHaveCount(3);
  await expect(annotated.locator('[data-line="22"]')).toHaveCSS("border-left-width", "4px");
  await expect(page.locator("progress")).toHaveCount(2);
  for (const bar of await page.locator("progress").all()) {
    await expect(bar).toHaveCSS("appearance", "auto");
  }
});

for (const [width, height] of [
  [320, 640],
  [680, 480],
  [1360, 900],
] as const) {
  test(`covers nothing at ${width} px with text at 200 %`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/muestras");
    await expect.poll(() => isHydrated(page)).toBe(true);
    // Por CSSOM: una hoja inyectada la bloquearía la CSP.
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await expect(page.locator("html")).toHaveCSS("font-size", "32px");

    await expect.poll(() => collisions(page)).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1360, 360]) {
    test(`has no accessibility issues at ${width} px in ${colorScheme} mode`, async ({
      page,
      watch,
    }) => {
      await page.emulateMedia({ colorScheme });
      await open(page, width);
      await block(page, "Código de slug.js")
        .getByRole("button", { name: "Líneas 22 a 26" })
        .click();

      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      if (width === 360) {
        await page.getByRole("button", { name: "Índice" }).click();
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      }
      expect(await watch.violations()).toEqual([]);
    });
  }
}

test("follows the system theme without reloading", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, 1360);
  await expect(page.locator("body")).toHaveCSS("background-color", PAPER.light);
  await page.evaluate(() => {
    document.body.dataset.same = "yes";
  });

  await page.emulateMedia({ colorScheme: "dark" });

  await expect(page.locator("body")).toHaveCSS("background-color", PAPER.dark);
  await expect(page.locator("body")).toHaveAttribute("data-same", "yes");
});

test("serves its own fonts, within 200 kB, and asks nothing of other origins", async ({
  page,
  watch,
  baseURL,
}) => {
  for (const path of ["/", "/muestras"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const fonts = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => entry.name.endsWith(".woff2"))
        .map((entry) => (entry as PerformanceResourceTiming).decodedBodySize),
    );
    expect(fonts.length, path).toBeGreaterThan(0);
    expect(
      fonts.reduce((sum, size) => sum + size, 0),
      path,
    ).toBeLessThanOrEqual(200_000);
  }

  expect(watch.requests.filter((url) => new URL(url).origin !== baseURL)).toEqual([]);
});

test("is linked from nowhere and asks not to be indexed", async ({ page }) => {
  for (const path of ["/", "/no-existe", "/laboratorio"]) {
    await page.goto(path);
    await expect(page.locator('a[href*="muestras"]')).toHaveCount(0);
  }

  await page.goto("/muestras");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("shows the general error page in Spanish and can retry", async ({ page }) => {
  await open(page, 1360);

  await page.getByRole("button", { name: "Provocar un fallo" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Algo ha fallado" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Volver al inicio" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByRole("button", { name: "Provocar un fallo" })).toBeVisible();
});

for (const width of NARROW) {
  test(`R11: stays at the target of a link followed from the index at ${width} px`, async ({
    page,
  }) => {
    await open(page, width);
    // Las muestras no tienen destinos lejanos: se le da a «Cobertura» el último bloque.
    await page.evaluate(() => {
      const last = document.querySelector("main")?.lastElementChild;
      if (last) last.id = "cobertura";
    });
    const opener = page.getByRole("button", { name: "Índice" });
    await opener.click();

    await page.getByRole("dialog").getByRole("link", { name: "Cobertura" }).click();

    await expect(opener).toHaveAttribute("aria-expanded", "false");
    await expect(opener).not.toBeFocused();
    await expect(page).toHaveURL(/#cobertura$/);
    await expect(page.locator("#cobertura")).toBeInViewport();
  });
}

for (const width of WIDE) {
  test(`R9: joins every note to its brace at the height of its range at ${width} px`, async ({
    page,
  }) => {
    await open(page, width);
    await expect(block(page, "Código de slug.js").locator("path[data-brace]")).toHaveCount(3);

    const gaps = await page.evaluate(() =>
      [...document.querySelectorAll(".annotated")].flatMap((annotated) =>
        [...annotated.querySelectorAll<SVGPathElement>("path[data-brace]")].map((path) => {
          const gutter = annotated.querySelector(".annotated-gutter")?.getBoundingClientRect();
          const text = annotated
            .querySelector(`[data-note="${path.dataset.brace}"] button span`)
            ?.getBoundingClientRect();
          const end = Number(path.getAttribute("d")?.split(" ").at(-1));
          if (!gutter || !text) return 1000;
          return Math.abs(gutter.top + end - (text.top + text.height / 2));
        }),
      ),
    );

    expect(Math.max(...gaps)).toBeLessThan(1.5);
  });
}

for (const width of WIDE) {
  test(`R9: keeps nested notes level with the tips of their braces at ${width} px`, async ({
    page,
  }) => {
    await open(page, width);
    const annotated = block(page, "Ejemplo con notas anidadas");
    await expect(annotated.locator("path[data-brace]")).toHaveCount(4);

    const found = await annotated.evaluate((element) => {
      const gutter = element.querySelector(".annotated-gutter")?.getBoundingClientRect();
      return [...element.querySelectorAll(".annotated-note")].map((note) => {
        const id = note.getAttribute("data-note");
        const d = element.querySelector(`path[data-brace="${id}"]`)?.getAttribute("d") ?? "";
        const tip = Number(/M[\d.]+ ([\d.]+)C/.exec(d)?.[1]);
        const text = note.querySelector("button span")?.getBoundingClientRect();
        const middle = (text?.top ?? 0) + (text?.height ?? 0) / 2;
        return { id, tip, gap: Math.abs((gutter?.top ?? 0) + tip - middle) };
      });
    });

    expect(Math.max(...found.map(({ gap }) => gap))).toBeLessThan(1.5);
    // El documento sigue el orden de la última línea; el margen, el de las puntas.
    expect(found.map(({ id }) => id)).toEqual(["filter", "group", "result", "whole"]);
    const byTip = [...found].sort((a, b) => a.tip - b.tip).map(({ id }) => id);
    expect(byTip).toEqual(["filter", "group", "whole", "result"]);
  });
}

test("R9: keeps every range button inside its block", async ({ page }) => {
  await open(page, 1360);
  const annotated = block(page, "Ejemplo con notas seguidas");
  await expect(annotated).toHaveAttribute("data-layout", "margin");

  const top = (await annotated.boundingBox())?.y ?? 0;
  const button = await annotated.getByRole("button", { name: "Línea 21" }).boundingBox();

  expect(button?.y).toBeGreaterThanOrEqual(top - 0.5);
});

for (const width of NARROW) {
  test(`skips to the content without changing the fragment at ${width} px`, async ({ page }) => {
    await open(page, width);
    await page.evaluate(() => {
      location.hash = "estado";
    });
    const skip = page.getByRole("link", { name: "Saltar al contenido" });

    await skip.focus();
    await skip.press("Enter");

    await expect(page.getByRole("main")).toBeFocused();
    await expect(page).toHaveURL(/#estado$/);
  });
}

test("leaves the focus on the current section when the window widens past the panel", async ({
  page,
}) => {
  await open(page, 899);
  await page.getByRole("button", { name: "Índice" }).click();

  await page.setViewportSize({ width: 900, height: 900 });

  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("link", { name: "Referencia" })).toBeFocused();
});

test("R10: keeps the chosen note and the focus when crossing 900 px", async ({ page }) => {
  await open(page, 1360);
  const annotated = block(page, "Código de slug.js");
  const chosen = annotated.getByRole("button", { name: "Líneas 22 a 26" });
  await chosen.focus();
  await chosen.press("Enter");

  for (const [width, layout] of [
    [899, "flow"],
    [900, "margin"],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(annotated).toHaveAttribute("data-layout", layout);
    await expect(chosen).toBeFocused();
    await expect(chosen).toHaveAttribute("aria-pressed", "true");
    await expect(annotated.locator("[data-line][data-active]")).toHaveCount(5);
  }
});

test("R14: keeps every file name of the samples away from translators", async ({ page }) => {
  await open(page, 1360);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("slug.js");

  const exposed = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const found: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      if (!/\w\.(js|jsx|cjs|ts)\b/.test(text)) continue;
      if (!node.parentElement?.closest("[translate='no'], script")) found.push(text);
    }
    return found;
  });

  expect(exposed).toEqual([]);
});

test("R14: keeps the file names of the lab report away from translators", async ({ page }) => {
  await page.goto("/laboratorio");
  await expect.poll(() => isHydrated(page)).toBe(true);
  await page.getByTestId("files").setInputFiles(
    ["secreto-cliente.js", "datos-privados.xyz"].map((name) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from("export const a = 1;\n"),
    })),
  );
  await page.getByRole("button", { name: "Analizar" }).click();
  await expect(page.getByText("datos-privados.xyz").first()).toBeAttached();
  await expect(page.getByTestId("lab-report")).toHaveAttribute("data-run", "1");

  const exposed = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const found: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      if (!/secreto-cliente|datos-privados/.test(text)) continue;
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

test("R15: makes the link next to the retry button at least 44 px tall", async ({ page }) => {
  await open(page, 1360);
  await page.getByRole("button", { name: "Provocar un fallo" }).click();

  const link = page.getByRole("link", { name: "Volver al inicio" });
  await expect(link).toBeVisible();

  expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("still skips to the content", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("/muestras");
    const skip = page.getByRole("link", { name: "Saltar al contenido" });

    await skip.focus();
    await skip.press("Enter");

    await expect(page).toHaveURL(/#contenido$/);
  });

  for (const width of [1360, 360]) {
    test(`reads every note with its range and none on top at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/muestras");

      const annotated = block(page, "Código de slug.js");
      await expect(annotated.getByText("Líneas 10 a 11")).toBeVisible();
      await expect(annotated.getByText("Separa cada letra de su tilde")).toBeVisible();
      expect(await collisions(page)).toEqual([]);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
    });
  }
});
