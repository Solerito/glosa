/** Carreras, entradas hostiles, fragmento y teclado de la 1.8. */
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { analyze, count, heading, openFolder, openHome, openSample } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const REVIEW = "Revisa qué se va a leer";
const one = { "one.ts": "export const a = 1;\n" };
const analyzeButton = (page: Page) => page.getByRole("button", { name: "Analizar", exact: true });
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Suelta archivos sobre el título. Devuelve si la página ha evitado que el navegador los abra. */
function drop(page: Page, name: string, bytes: number[] | { size: number }) {
  return page.evaluate(
    ([file, content]) => {
      const data = Array.isArray(content) ? new Uint8Array(content) : new Uint8Array(content.size);
      const transfer = new DataTransfer();
      transfer.items.add(new File([data], file));
      const event = new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      });
      (document.querySelector("h1") ?? document.body).dispatchEvent(event);
      return event.defaultPrevented;
    },
    [name, bytes] as const,
  );
}

/** Zip mínimo sin comprimir; `flags: 1` es el bit de «cifrado». */
function zip(entries: Record<string, string | Buffer>, flags = 0): Buffer {
  const crc = (data: Buffer) => {
    let value = 0xffffffff;
    for (const byte of data) {
      value ^= byte;
      for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (0xedb88320 & -(value & 1));
    }
    return (value ^ 0xffffffff) >>> 0;
  };
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [path, content] of Object.entries(entries)) {
    const name = Buffer.from(path);
    const data = Buffer.from(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags | 0x800, 6);
    local.writeUInt32LE(crc(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(flags | 0x800, 8);
    header.writeUInt32LE(crc(data), 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    central.push(header, name);
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const chooseZip = (page: Page, buffer: Buffer, name = "p.zip") =>
  page.getByTestId("zip-input").setInputFiles({ name, mimeType: "application/zip", buffer });

/** Una carpeta cuyo archivo no se entrega hasta llamar a `window.release()`. */
async function slowFolder(page: Page) {
  await page.evaluate(() => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.assign(window, {
      release,
      showDirectoryPicker: async () => ({
        kind: "directory",
        name: "lenta",
        async *values() {
          yield {
            kind: "file",
            name: "slow.ts",
            getFile: async () => {
              await gate;
              return new File(["export const s = 1;\n"], "slow.ts");
            },
          };
        },
      }),
    });
  });
  await page.getByRole("button", { name: "Elegir una carpeta" }).click();
  await expect(page.getByRole("button", { name: "Cancelar" })).toBeVisible();
}
const release = (page: Page) =>
  page.evaluate(() => (window as unknown as { release(): void }).release());

test("R19: a project dropped while another is opening wins", async ({ page }) => {
  await openHome(page);
  await slowFolder(page);
  await chooseZipByDrop(page);
  await expect(heading(page, REVIEW)).toBeVisible();
  await release(page);

  await analyze(page);
  await expect(page.getByText("lenta", { exact: true })).toHaveCount(0);
  await expect(page.getByText("segundo", { exact: true })).toBeVisible();
});
const chooseZipByDrop = (page: Page) => drop(page, "segundo.zip", [...zip(one)]);

test("R19: cancelling while opening stays home when the read ends late", async ({
  page,
  baseURL,
}) => {
  await openHome(page);
  await slowFolder(page);
  await page.getByRole("button", { name: "Cancelar" }).click();
  await release(page);
  // Otra acción completa deja tiempo a que la lectura vieja termine.
  await openSample(page);
  await page.goBack();
  expect(page.url()).toBe(`${baseURL}/`);
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeEnabled();
});

test("R19: back during the analysis and opening another never shows the first", async ({
  page,
}) => {
  await page.context().route(/\/grammars\/runtime\.wasm/, () => {});
  await openHome(page);
  await openFolder(page, one, "primero");
  await analyzeButton(page).click();
  await expect(heading(page, "Analizando")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeEnabled();
  await page.goForward();
  await expect(heading(page, "Analizando")).toBeFocused();
  await page.goBack();

  await openFolder(page, one, "segundo");
  await expect(page.getByText("segundo", { exact: true })).toBeVisible();
  await expect(page.getByText("primero", { exact: true })).toHaveCount(0);
  await expect(heading(page, "Analizando")).toHaveCount(0);
});

test("R11: cancel and analyze again, twice in a row, ends in one summary", async ({
  page,
  watch,
}) => {
  await openHome(page);
  await openSample(page);
  await analyzeButton(page).dblclick();
  const cancel = page.getByRole("button", { name: "Cancelar" });
  // Puede haber terminado ya: cancelar justo al final no puede dejar la pantalla a medias.
  await cancel.click({ timeout: 2000 }).catch(() => {});
  await expect(heading(page, REVIEW).or(heading(page, "Resumen"))).toBeVisible();
  if (await heading(page, REVIEW).isVisible()) await analyze(page);
  await expect(count(page, "Endpoints")).not.toHaveText("0");
  expect(await watch.violations()).toEqual([]);
});

const BROKEN = "Ese enlace no lleva a nada";

test("R17: a junk fragment and the skip link keep a usable view", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  await analyze(page);
  // Una vista que no existe es un enlace roto y lo dice (fallo 6 del repaso); sin vista, la revisión.
  for (const [hash, title] of [
    ["vista=__proto__", BROKEN],
    ["vista=%E0%A4%A", BROKEN],
    ["basura", REVIEW],
    ["vista=nada&vista=resumen", BROKEN],
  ] as const) {
    // Next reescribe la dirección al acabar la transición a «Resumen» y puede pisar un fragmento
    // puesto a mano en ese instante: entonces se vuelve a poner.
    await expect(async () => {
      await page.evaluate((value) => {
        window.location.hash = value;
      }, hash);
      await expect(heading(page, title)).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 5000 });
  }
  await page.evaluate(() => {
    window.location.hash = "vista=resumen";
  });
  await expect(heading(page, "Resumen")).toBeFocused();
  const skip = page.getByRole("link", { name: /Saltar/ });
  await skip.focus();
  await skip.press("Enter");
  await expect(heading(page, "Resumen")).toBeVisible();
  expect(page.url()).toContain("#vista=resumen");
});

test("R17: no project name reaches the URL, the title or a request", async ({ page, watch }) => {
  await openHome(page);
  const home = await page.title();
  await openFolder(page, { "zzsecret/zzfile.ts": "export const zzsymbol = 1;\n" }, "zzproject");
  await analyze(page);

  expect(page.url()).not.toContain("zz");
  expect(await page.title()).not.toContain("zz");
  expect(home).toBe("Glosa");
  expect(watch.requests.filter((url) => url.includes("zz"))).toEqual([]);
});

const bad: [string, Buffer, string][] = [
  ["password", zip(one, 1), "No se puede leer el zip"],
  ["truncated", zip(one).subarray(0, 40), "No se puede leer el zip"],
  ["zero bytes", Buffer.alloc(0), "No se puede leer el zip"],
];
for (const [name, buffer, message] of bad) {
  test(`explains a ${name} zip on the home page and lets try again`, async ({ page }) => {
    await openHome(page);
    await chooseZip(page, buffer);
    await expect(page.getByText(message)).toBeVisible();
    await openSample(page);
  });
}

const nothing: [string, Buffer][] = [
  ["empty", zip({})],
  ["nested", zip({ "inner.zip": zip(one) })],
  ["only ignored", zip({ "node_modules/a/index.js": "1", ".git/HEAD": "x" })],
];
for (const [name, buffer] of nothing) {
  test(`says there is no compatible code in an ${name} zip`, async ({ page }) => {
    await openHome(page);
    await chooseZip(page, buffer);
    await expect(page.getByText("No hay código compatible.")).toBeVisible();
    await expect(analyzeButton(page)).toBeDisabled();
  });
}

test("rejects a zip one byte over 50 MB", async ({ page }) => {
  await openHome(page);
  await drop(page, "big.zip", { size: 50 * 1024 * 1024 + 1 });
  await expect(page.getByText("Pasa del límite")).toBeVisible();
});

test("says there is no compatible code in an empty picked folder", async ({ page }) => {
  await openHome(page);
  await openFolder(page, {});
  await expect(page.getByText("No hay código compatible.")).toBeVisible();
});

test("R1: reads a dropped folder whose entries come in batches", async ({ page }) => {
  await openHome(page);
  await page.evaluate(() => {
    const file = (name: string) => ({
      name,
      isDirectory: false,
      file: (done: (value: File) => void) => done(new File(["export const a = 1;\n"], name)),
    });
    const folder = (name: string, batches: unknown[][]) => ({
      name,
      isDirectory: true,
      createReader: () => {
        let at = 0;
        return { readEntries: (done: (list: unknown[]) => void) => done(batches[at++] ?? []) };
      },
    });
    const root = folder("soltada", [
      [file("a.ts")],
      [folder("node_modules", [[file("x.js")]]), file("b.ts")],
    ]);
    DataTransferItem.prototype.webkitGetAsEntry = () => root as unknown as FileSystemEntry;
  });
  await drop(page, "soltada", []);

  await expect(heading(page, REVIEW)).toBeVisible();
  await expect(page.getByText("Se van a leer 2 archivos,")).toBeVisible();
});

test("a file dropped on /proyecto does not leave the page", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  const url = page.url();

  expect(await drop(page, "a.txt", [120])).toBe(true);
  expect(page.url()).toBe(url);
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("blames the connection, not the folder, when the engine cannot be downloaded", async ({
  page,
}) => {
  await openHome(page);
  await page.context().route(/\/_next\/static\//, (route) => route.abort());
  await page.evaluate(() => {
    Object.assign(window, {
      showDirectoryPicker: async () => ({ kind: "directory", name: "d", async *values() {} }),
    });
  });
  await page.getByRole("button", { name: "Elegir una carpeta" }).click();

  await expect(page.getByText("Error.")).toBeVisible();
  await expect(page.getByText("No se ha podido leer la carpeta.")).toHaveCount(0);
});

test("says so when the worker cannot be downloaded, and a retry works", async ({ page }) => {
  await openHome(page);
  await page.context().route(/\/_next\/static\//, (route) => route.abort());
  await chooseZip(page, zip(one));
  await expect(page.getByText("Error.")).toBeVisible();

  await page.context().unroute(/\/_next\/static\//);
  await chooseZip(page, zip(one));
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("R20: hostile names fit 360 px on review and summary", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openHome(page);
  const long = "ñ".repeat(120);
  await openFolder(
    page,
    {
      [`${long}/${long}/a/b/c/d/e/f/g/<img src=x onerror=alert(1)>.ts`]: "export const = ;\n",
      [`${long}/\u202Egpj.ts`]: "export function {{{\n",
      [`${"W".repeat(200)}.ts`]: "export const (\n",
    },
    `\u202E${"M".repeat(199)}`,
  );
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await analyze(page);
  for (const summary of await page.locator("summary").all()) await summary.click();

  await expect(page.locator("main img")).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

const focusedTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName);

test("R20: cancelling the opening with the keyboard does not lose the focus", async ({ page }) => {
  await openHome(page);
  await slowFolder(page);
  await page.getByRole("button", { name: "Cancelar" }).press("Enter");
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
  await expect.poll(() => focusedTag(page)).not.toBe("BODY");
});

test("R20: going back to the proposal with the keyboard keeps the focus", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  await page.getByRole("checkbox", { name: "Leer src", exact: true }).press("Space");
  const reset = page.getByRole("button", { name: "Volver a lo propuesto" });
  await reset.press("Enter");
  await expect(reset).toHaveCount(0);
  await expect.poll(() => focusedTag(page)).not.toBe("BODY");
});

test("R20: the last «Ver más» does not lose the focus", async ({ page }) => {
  await openHome(page);
  await openFolder(
    page,
    Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`src/f${i}.ts`, ""])),
  );
  const more = page.getByRole("button", { name: /^Ver más/ });
  await more.press("Enter");
  await expect(more).toHaveCount(0);
  await expect.poll(() => focusedTag(page)).not.toBe("BODY");
});

test("can open a folder again once the connection is back", async ({ page }) => {
  await openHome(page);
  await page.context().route(/\/_next\/static\//, (route) => route.abort());
  await page.evaluate(() => {
    Object.assign(window, {
      showDirectoryPicker: async () => ({
        kind: "directory",
        name: "d",
        async *values() {
          yield { kind: "file", name: "a.ts", getFile: async () => new File(["1"], "a.ts") };
        },
      }),
    });
  });
  const choose = page.getByRole("button", { name: "Elegir una carpeta" });
  await choose.click();
  await expect(page.getByText("Error.")).toBeVisible();

  await page.context().unroute(/\/_next\/static\//);
  await choose.click();
  await expect(heading(page, REVIEW)).toBeVisible();
});
