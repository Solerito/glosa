/** La pantalla de diagramas (2.9): elegir, filtrar, abrir grupos, ciclos y llevárselo. */
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import type { Download, Page } from "@playwright/test";
import { goToSection, heading } from "./app.ts";
import { grid, openProject, SHOP } from "./diagrams.ts";
import { chooseType, drawing, openFilters } from "./diagrams-screen.ts";
import { expect, test } from "./fixtures.ts";

const SLACK = process.env.CI ? 3 : 1;

const APP = {
  "src/core/a.ts":
    'import { b } from "./b";\nimport "left-pad";\n\nexport function first() {\n  return b();\n}\n',
  "src/core/b.ts":
    'import { first } from "./a";\n\nexport function b() {\n  return first;\n}\n\nexport class Base {}\nexport class Child extends Base {}\nexport class Alone {}\n',
  "src/ui/view.ts":
    'import { first } from "../core/a";\n\nexport function view() {\n  return first();\n}\n',
  "db/schema.prisma":
    "model User {\n  id Int @id\n  orders Order[]\n}\n\nmodel Order {\n  id Int @id\n  userId Int\n  user User @relation(fields: [userId], references: [id])\n}\n",
};

const TYPES = [
  ["Dependencias", "dependencias"],
  ["Clases", "clases"],
  ["Entidades", "entidades"],
  ["Arquitectura", "arquitectura"],
] as const;

async function axe(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
}

const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 0,
  );

const fragment = (page: Page) => new URLSearchParams(new URL(page.url()).hash.slice(1));

async function open(page: Page, files: Record<string, string>) {
  await openProject(page, files);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible({ timeout: 60_000 });
  await goToSection(page, "Diagramas");
  await expect(heading(page, "Diagramas")).toBeVisible();
}

async function downloaded(page: Page, button: string) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: button }).click(),
  ]);
  return { download, bytes: await readFile(await download.path()) };
}

/**
 * Los colores de un PNG: el de la esquina y si hay puntos del de las cajas y del del texto. Con
 * `createImageBitmap` no se carga ninguna imagen, así que la CSP no cambia nada.
 */
const colours = (page: Page, png: Buffer, box = "ffffff", text = "1c2b3a") =>
  page.evaluate(
    async ([data, boxColour, textColour]) => {
      const blob = new Blob([new Uint8Array(data as number[])], { type: "image/png" });
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d") as CanvasRenderingContext2D;
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const hex = (at: number) =>
        [...pixels.subarray(at, at + 3)].map((one) => one.toString(16).padStart(2, "0")).join("");
      const found = new Set<string>();
      for (let at = 0; at < pixels.length; at += 4) found.add(hex(at));
      return {
        corner: hex(0),
        leaf: found.has(boxColour as string),
        ink: found.has(textColour as string),
      };
    },
    [[...png], box, text] as const,
  );

test("R1 R2 R3 R14 R15: the five types, their filters and what the address says, also offline", async ({
  page,
  context,
}) => {
  // Axe diez veces, en claro y en oscuro.
  test.slow();
  await openProject(page, APP);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await goToSection(page, "Diagramas");
  for (const [label, name] of TYPES) {
    await chooseType(page, label);
    await expect(drawing(page, name)).toBeVisible({ timeout: 30_000 });
    await axe(page);
    await noSideScroll(page);
  }
  await chooseType(page, "Llamadas");
  await page.getByRole("button", { name: /^first src/ }).click();
  await expect(drawing(page, "llamadas")).toBeVisible();
  await axe(page);
  await noSideScroll(page);
  expect(fragment(page).get("tipo")).toBe("llamadas");
  expect(fragment(page).get("simbolo")).toContain("first");

  // El tipo añade una entrada; la profundidad y el sentido, no.
  const entries = await page.evaluate(() => history.length);
  await openFilters(page);
  await page.getByRole("combobox", { name: "Profundidad" }).selectOption("4");
  await page.getByRole("combobox", { name: "Sentido" }).selectOption("callees");
  await expect.poll(() => fragment(page).get("sentido")).toBe("llama");
  expect(fragment(page).get("nivel")).toBe("4");
  expect(await page.evaluate(() => history.length)).toBe(entries);
  await page.goBack();
  await expect(page.getByText("Las que más relaciones tienen")).toBeVisible();
  await page.goBack();
  await expect(drawing(page, "arquitectura")).toBeVisible();
  const url = new URL(page.url());
  expect(url.pathname + url.search).toBe("/proyecto");
});

