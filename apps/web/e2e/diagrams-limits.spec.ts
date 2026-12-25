/** Límites del lienzo (2.8). Los de navegador de escritorio se saltan en el móvil, sin ratón. */
import type { Page } from "@playwright/test";
import { goToSection, heading } from "./app.ts";
import { box, canvas, grid, muteLayout, openDiagram, openProject, SHOP, seen } from "./diagrams.ts";
import { expect, test } from "./fixtures.ts";

const SLACK = process.env.CI ? 3 : 1;
const percent = (page: Page) => page.locator("[data-percent]");
const onlyChromium = ({ browserName, isMobile }: { browserName: string; isMobile?: boolean }) =>
  test.skip(browserName !== "chromium" || isMobile === true, "Ratón y medidas, en Chromium");

/** El foco está en una caja y esta se ve entera dentro del lienzo y de la ventana. */
const focusedInView = (page: Page) =>
  page.evaluate(() => {
    const item = document.activeElement?.closest("[data-item]");
    if (!item) return "el foco no está en una caja";
    const inner = (item.querySelector(".dg-box") ?? item).getBoundingClientRect();
    const outer = (document.querySelector(".dg-canvas") as Element).getBoundingClientRect();
    const sides = [
      inner.left >= outer.left - 1 && inner.right <= outer.right + 1,
      inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1,
      inner.top >= -1 && inner.bottom <= window.innerHeight + 1,
    ];
    return sides.every(Boolean) ? "entera" : `fuera: lienzo x, lienzo y, ventana = ${sides}`;
  });

test("R1: several layouts cancelled in a row and a project left half way leave no spare worker", async ({
  page,
}) => {
  await muteLayout(page);
  await openProject(page, SHOP);
  await goToSection(page, "Diagramas");
  for (let i = 0; i < 3; i += 1) {
    await page.getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: "Colocar otra vez" }).click();
  }
  // El del motor y el que coloca, como mucho.
  await expect.poll(() => page.workers().length).toBeLessThanOrEqual(2);
  await goToSection(page, "Cobertura");
  await goToSection(page, "Diagramas");
  await goToSection(page, "Cobertura");
  await expect.poll(() => page.workers().length).toBeLessThanOrEqual(2);
  await page.evaluate(() => Object.assign(window, { answer: true }));
  await goToSection(page, "Diagramas");
  await expect(canvas(page)).toBeVisible();
});

test("R16 R1: after cancelling offline, the new worker still places the diagram", async ({
  page,
  context,
  browserName,
}) => {
  // Comprobado también apagando el servidor de verdad, en Chromium y WebKit.
  test.skip(browserName !== "chromium", "Sin red, en Chromium");
  await muteLayout(page);
  await openProject(page, SHOP);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await goToSection(page, "Diagramas");
  await page.getByRole("button", { name: "Cancelar" }).click();
  await page.evaluate(() => Object.assign(window, { answer: true }));
  await page.getByRole("button", { name: "Colocar otra vez" }).click();
  await expect(canvas(page)).toBeVisible();
});

for (const reload of [false, true]) {
  const name = reload ? "after reloading the page, " : "";
  test(`R10: ${name}back returns to the same place and box`, async ({ page, watch }) => {
    await openProject(page, SHOP);
    await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
    await openDiagram(page);
    if (reload) {
      await page.reload();
      await expect(canvas(page)).toBeVisible({ timeout: 30_000 });
    }
    await box(page, "stock").focus();
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    const before = await seen(page);
    await page.keyboard.press("Enter");
    await expect(heading(page, "stock.ts")).toBeVisible();
    await page.goBack();
    await expect(canvas(page)).toBeVisible();
    await expect.poll(() => seen(page)).toBe(before);
    await expect(box(page, "stock")).toBeFocused();
    expect(new URL(page.url()).search).toBe("");
    expect(await watch.violations()).toEqual([]);
  });
}

