/** Límites de la pantalla de diagramas (2.9) en el navegador de verdad. */
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { goToSection, heading } from "./app.ts";
import { openProject } from "./diagrams.ts";
import { chooseType, drawing, openFilters } from "./diagrams-screen.ts";
import { expect, settled, test } from "./fixtures.ts";

async function open(page: Page, files: Record<string, string>) {
  await openProject(page, files);
  await expect(page.getByText("Guardado en este navegador.")).toBeVisible({ timeout: 60_000 });
  await goToSection(page, "Diagramas");
  await expect(heading(page, "Diagramas")).toBeVisible();
}

async function downloaded(page: Page, button: string) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 60_000 }),
    page.getByRole("button", { name: button }).first().click(),
  ]);
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

/**
 * Pinta el SVG y el PNG en una página en blanco, sin la CSP de la web, y los compara al tamaño del
 * PNG. `far`: la parte de los puntos que se ve claramente distinta.
 */
async function compare(page: Page, svg: Buffer, png: Buffer) {
  const blank = await page.context().newPage();
  const found = await blank.evaluate(
    async ([svgData, pngData]) => {
      const load = async (src: string) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        return image;
      };
      const made = await load(pngData as string);
      const drawn = await load(svgData as string);
      const { width, height } = made;
      const pixels = (image: HTMLImageElement) => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d") as CanvasRenderingContext2D;
        context.drawImage(image, 0, 0, width, height);
        return context.getImageData(0, 0, width, height).data;
      };
      const a = pixels(made);
      const b = pixels(drawn);
      let far = 0;
      let ink = 0;
      for (let i = 0; i < a.length; i += 4) {
        const gap = Math.max(...[0, 1, 2].map((c) => Math.abs((a[i + c] ?? 0) - (b[i + c] ?? 0))));
        if (gap > 80) far += 1;
        if ([0, 1, 2].some((c) => Math.abs((b[i + c] ?? 0) - (b[c] ?? 0)) > 40)) ink += 1;
      }
      return { width, height, far: far / (width * height), ink: ink / (width * height) };
    },
    [
      `data:image/svg+xml;base64,${svg.toString("base64")}`,
      `data:image/png;base64,${png.toString("base64")}`,
    ],
  );
  await blank.close();
  return found;
}

const sizeOf = (svg: Buffer) => {
  const found = /<svg[^>]* width="([\d.]+)" height="([\d.]+)"/.exec(svg.toString("utf8"));
  return { width: Number(found?.[1]), height: Number(found?.[2]) };
};

const HOSTILE = {
  "núcleo/日本語のモジュール.ts": 'import "./мир";\nexport const a = 1;\n',
  "núcleo/мир.ts": 'import "../x/a&b<script>\'";\nexport const b = 1;\n',
  "x/a&b<script>'.ts": 'import "../núcleo/日本語のモジュール";\nexport const c = 1;\n',
  "x/😀‮txt.ts":
    'import "./a&b<script>\'";\nimport "שלום";\nimport "left-pad";\nexport const d = 1;\n',
};

test("R10 R11 R12: the PNG looks like the SVG in both themes, with any name", async ({
  page,
  watch,
}) => {
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));
  page.on("pageerror", (error) => logs.push(error.message));
  await open(page, HOSTILE);
  await openFilters(page);
  await page.getByRole("checkbox", { name: "Enseñar paquetes externos" }).check();
  await expect(page.getByText("5 cajas y 5 líneas.")).toBeVisible();
  await settled(page);
  const before = watch.requests.length;
  for (const theme of ["Claro", "Oscuro"]) {
    await page.getByRole("radio", { name: theme }).check();
    // Pasado el segundo que separa dos descargas del mismo formato.
    await page.waitForTimeout(1100);
    const svg = await downloaded(page, "Descargar SVG");
    const png = await downloaded(page, "Descargar PNG");
    const { width, height } = sizeOf(svg.bytes);
    expect(png.bytes.readUInt32BE(16)).toBe(Math.floor(width * 2));
    expect(png.bytes.readUInt32BE(20)).toBe(Math.floor(height * 2));
    const found = await compare(page, svg.bytes, png.bytes);
    console.log(`${theme}: ${JSON.stringify(found)}`);
    expect(found.ink).toBeGreaterThan(0.02);
    expect(found.far).toBeLessThan(0.02);
  }
  const names = /日本語|мир|<script|núcleo|שלום/;
  expect(watch.requests.slice(before).filter((url) => !url.startsWith("blob:"))).toEqual([]);
  expect(watch.requests.map((url) => decodeURIComponent(url)).filter((u) => names.test(u))).toEqual(
    [],
  );
  expect(logs.filter((line) => names.test(line))).toEqual([]);
  expect(await watch.violations()).toEqual([]);
});