test("R2 R4 R14: unknown values and a function that is gone are said, and nothing breaks", async ({
  page,
}) => {
  await open(page, APP);
  await page.evaluate(() => {
    location.hash = "vista=diagramas&tipo=nada&carpeta=no";
  });
  await expect(page.getByText("tipo de diagrama que no existe")).toBeVisible();
  await expect(drawing(page, "dependencias")).toBeVisible();
  await page.evaluate(() => {
    location.hash = "vista=diagramas&tipo=llamadas&simbolo=nada&nivel=9&sentido=x";
  });
  await expect(page.getByText("La función de este enlace no está en el proyecto.")).toBeVisible();
  await expect(page.getByText("La profundidad del enlace no vale")).toBeVisible();
  await expect(page.getByText("Las que más relaciones tienen")).toBeVisible();
  await axe(page);

  // Desde la ficha de una función.
  await goToSection(page, "Referencia");
  await page.getByRole("button", { name: "Buscar" }).click();
  await page.getByRole("combobox").fill("view");
  await page.getByRole("option", { name: /^view Función/ }).click();
  await page.getByRole("link", { name: "Ver sus llamadas en un diagrama" }).click();
  await expect(drawing(page, "llamadas")).toBeVisible({ timeout: 30_000 });
  await expect(
    drawing(page, "llamadas").getByRole("link", { name: /^Función first\./ }),
  ).toBeVisible();
});

test("R5 R6 R8 R9: groups, cycles and the last filter wins", async ({ page }) => {
  await open(page, APP);
  await expect(drawing(page, "dependencias")).toBeVisible();
  const cycle = page.getByRole("button", { name: /^Ciclo de 2 módulos/ });
  await cycle.click();
  await expect(cycle).toHaveAttribute("aria-pressed", "true");
  await expect(drawing(page, "dependencias").locator('[data-tone="dim"]').first()).toBeAttached();

  // Desde el lienzo, con el teclado.
  const group = drawing(page, "dependencias").getByRole("button", { name: "Carpeta src/core" });
  await group.focus();
  await page.keyboard.press("Enter");
  const closed = drawing(page, "dependencias").getByRole("button", {
    name: /^Carpeta · 2 dentro src\/core\./,
  });
  await expect(closed).toBeFocused();
  await expect(page.getByText(/Se ocultan 2 cajas/)).toContainText("abre un grupo");
  await page.getByText("Carpetas que se pueden abrir o cerrar").click();
  await page.getByRole("button", { name: "Abrir src/core" }).click();
  await expect(group).toBeVisible();
  await page.getByRole("button", { name: "Volver al agrupado automático" }).click();
  await expect(page.getByRole("button", { name: "Volver al agrupado automático" })).toHaveCount(0);

  // Deprisa: solo se ve lo último.
  await openFilters(page);
  const external = page.getByRole("checkbox", { name: "Enseñar paquetes externos" });
  for (let i = 0; i < 5; i += 1) await external.click();
  await page.getByRole("combobox", { name: "Carpeta" }).selectOption("src/ui");
  await page.getByRole("combobox", { name: "Carpeta" }).selectOption("src/core");
  await expect(page.getByText("3 cajas y 3 líneas. Nada se oculta por tamaño.")).toBeVisible();
  await expect(page.locator("[data-stale]")).toHaveCount(0);
  await expect(
    drawing(page, "dependencias").getByRole("img", { name: /^Paquete left-pad/ }),
  ).toBeVisible();

  await chooseType(page, "Clases");
  await openFilters(page);
  await page.getByRole("checkbox", { name: "Solo clases con relaciones" }).check();
  await expect(page.getByText("2 cajas y 1 línea.")).toBeVisible();
});