test("R10: a second back, after going forward, also puts the focus on the box", async ({
  page,
}) => {
  await openProject(page, SHOP);
  await openDiagram(page);
  await box(page, "stock").focus();
  await page.keyboard.press("Enter");
  await expect(heading(page, "stock.ts")).toBeVisible();
  await page.goBack();
  await expect(box(page, "stock")).toBeFocused();
  await page.goForward();
  await expect(heading(page, "stock.ts")).toBeVisible();
  await page.goBack();
  await expect(box(page, "stock")).toBeFocused();
});

test("R5 R10: drag released outside, other buttons, Ctrl and wheel over a box and the limits", async ({
  page,
  context,
  browserName,
  isMobile,
}) => {
  onlyChromium({ browserName, isMobile });
  await openProject(page, SHOP);
  await openDiagram(page);
  await canvas(page).evaluate((node) => node.scrollIntoView({ block: "center" }));
  const target = (await box(page, "orders").boundingBox()) as { x: number; y: number };
  const [x, y] = [target.x + 10, target.y + 10];

  // Se suelta fuera del lienzo: luego, moverse no lo arrastra.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, 5, { steps: 4 });
  await page.mouse.up();
  const after = await seen(page);
  await page.mouse.move(x, y, { steps: 4 });
  expect(await seen(page)).toBe(after);
  await expect(heading(page, "Diagramas")).toBeVisible();

  await page.getByRole("button", { name: "Ver entero" }).click();
  await box(page, "orders").click({ button: "right" });
  await page.keyboard.press("Escape");
  await box(page, "orders").click({ button: "middle" });
  await expect(heading(page, "Diagramas")).toBeVisible();
  expect(context.pages()).toHaveLength(1);

  // `Ctrl` y la rueda encima de una caja amplían y no abren.
  await box(page, "orders").hover();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await expect(percent(page)).not.toHaveText("100 %");
  await page.keyboard.up("Control");
  await expect(heading(page, "Diagramas")).toBeVisible();

  const zoomIn = page.getByRole("button", { name: "Ampliar" });
  for (let i = 0; i < 12; i += 1) await zoomIn.click();
  await expect(percent(page)).toHaveText("400 %");
  const zoomOut = page.getByRole("button", { name: "Alejar" });
  for (let i = 0; i < 22; i += 1) await zoomOut.click();
  await expect(percent(page)).toHaveText("10 %");

  // Tras arrastrar, el siguiente clic sí abre.
  await page.getByRole("button", { name: "Ver entero" }).click();
  await box(page, "orders").click();
  await expect(heading(page, "orders.ts")).toBeVisible();
});

test("R9 R11: a long walk with the keys never loses the focus nor leaves it off the canvas", async ({
  page,
  browserName,
  isMobile,
}) => {
  onlyChromium({ browserName, isMobile });
  await openProject(page, grid(40, 80));
  await openDiagram(page);
  await canvas(page).evaluate((node) => node.scrollIntoView({ block: "start" }));
  await canvas(page).locator('[tabindex="0"]').focus();
  const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "End", "+", "-", "0", "Home"];
  for (let i = 0; i < 60; i += 1) {
    const key = keys[(i * 7 + (i >> 3)) % keys.length] as string;
    await page.keyboard.press(i % 11 === 5 && key.startsWith("Arrow") ? `Shift+${key}` : key);
    await expect.poll(() => focusedInView(page), { message: `paso ${i}: ${key}` }).toBe("entera");
  }
  await expect(canvas(page).locator('[tabindex="0"]')).toHaveCount(1);
});