/** En cadena: un dibujo mucho más ancho que lo que cabe en un PNG a doble tamaño. */
const CHAIN = Object.fromEntries(
  Array.from({ length: 140 }, (_, i) => [
    `m${i}.ts`,
    `${i < 139 ? `import "./m${i + 1}";\n` : ""}export const v${i} = ${i};\n`,
  ]),
);

test("R11: a really huge drawing gives a smaller PNG, says so and keeps the shape", async ({
  page,
  watch,
  browserName,
}) => {
  test.setTimeout(120_000);
  await open(page, CHAIN);
  await expect(drawing(page, "dependencias")).toBeVisible({ timeout: 30_000 });
  const svg = await downloaded(page, "Descargar SVG");
  const { width, height } = sizeOf(svg.bytes);
  expect(width * 2).toBeGreaterThan(8192);
  const png = await downloaded(page, "Descargar PNG");
  const made = { width: png.bytes.readUInt32BE(16), height: png.bytes.readUInt32BE(20) };
  console.log(`${browserName}: SVG ${width}x${height}, PNG ${made.width}x${made.height}`);
  expect(made.width).toBeLessThanOrEqual(8192);
  expect(made.height).toBeLessThanOrEqual(8192);
  expect(made.width * made.height).toBeLessThanOrEqual(32_000_000);
  expect(Math.abs(made.width / width - made.height / height)).toBeLessThan(0.05);
  await expect(page.getByText(/A doble tamaño no cabe/)).toBeVisible();
  const found = await compare(page, svg.bytes, png.bytes);
  console.log(JSON.stringify(found));
  expect(found.far).toBeLessThan(0.05);
  expect(await watch.violations()).toEqual([]);

  // Salir mientras se hace otro: llega el archivo o nada, sin errores.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.waitForTimeout(1100);
  await page.getByRole("button", { name: "Descargar PNG" }).click();
  await chooseType(page, "Clases");
  await goToSection(page, "Referencia");
  await goToSection(page, "Diagramas");
  await expect(heading(page, "Diagramas")).toBeVisible();
  await chooseType(page, "Dependencias");
  await expect(drawing(page, "dependencias")).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

const NESTED = {
  "src/core/a.ts": 'import "./b";\nimport "../ui/c";\nexport function first() {}\n',
  "src/core/b.ts": 'import "./a";\nexport const b = 1;\n',
  "src/ui/c.ts": 'import "../core/a";\nexport const c = 1;\n',
  "src/ui/d.ts": 'import "./c";\nexport const d = 1;\n',
};

test("R6 R8 R10: a closed group stays in what is exported, in cycles and going back", async ({
  page,
}) => {
  await open(page, NESTED);
  await drawing(page, "dependencias").getByRole("button", { name: "Carpeta src/core" }).click();
  const closed = drawing(page, "dependencias").getByRole("button", {
    name: /^Carpeta · 2 dentro src\/core\./,
  });
  await expect(closed).toBeVisible();
  await expect(page.locator("[data-stale]")).toHaveCount(0);
  const svg = (await downloaded(page, "Descargar SVG")).bytes.toString("utf8");
  expect(svg).toContain("2 dentro");
  expect(svg).not.toContain(">a.ts<");
  expect((await downloaded(page, "Descargar Mermaid")).bytes.toString("utf8")).toContain(
    "2 dentro",
  );
  // El ciclo tiene un módulo fuera y dos dentro del grupo cerrado: se destacan las dos cajas.
  await page.getByRole("button", { name: /^Ciclo de 3 módulos/ }).click();
  await expect(closed).not.toHaveAttribute("data-tone", "dim");
  await expect(
    drawing(page, "dependencias").getByRole("link", { name: /^Módulo d\./ }),
  ).toHaveAttribute("data-tone", "dim");

  await chooseType(page, "Arquitectura");
  await expect(drawing(page, "arquitectura")).toBeVisible();
  await page.goBack();
  await expect(closed).toBeVisible();
  await page.goForward();
  await expect(drawing(page, "arquitectura")).toBeVisible();
  await page.goBack();
  await expect(closed).toBeVisible();
  await page.getByRole("button", { name: "Volver al agrupado automático" }).click();
  await expect(closed).toHaveCount(0);
});

test("R2: hostile fragments are said or ignored, never break, and names stay in it", async ({
  page,
  watch,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await open(page, NESTED);
  const hashes = [
    "tipo=__proto__&carpeta=__proto__&simbolo=__proto__",
    "tipo=llamadas&simbolo=__proto__&nivel=__proto__&sentido=constructor",
    "tipo=llamadas&simbolo=%E0%A4%A&nivel=%&sentido=%00",
    "tipo=&carpeta=&nivel=&sentido=",
    "tipo=clases&tipo=nada&carpeta=src/core&carpeta=nada",
    `tipo=llamadas&simbolo=${"a".repeat(7900)}`,
    `carpeta=${"a".repeat(20_000)}`,
    "tipo=llamadas&simbolo=s:src/core/a.ts%23first~99&linea=0",
  ];
  for (const hash of hashes) {
    await page.evaluate((value) => {
      location.hash = `vista=diagramas&${value}`;
    }, hash);
    await expect(heading(page, "Diagramas")).toBeVisible();
  }
  // Atrás y adelante deprisa: queda lo último.
  await page.evaluate(() => {
    for (let i = 0; i < 6; i += 1) history.back();
    for (let i = 0; i < 3; i += 1) history.forward();
  });
  await chooseType(page, "Clases");
  await chooseType(page, "Entidades");
  await chooseType(page, "Arquitectura");
  await chooseType(page, "Dependencias");
  await expect(drawing(page, "dependencias")).toBeVisible();
  await expect(page.locator("[data-stale]")).toHaveCount(0);
  expect(errors).toEqual([]);
  const url = new URL(page.url());
  expect(url.pathname + url.search).toBe("/proyecto");
  expect(watch.requests.filter((one) => /src(\/|%2F)core|first~/.test(one))).toEqual([]);
  expect(await watch.violations()).toEqual([]);
});

test("going straight back to a typed fragment does not reload the page", async ({ page }) => {
  await open(page, NESTED);
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  await page.evaluate(async () => {
    const moved = () =>
      new Promise((resolve) => addEventListener("popstate", resolve, { once: true }));
    // La segunda sale antes de que Next haya completado la entrada de la primera.
    for (const type of ["clases", "arquitectura"]) {
      const arrived = moved();
      location.hash = `vista=diagramas&tipo=${type}`;
      await arrived;
    }
    history.back();
  });
  await expect(page).toHaveURL(/tipo=clases$/);
  await expect(page.getByRole("link", { name: "Clases", exact: true })).toHaveAttribute(
    "aria-current",
    /./,
  );
  await expect(heading(page, "Diagramas")).toBeVisible();
  await settled(page);
  expect(loads).toBe(0);
  await chooseType(page, "Dependencias");
  await expect(drawing(page, "dependencias")).toBeVisible();
});

const axe = async (page: Page) => {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
};

const LONG = "carpetaconunnombrelarguisimosinningunespacioquepartir".repeat(2);

test("R15: long names at 360 px and with the text at 200 % do not scroll sideways", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "A 360 px");
  const code = `export function ${LONG}() {}\nexport function otra() {\n  ${LONG}();\n}\n`;
  await open(page, {
    [`${LONG}/a.ts`]: `import "./b";\n${code}`,
    [`${LONG}/b.ts`]: 'import "./a";\nexport const b = 1;\n',
  });
  await expect(drawing(page, "dependencias")).toBeVisible();
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
  for (const size of ["100%", "200%"]) {
    await page.evaluate((value) => {
      document.documentElement.style.fontSize = value;
    }, size);
    await chooseType(page, "Dependencias");
    await expect(drawing(page, "dependencias")).toBeVisible();
    await page.getByRole("button", { name: /^Ciclo de 2/ }).click();
    await downloaded(page, "Descargar Mermaid");
    await expect.soft.poll(wide, `dependencias a ${size}`).toBeLessThanOrEqual(360);
    await axe(page);
    await chooseType(page, "Llamadas");
    await expect(page.getByText("Las que más relaciones tienen")).toBeVisible();
    await expect.soft.poll(wide, `buscador a ${size}`).toBeLessThanOrEqual(360);
    await page
      .getByRole("list", { name: "Las que más relaciones tienen" })
      .getByRole("button")
      .first()
      .click();
    await expect(drawing(page, "llamadas")).toBeVisible();
    await expect.soft.poll(wide, `llamadas a ${size}`).toBeLessThanOrEqual(360);
    await axe(page);
  }
});