test("R10 R11 R12 R13: what is downloaded is what is seen, and nothing is asked outside", async ({
  page,
  context,
  isMobile,
  browserName,
}) => {
  const requests: string[] = [];
  await page.addInitScript(() => {
    const found: string[] = [];
    document.addEventListener("securitypolicyviolation", ({ violatedDirective }) =>
      found.push(violatedDirective),
    );
    Object.assign(window, { violations: found });
  });
  await open(page, APP);
  await openFilters(page);
  await page.getByRole("checkbox", { name: "Enseñar paquetes externos" }).check();
  await expect(page.getByText("4 cajas y 4 líneas.")).toBeVisible();
  await page.waitForLoadState("networkidle");
  context.on("request", (request) => requests.push(request.url()));

  let downloads = 0;
  const count = (_: Download) => (downloads += 1);
  page.on("download", count);
  const svg = await downloaded(page, "Descargar SVG");
  expect(svg.download.suggestedFilename()).toBe("tienda-dependencias.svg");
  const parsed = await page.evaluate((text) => {
    const found = new DOMParser().parseFromString(text, "image/svg+xml");
    return {
      errors: found.getElementsByTagName("parsererror").length,
      title: found.querySelector("title")?.textContent,
      background: found.querySelector("svg > rect")?.getAttribute("fill"),
      text: found.documentElement.textContent,
    };
  }, svg.bytes.toString("utf8"));
  expect(parsed).toMatchObject({
    errors: 0,
    title: "Diagrama de dependencias: tienda",
    background: "#f3f6f5",
  });
  expect(parsed.text).toContain("left-pad");

  const png = await downloaded(page, "Descargar PNG");
  expect(png.download.suggestedFilename()).toBe("tienda-dependencias.png");
  expect([...png.bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const size = /<svg[^>]* width="([\d.]+)" height="([\d.]+)"/.exec(svg.bytes.toString("utf8"));
  expect(png.bytes.readUInt32BE(16)).toBe(Math.floor(Number(size?.[1]) * 2));
  expect(png.bytes.readUInt32BE(20)).toBe(Math.floor(Number(size?.[2]) * 2));
  expect(await colours(page, png.bytes)).toMatchObject({ corner: "f3f6f5", leaf: true, ink: true });

  await page.getByRole("radio", { name: "Oscuro" }).check();
  await page.waitForTimeout(1100);
  const dark = await downloaded(page, "Descargar SVG");
  expect(dark.bytes.toString("utf8")).toContain('fill="#14201f"');
  const darkPng = await downloaded(page, "Descargar PNG");
  expect(await colours(page, darkPng.bytes, "1b2a29", "e3ecea")).toMatchObject({
    corner: "14201f",
    leaf: true,
    ink: true,
  });

  const mermaid = await downloaded(page, "Descargar Mermaid");
  expect(mermaid.download.suggestedFilename()).toBe("tienda-dependencias.mmd");
  expect(mermaid.bytes.toString("utf8")).toContain("flowchart LR");
  expect(mermaid.bytes.toString("utf8")).toContain("left#45;pad");

  // Dos pulsaciones seguidas, un archivo.
  await page.waitForTimeout(1100);
  const before = downloads;
  await page.getByRole("button", { name: "Descargar Mermaid" }).dblclick();
  await page.waitForTimeout(500);
  expect(downloads).toBe(before + 1);

  if (browserName === "chromium" && !isMobile) {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copiar Mermaid" }).click();
    await expect(page.getByText("Mermaid copiado.")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.replace(/\r\n/g, "\n")).toBe(mermaid.bytes.toString("utf8"));
  }

  expect(requests.filter((url) => !url.startsWith("blob:"))).toEqual([]);
  expect(
    await page.evaluate(() => (window as unknown as { violations: string[] }).violations),
  ).toEqual([]);
});

test("R11: if the canvas fails it is said and the SVG is offered", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.toBlob = (done) => done(null);
  });
  await open(page, SHOP);
  await expect(drawing(page, "dependencias")).toBeVisible();
  await page.getByRole("button", { name: "Descargar PNG" }).click();
  await expect(page.getByText("no ha podido hacer el PNG")).toBeVisible();
  await expect(page.getByRole("button", { name: "Descargar SVG" })).toHaveCount(2);
  await axe(page);
});