test("R11: tabbing into the canvas and going to the last box leaves it in the window", async ({
  page,
  browserName,
  isMobile,
}) => {
  onlyChromium({ browserName, isMobile });
  await openProject(page, grid(40, 80));
  await openDiagram(page);
  await page.getByRole("button", { name: "Ver entero" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("End");
  await expect.poll(() => focusedInView(page)).toBe("entera");
});

test("R11: turning or resizing the window keeps the focused box on screen", async ({
  page,
  browserName,
  isMobile,
}) => {
  onlyChromium({ browserName, isMobile });
  await openProject(page, grid(40, 80));
  await openDiagram(page);
  await canvas(page).locator('[tabindex="0"]').focus();
  await page.keyboard.press("End");
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("+");
  await canvas(page).evaluate((node) => node.scrollIntoView({ block: "center" }));
  await expect.poll(() => focusedInView(page)).toBe("entera");
  const width = () => canvas(page).evaluate((node) => node.getBoundingClientRect().width);
  await page.setViewportSize({ width: 360, height: 700 });
  await expect.poll(width).toBeLessThan(360);
  await canvas(page).evaluate((node) => node.scrollIntoView({ block: "center" }));
  await expect.poll(() => focusedInView(page)).toBe("entera");
});

test("R7: with a box highlighted, every text of the canvas keeps 4.5 to 1 in both themes", async ({
  page,
  browserName,
  isMobile,
}) => {
  onlyChromium({ browserName, isMobile });
  await openProject(page, SHOP);
  await openDiagram(page);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await box(page, "main").hover();
    await expect(canvas(page).locator('[data-item][data-tone="dim"]')).not.toHaveCount(0);
    const worst = await page.evaluate(() => {
      const channels = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number).slice(0, 3);
      const light = (color: string) => {
        const [r = 0, g = 0, b = 0] = channels(color).map((value) => {
          const part = value / 255;
          return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      let worst = Number.POSITIVE_INFINITY;
      for (const text of document.querySelectorAll(".dg-canvas [data-item] text")) {
        const item = text.closest("[data-item]") as Element;
        const back = getComputedStyle(item.querySelector(".dg-box") as Element).fill;
        for (let at: Element | null = text; at; at = at.parentElement) {
          if (getComputedStyle(at).opacity !== "1") return 0;
        }
        const [high, low] = [light(getComputedStyle(text).fill), light(back)].sort((a, b) => b - a);
        worst = Math.min(worst, ((high as number) + 0.05) / ((low as number) + 0.05));
      }
      return worst;
    });
    console.log(`R7 ${colorScheme}: el peor contraste, ${worst.toFixed(2)}`);
    expect(worst).toBeGreaterThanOrEqual(4.5);
  }
});

test("one module: centred, and the table says there are no relations", async ({ page }) => {
  await openProject(page, { "solo.ts": "export const a = 1;\n" });
  await openDiagram(page);
  await expect(page.getByText("1 caja y 0 líneas.")).toBeVisible();
  const offset = () =>
    page.evaluate(() => {
      const outer = (document.querySelector(".dg-canvas") as Element).getBoundingClientRect();
      const inner = (document.querySelector(".dg-box") as Element).getBoundingClientRect();
      return Math.max(
        Math.abs(outer.left + outer.width / 2 - (inner.left + inner.width / 2)),
        Math.abs(outer.top + outer.height / 2 - (inner.top + inner.height / 2)),
      );
    });
  await expect.poll(offset).toBeLessThanOrEqual(2);
  await page.getByRole("button", { name: "Ver como tabla" }).click();
  await expect(page.getByText("No hay relaciones entre estas cajas.")).toBeVisible();
});

test("R15: hostile and very long names, drawn and in the table, at 360 px and large text", async ({
  page,
  watch,
}) => {
  const names = [
    "<img src=x onerror=alert(1)>",
    '"><script>alert(2)<', // sin barra: sería una carpeta
    "\u202Egnp.exe",
    "\u{1F4A5}".repeat(40),
    "w".repeat(1000),
    "secreto-ñandú",
  ];
  const files: Record<string, string> = {};
  for (const [i, name] of names.entries()) {
    const next = names[(i + 1) % names.length] as string;
    files[`${name}.ts`] = `import './${next}';\nexport const v = ${i};\n`;
  }
  const dialogs: string[] = [];
  const logs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  page.on("console", (message) => logs.push(message.text()));
  await openProject(page, files);
  await openDiagram(page);
  await page.setViewportSize({ width: 360, height: 780 });
  const overflow = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  await expect.poll(overflow).toBeLessThanOrEqual(0);
  await expect(canvas(page).locator("img, script")).toHaveCount(0);
  await page.getByRole("button", { name: "Ver como tabla" }).click();
  await expect(page.locator("table tbody tr")).toHaveCount(6);
  await expect.poll(overflow).toBeLessThanOrEqual(0);

  await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%"));
  await expect.poll(overflow).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Ver el dibujo" }).click();
  await expect.poll(overflow).toBeLessThanOrEqual(0);
  const overlap = await page.evaluate(() => {
    const area = (document.querySelector(".dg-canvas") as Element).getBoundingClientRect();
    return [...document.querySelectorAll("main button")].filter((button) => {
      const at = button.getBoundingClientRect();
      return at.bottom > area.top + 1 && at.top < area.bottom - 1;
    }).length;
  });
  expect(overlap).toBe(0);

  await page.getByRole("button", { name: "Ver como tabla" }).click();
  await page.getByRole("link", { name: "secreto-ñandú" }).first().click();
  await expect(heading(page, "secreto-ñandú.ts")).toBeVisible();
  expect(dialogs).toEqual([]);
  expect(logs.join("\n")).not.toContain("secreto");
  for (const request of watch.requests) {
    const url = new URL(request);
    if (url.protocol === "blob:" || url.protocol === "data:") continue;
    expect(url.origin).toBe(new URL(page.url()).origin);
    expect(decodeURIComponent(url.pathname + url.search)).not.toContain("secreto");
  }
  expect(await watch.violations()).toEqual([]);
});

/** `count` módulos, cada uno importando a los `each` siguientes en la lista. */
function dense(count: number, each: number) {
  const files: Record<string, string> = {};
  for (let i = 0; i < count; i += 1) {
    const imports = Array.from({ length: each }, (_, step) => (i + step + 1) % count)
      .map((to) => `import "./m${to}";`)
      .join("\n");
    files[`m${i}.ts`] = `${imports}\nexport const v = ${i};\n`;
  }
  return files;
}

test("R1 R8: 150 boxes and 3,000 lines end in a drawing or in the table, with the project open", async ({
  page,
  browserName,
  isMobile,
}) => {
  onlyChromium({ browserName, isMobile });
  test.setTimeout(180_000);
  await openProject(page, dense(150, 20));
  await goToSection(page, "Diagramas");
  await expect(page.getByText(/150 cajas y 3\.?000 líneas\./)).toBeVisible({ timeout: 30_000 });
  const late = page.getByText("ha tardado más de 5 segundos");
  await expect(canvas(page).or(late)).toBeVisible({ timeout: 20_000 * SLACK });
  if (await late.isVisible()) {
    console.log("R8, 3.000 líneas: la colocación pasa de 5 s; queda la tabla");
    await expect(page.locator("table tbody tr")).toHaveCount(100);
  } else {
    await canvas(page).focus();
    const worst = await page.evaluate(async () => {
      const svg = document.querySelector(".dg-canvas") as SVGSVGElement;
      const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      let worst = 0;
      for (let step = 0; step < 20; step += 1) {
        await frame();
        const started = performance.now();
        const at = { bubbles: true, cancelable: true, clientX: 300, clientY: 300 };
        svg.dispatchEvent(
          new WheelEvent("wheel", { ...at, ctrlKey: step % 2 === 0, deltaX: 30, deltaY: -20 }),
        );
        await frame();
        worst = Math.max(worst, performance.now() - started);
      }
      return worst;
    });
    console.log(`R8, 3.000 líneas (fuera de lo pedido): el peor paso, ${worst.toFixed(1)} ms`);
  }
  await goToSection(page, "Cobertura");
  await expect(heading(page, "Cobertura")).toBeVisible();
});