test("R7: 5,000 modules and 30,000 functions do not hold the page", async ({
  page,
  browserName,
  isMobile,
}) => {
  test.skip(browserName !== "chromium" || isMobile === true, "Se mide en Chromium");
  test.setTimeout(300_000);
  const files: Record<string, string> = {};
  for (let i = 0; i < 5000; i += 1) {
    const next = (i + 1) % 5000;
    let code = `import { f0 as other } from "../area${next % 20}/m${next}";\n`;
    for (let j = 0; j < 6; j += 1) code += `export function f${j}() {\n  return other();\n}\n`;
    code += `export class C${i} {}\n`;
    files[`area${i % 20}/m${i}.ts`] = code;
  }
  await openProject(page, files);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  await page.evaluate(() => {
    const tasks: number[] = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push(entry.duration);
    }).observe({ type: "longtask" });
    Object.assign(window, { tasks });
  });
  const tasksSeen = () =>
    page.evaluate(() => (window as unknown as { tasks: number[] }).tasks.length);
  // Que el medidor mide: una tarea de 120 ms hecha a propósito tiene que salir.
  await page.evaluate(() => {
    setTimeout(() => {
      const until = performance.now() + 120;
      while (performance.now() < until) {}
    });
  });
  await expect.poll(tasksSeen).toBeGreaterThan(0);
  const worst = async (name: string, act: () => Promise<unknown>) => {
    await page.evaluate(() => (window as unknown as { tasks: number[] }).tasks.splice(0));
    const started = Date.now();
    await act();
    const took = Date.now() - started;
    const tasks = await page.evaluate(() => (window as unknown as { tasks: number[] }).tasks);
    const found = Math.round(Math.max(0, ...tasks));
    console.log(`${name}: ${found} ms de bloqueo, ${took} ms en total`);
    return found;
  };
  const ready = async (name: string) => {
    await expect(drawing(page, name)).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("[data-stale]")).toHaveCount(0, { timeout: 60_000 });
  };

  const found: number[] = [];
  // El cambio de vista, sin contarlo aparte: entra en la primera medida.
  found.push(
    await worst("dependencias", async () => {
      await goToSection(page, "Diagramas");
      await ready("dependencias");
    }),
  );
  await expect(page.getByText(/Se ocultan/)).toBeVisible();
  found.push(
    await worst("clases", async () => {
      await chooseType(page, "Clases");
      await ready("clases");
    }),
  );
  found.push(
    await worst("arquitectura", async () => {
      await chooseType(page, "Arquitectura");
      await ready("arquitectura");
    }),
  );
  found.push(
    await worst("llamadas, lista de funciones", async () => {
      await chooseType(page, "Llamadas");
      await expect(page.getByText("Las que más relaciones tienen")).toBeVisible({
        timeout: 60_000,
      });
    }),
  );
  found.push(
    await worst("llamadas", async () => {
      await page
        .getByRole("list", { name: "Las que más relaciones tienen" })
        .locator("button")
        .first()
        .click();
      await ready("llamadas");
    }),
  );
  for (const one of found) expect(one).toBeLessThanOrEqual(100 * SLACK);
});

/** Justo por debajo de `LARGE_MODEL`: lo más grande que se prepara en la página. */
test("R7: the largest project prepared in the page does not hold it either", async ({
  page,
  browserName,
  isMobile,
}) => {
  test.skip(browserName !== "chromium" || isMobile === true, "Se mide en Chromium");
  test.setTimeout(120_000);
  const files: Record<string, string> = {};
  for (let i = 0; i < 1400; i += 1) {
    const next = (i + 1) % 1400;
    let code = `import { f0 as other } from "./m${next}";\n`;
    for (let j = 0; j < 6; j += 1) code += `export function f${j}() {\n  return other();\n}\n`;
    files[`area${i % 20}/m${i}.ts`] = code.replace("./m", `../area${next % 20}/m`);
  }
  await openProject(page, files);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(2000);
  await goToSection(page, "Diagramas");
  await expect(drawing(page, "dependencias")).toBeVisible({ timeout: 30_000 });
  await chooseType(page, "Llamadas");
  const proposed = page.getByRole("list", { name: "Las que más relaciones tienen" });
  await expect(proposed).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    const tasks: number[] = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push(entry.duration);
    }).observe({ type: "longtask" });
    Object.assign(window, { tasks });
  });
  await proposed.locator("button").first().click();
  await expect(drawing(page, "llamadas")).toBeVisible({ timeout: 30_000 });
  const tasks = await page.evaluate(() => (window as unknown as { tasks: number[] }).tasks);
  const found = Math.round(Math.max(0, ...tasks));
  console.log(`llamadas en la página, 19.600 elementos: ${found} ms de bloqueo`);
  expect(found).toBeLessThanOrEqual(100 * SLACK);
});

/** Una cadena larga con un ciclo al final: sus cajas quedan lejos de donde se empieza. */
const FAR = Object.fromEntries(
  Array.from({ length: 12 }, (_, i) => [
    `m${i}.ts`,
    `import "./m${i < 11 ? i + 1 : 10}";\nexport const v${i} = ${i};\n`,
  ]),
);

test("R8: the chosen cycle is centred and whole in the canvas, also going through the table", async ({
  page,
}) => {
  await open(page, FAR);
  await expect(drawing(page, "dependencias")).toBeVisible();
  await page.getByRole("button", { name: /^Ciclo de 2 módulos/ }).click();
  const placed = () =>
    drawing(page, "dependencias").evaluate((canvas) => {
      const frame = canvas.getBoundingClientRect();
      const boxes = [...canvas.querySelectorAll('[data-item][data-tone="near"] > .dg-box')].map(
        (box) => box.getBoundingClientRect(),
      );
      const left = Math.min(...boxes.map((box) => box.left)) - frame.left;
      const right = frame.right - Math.max(...boxes.map((box) => box.right));
      const top = Math.min(...boxes.map((box) => box.top)) - frame.top;
      const bottom = frame.bottom - Math.max(...boxes.map((box) => box.bottom));
      const whole = Math.min(left, right, top, bottom) >= 0;
      const centred = Math.abs(left - right) <= 4 && Math.abs(top - bottom) <= 4;
      return { boxes: boxes.length, whole, centred };
    });
  await expect.poll(placed).toEqual({ boxes: 2, whole: true, centred: true });
  // Mientras llega un dibujo nuevo solo se atenúa el dibujo: lo demás sigue activo y se lee.
  const dimmed = await drawing(page, "dependencias").evaluate((canvas) => {
    const frame = canvas.parentElement as HTMLElement;
    const region = frame.closest("[aria-busy]") as HTMLElement;
    region.setAttribute("data-stale", "true");
    const button = [...region.querySelectorAll("button")].at(-1) as HTMLElement;
    let shade = 1;
    for (let at: Element | null = button; at; at = at.parentElement) {
      shade *= Number(getComputedStyle(at).opacity);
    }
    return { drawing: getComputedStyle(frame).opacity, button: shade };
  });
  expect(dimmed).toEqual({ drawing: "0.45", button: 1 });
});

test("R15: in narrow the filters start folded, and unfolded nothing scrolls sideways at 200 %", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "A 360 px");
  await open(page, APP);
  await expect(drawing(page, "dependencias")).toBeVisible();
  const summary = page.locator(".dg-filters > summary");
  await expect(summary).toHaveText("Filtros: ninguno puesto");
  await expect(page.getByRole("checkbox", { name: "Incluir archivos de prueba" })).toBeHidden();
  const top = await drawing(page, "dependencias").evaluate(
    (node) => node.getBoundingClientRect().top + window.scrollY,
  );
  console.log(`El lienzo empieza a ${Math.round(top)} px`);
  await chooseType(page, "Llamadas");
  await page.getByRole("button", { name: /^first src/ }).click();
  await expect(drawing(page, "llamadas")).toBeVisible();
  await expect(
    drawing(page, "llamadas").getByRole("link", { name: /Función de partida\.$/ }),
  ).toBeVisible();
  await openFilters(page);
  await page.getByRole("combobox", { name: "Sentido" }).selectOption("callers");
  await expect(summary).toHaveText("Filtros: 1 puesto");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await noSideScroll(page);
  await axe(page);
});

test("R15: the focus stays somewhere when its control goes away", async ({ page }) => {
  await open(page, APP);
  await expect(drawing(page, "dependencias")).toBeVisible();
  const focused = () => page.evaluate(() => document.activeElement?.tagName);
  await page.getByRole("button", { name: /^Ciclo de 2 módulos/ }).click();
  // Con el teclado: WebKit no da el foco a un botón al pulsarlo.
  await page.getByRole("button", { name: "Dejar de destacar" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(focused).toBe("H2");
  await chooseType(page, "Llamadas");
  const first = page.getByRole("button", { name: /^first src/ });
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(drawing(page, "llamadas")).toBeVisible();
  await expect.poll(focused).toBe("P");
});

test("R15: boxes with members and names cut with «…» say what is seen in them", async ({
  page,
}) => {
  const long = "carpetaconunnombrelarguisimosinningunespacioquepartir".repeat(2);
  await open(page, {
    [`${long}/a.ts`]:
      "export class Base {\n  find(id: string) {\n    return id;\n  }\n}\nexport class Child extends Base {\n  save() {}\n}\n",
    "x/a.ts": "export const a = 1;\n",
  });
  for (const [label, name] of [
    ["Dependencias", "dependencias"],
    ["Clases", "clases"],
  ] as const) {
    await chooseType(page, label);
    await expect(drawing(page, name)).toBeVisible();
    await axe(page);
  }
  await expect(
    drawing(page, "clases").getByRole("link", { name: /^Clase Child save\(\)/ }),
  ).toBeVisible();
});

test("R14: with no Prisma or SQL it is said", async ({ page }) => {
  await open(page, grid(3, 2));
  await chooseType(page, "Entidades");
  await expect(page.getByText("No hay Prisma ni SQL.")).toBeVisible();
  await chooseType(page, "Clases");
  await expect(page.getByText("No hay clases, interfaces")).toBeVisible();
  await axe(page);
});
