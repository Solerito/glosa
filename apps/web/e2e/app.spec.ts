import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import {
  analyze,
  count,
  fakeFolder,
  fixtureProject,
  heading,
  openFolder,
  openHome,
  openSample,
} from "./app.ts";
import { expect, settled, test } from "./fixtures.ts";

const zip = (path: string) => fileURLToPath(new URL(`../../../fixtures/${path}`, import.meta.url));
const REVIEW = "Revisa qué se va a leer";
const one = { "one.ts": "export const a = 1;\n" };

/** Nombres que no pueden aparecer en ninguna petición. */
function names(requests: string[], pattern: RegExp) {
  return requests.filter((url) => pattern.test(url));
}

/** La dirección de una vista con el proyecto ya guardado. */
const savedUrl = (baseURL: string | undefined, view: string) =>
  new RegExp(`^${baseURL}/proyecto#vista=${view}&proyecto=[0-9a-f-]{36}$`);

const external = (requests: string[], origin: string) =>
  requests.filter((url) => !url.startsWith("blob:") && new URL(url).origin !== origin);

for (const path of ["github/slugify-main.zip", "windows/compress-archive.zip"]) {
  test(`opens and analyzes ${path}`, async ({ page, watch, baseURL }) => {
    await openHome(page);

    await page.getByTestId("zip-input").setInputFiles(zip(path));
    await expect(heading(page, REVIEW)).toBeVisible();
    await analyze(page);

    expect(await watch.violations()).toEqual([]);
    expect(external(watch.requests, baseURL ?? "")).toEqual([]);
    const paths = watch.requests.filter((url) => !url.includes("/_next/"));
    expect(names(paths, /slugify|compress-archive|\.(ts|js|cs|py)($|\?)/i)).toEqual([]);
    expect(page.url()).toMatch(savedUrl(baseURL, "resumen"));
  });
}

for (const name of [
  "ts-basic",
  "js-basic",
  "ts-api",
  "ts-workspace",
  "py-basic",
  "py-api",
  "cs-basic",
]) {
  test(`analyzes the folder ${name}`, async ({ page, watch }) => {
    await openHome(page);

    await page.getByTestId("folder-input").setInputFiles(fixtureProject(name));
    await expect(heading(page, REVIEW)).toBeVisible();
    await analyze(page);

    await expect(page.getByText(name, { exact: true })).toBeVisible();
    await expect(count(page, "Símbolos")).not.toHaveText("0");
    expect(await watch.violations()).toEqual([]);
  });
}

test("says there is no compatible code in a language it does not know", async ({ page }) => {
  await openHome(page);

  await openFolder(page, { "main.go": "package main\n", "lib/util.go": "package lib\n" });

  await expect(page.getByText("No hay código compatible.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Analizar", exact: true })).toBeDisabled();
  await expect(page.getByText("lenguaje no admitido todavía").first()).toBeVisible();
});

test("goes through the sample with back, forward and reload", async ({ page, watch, baseURL }) => {
  await openHome(page);
  await openSample(page);
  expect(page.url()).toBe(`${baseURL}/proyecto#vista=revision`);
  await expect(page.getByText("no se han recorrido")).toHaveCount(0);

  const box = page.getByRole("checkbox", { name: "Leer src", exact: true });
  const total = page.getByText(/^Se van a leer/);
  const before = await total.innerText();
  await box.uncheck();
  await expect(total).not.toHaveText(before);
  await page.getByRole("button", { name: "Volver a lo propuesto" }).click();
  await expect(total).toHaveText(before);

  await analyze(page);
  await expect(count(page, "Endpoints")).not.toHaveText("0");
  await expect(heading(page, "Resumen")).toBeFocused();

  await page.goBack();
  await expect(heading(page, REVIEW)).toBeFocused();
  await page.goForward();
  await expect(heading(page, "Resumen")).toBeFocused();

  expect(names(watch.requests, /factura|invoice|schema\.prisma|server\.ts|app\.ts/i)).toEqual([]);
  expect(external(watch.requests, baseURL ?? "")).toEqual([]);
  expect(await watch.violations()).toEqual([]);

  await page.reload();
  // Se ha guardado: vuelve el proyecto, en la misma vista.
  await expect(heading(page, "Resumen")).toBeVisible();
  await page.getByRole("link", { name: "Glosa", exact: true }).click();
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeEnabled();
});

test("retries the sample and then keeps it without network", async ({ page }) => {
  let requests = 0;
  await page.route("**/sample/taller.zip", (route) => {
    requests += 1;
    return requests === 1 ? route.abort() : route.continue();
  });
  await openHome(page);
  await page.getByRole("button", { name: "Abrir el ejemplo" }).click();
  await expect(page.getByText("No se ha podido descargar el ejemplo.")).toBeVisible();

  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(heading(page, REVIEW)).toBeVisible();
  await page.getByRole("link", { name: "Glosa" }).click();
  await openSample(page);

  expect(requests).toBe(2);
});

test("explains a damaged zip on the home page", async ({ page }) => {
  await openHome(page);

  await page.getByTestId("zip-input").setInputFiles({
    name: "roto.zip",
    mimeType: "application/zip",
    buffer: Buffer.from("esto no es un zip"),
  });

  await expect(page.getByText("No se puede leer el zip")).toBeVisible();
});

test("does not walk dependency folders of a picked folder", async ({ page }) => {
  await openHome(page);

  await openFolder(page, { ...one, "node_modules/x/index.js": "", ".git/HEAD": "" });

  await expect(page.getByText("no se ha recorrido: dependencias")).toBeVisible();
  await expect(page.getByText("Se va a leer 1 archivo,")).toBeVisible();
});

test("does nothing when the picker is closed and warns when it is denied", async ({ page }) => {
  await openHome(page);
  const pick = async (name: string) => {
    await page.evaluate((error) => {
      Object.assign(window, {
        showDirectoryPicker: () => Promise.reject(new DOMException("x", error)),
      });
    }, name);
    await page.getByRole("button", { name: "Elegir una carpeta" }).click();
  };

  await pick("AbortError");
  await expect(page.getByText("Error.")).toHaveCount(0);
  await pick("NotAllowedError");
  await expect(page.getByText("No se ha podido leer la carpeta.")).toBeVisible();
});

/** Suelta archivos sobre un punto de la página que no es la hoja. */
async function drop(page: Page, files: { name: string; base64: string }[]) {
  await page.evaluate((list) => {
    const transfer = new DataTransfer();
    for (const { name, base64 } of list) {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], name));
    }
    for (const type of ["dragover", "drop"]) {
      document
        .querySelector("h1")
        ?.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
    }
  }, files);
}

test("accepts a dropped zip and rejects anything else", async ({ page, baseURL, request }) => {
  const archive = (await (await request.get("/sample/taller.zip")).body()).toString("base64");
  await openHome(page);
  const warning = page.getByText("Suelta un solo .zip o una sola carpeta.");

  await drop(page, [{ name: "notas.txt", base64: "eA==" }]);
  await expect(warning).toBeVisible();
  await drop(page, [
    { name: "a.zip", base64: "eA==" },
    { name: "b.zip", base64: "eA==" },
  ]);
  await expect(warning).toBeVisible();
  expect(page.url()).toBe(`${baseURL}/`);

  await drop(page, [{ name: "taller.zip", base64: archive }]);
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("runs the worker from a static script with the fixed policy", async ({ page }) => {
  await openHome(page);
  const started = page.waitForEvent("worker");
  const script = page.context().waitForEvent("response", {
    predicate: (response) => /\/_next\/static\/.*worker.*\.js/i.test(response.url()),
  });

  await openFolder(page, one);

  expect((await started).url()).not.toMatch(/^(blob|data):/);
  expect((await script).headers()["content-security-policy"]).toBe(
    "default-src 'none'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'",
  );
});

test("survives hostile and odd files and analyzes what follows", async ({ page, watch }) => {
  await openHome(page);
  const sizes = [1024, 2040, 2049, 2050, 2051, 2060, 4096];
  const hostile = Object.fromEntries(
    sizes.map((size) => [`hostile-${size}.ts`, ";!".repeat(size)]),
  );
  await openFolder(page, {
    ...hostile,
    "__proto__.ts": "",
    "constructor.js": "",
    "ñandú café.ts": "\uFEFFexport const a = 1;\r\n",
    "bytes.js": "\u0000\u0001",
    "huge.js": "//".padEnd(1024 * 1024 + 1, "a"),
    "zz-after.ts": "export function after(): number {\n  return 1;\n}\n",
  });

  await analyze(page);

  await expect(count(page, "Símbolos")).not.toHaveText("0");
  expect(await watch.violations()).toEqual([]);
});

const many = (total: number) => {
  const body = "export function add(a: number, b: number): number {\n  return a + b;\n}\n";
  const content = body.repeat(400);
  return Object.fromEntries(Array.from({ length: total }, (_, i) => [`src/file-${i}.ts`, content]));
};

test("cancels in under 500 ms and keeps the choices", async ({ page, watch }) => {
  await openHome(page);
  await openFolder(page, { ...many(400), "extra.ts": "export const x = 1;\n" });
  await page.getByRole("checkbox", { name: "Leer extra.ts" }).uncheck();
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  await expect(page.getByText(/[1-9]\d* de 400 archivos\./)).toBeVisible();

  const elapsed = await page.evaluate(async () => {
    const start = performance.now();
    const buttons = [...document.querySelectorAll("button")];
    buttons.find((button) => button.textContent === "Cancelar")?.click();
    while (document.querySelector("h1")?.textContent === "Analizando") {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return performance.now() - start;
  });

  expect(elapsed).toBeLessThan(500);
  await expect(heading(page, REVIEW)).toBeFocused();
  await expect(page.getByRole("checkbox", { name: "Leer extra.ts" })).not.toBeChecked();
  expect(await watch.violations()).toEqual([]);
});

test("offers to retry when the runtime cannot load", async ({ page }) => {
  // Falla hasta que se reintenta: un fallo suelto ya lo salva la segunda petición del worker.
  let isDown = true;
  let served = 0;
  await page.context().route(/\/grammars\/runtime\.wasm/, (route) => {
    if (isDown) return route.abort();
    served += 1;
    return route.continue();
  });
  await openHome(page);
  await openFolder(page, one);
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  await expect(heading(page, "El análisis no ha terminado")).toBeFocused();
  await expect(page.getByText("No se ha podido cargar el analizador.")).toBeVisible();

  isDown = false;
  await page.getByRole("button", { name: "Reintentar" }).click();

  await expect(heading(page, "Referencia")).toBeVisible();
  expect(served).toBe(1);
});

test("goes on when one grammar is not there and says it", async ({ page }) => {
  await page
    .context()
    .route(/\/grammars\/javascript\.wasm/, (route) => route.fulfill({ status: 404 }));
  await openHome(page);
  await openFolder(page, { ...one, "b.js": "export const b = 1;\n" });

  await analyze(page);

  await expect(
    page.getByText(
      "No se ha podido cargar el analizador de JavaScript. Comprueba la conexión y analiza otra vez.",
    ),
  ).toBeVisible();
});

/** Un worker de mentira, para lo que el de verdad no hace cuando se le pide. */
async function fakeWorker(page: Page, mode: "slow" | "partial") {
  await page.addInitScript((kind) => {
    class FakeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      timer: ReturnType<typeof setInterval> | undefined;
      constructor() {
        queueMicrotask(() => this.emit({ type: "ready" }));
      }
      emit(data: unknown) {
        this.onmessage?.({ data });
      }
      postMessage({ type, jobId }: { type: string; jobId: string }) {
        if (type === "inventory") {
          const file = {
            path: "one.ts",
            size: 1,
            role: "source",
            language: "typescript",
            isTest: false,
            decision: { kind: "include" },
          };
          const inventory = { name: "demo", files: [file], omittedFolders: [], diagnostics: [] };
          this.emit({ type: "result", jobId, payload: { kind: "inventory", inventory } });
        } else if (kind === "slow") {
          let done = 0;
          this.timer = setInterval(() => {
            done += 1;
            this.emit({ type: "progress", jobId, phase: "read", done, total: 999, path: "one.ts" });
          }, 100);
        } else {
          const limit = {
            severity: "warning",
            code: "limit-reached",
            params: { limit: "total-time" },
            at: null,
          };
          const model = {
            name: "demo",
            files: [],
            modules: [],
            symbols: [],
            relations: [],
            endpoints: [],
            diagnostics: [limit],
            coverage: { documented: 0, total: 0 },
          };
          const project = { model, sources: [] };
          this.emit({ type: "result", jobId, payload: { kind: "project", project } });
        }
      }
      terminate() {
        clearInterval(this.timer);
      }
    }
    window.Worker = FakeWorker as unknown as typeof Worker;
  }, mode);
}

// Con el reloj parado solo avanza lo que dice la prueba: no depende de la máquina.
test("repaints the progress at least every 250 ms", async ({ page }) => {
  await page.clock.install();
  await fakeWorker(page, "slow");
  await openHome(page);
  await openFolder(page, one);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  const line = page.getByText(/de 999 archivos\./);
  await page.clock.runFor(250);
  await expect(line).toBeVisible();

  let previous = await line.innerText();
  for (let step = 0; step < 4; step += 1) {
    await page.clock.runFor(250);
    await expect(line).not.toHaveText(previous);
    previous = await line.innerText();
  }
});

test("warns that the result is partial", async ({ page }) => {
  await fakeWorker(page, "partial");
  await openHome(page);
  await openFolder(page, one);

  await analyze(page);

  await expect(page.getByText("Resultado parcial")).toBeVisible();
});

test("keeps the engine out of the home page", async ({ page, request }) => {
  const scripts = async () => {
    await settled(page);
    const urls = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.endsWith(".js")),
    );
    const texts = await Promise.all(urls.map(async (url) => (await request.get(url)).text()));
    return texts.join("\n");
  };
  await page.goto("/");
  const home = await scripts();
  await openSample(page);
  await analyze(page);
  const after = await scripts();

  // Texto que solo está en el código del motor.
  expect(home).not.toContain("web-tree-sitter");
  expect(home).not.toContain("tree_sitter");
  expect(after.length).toBeGreaterThan(home.length);
});

test("lists 200 children at a time in a project with 19000 files", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "La medida basta en un motor");
  await openHome(page);
  const files = Object.fromEntries(
    Array.from({ length: 19_000 }, (_, i) => [`src/f${String(i).padStart(5, "0")}.ts`, ""]),
  );
  await fakeFolder(page, files);
  let start = Date.now();
  await page.getByRole("button", { name: "Elegir una carpeta" }).click();
  await expect(heading(page, REVIEW)).toBeVisible({ timeout: 60_000 });
  console.log(`20000: revisión en ${Date.now() - start} ms`);

  await expect(page.getByRole("checkbox")).toHaveCount(201);
  await expect(page.getByText("Hay 19.000 archivos incluidos")).toBeVisible();
  await page.getByRole("button", { name: "Ver más (quedan 18.800)" }).click();
  await expect(page.getByRole("checkbox")).toHaveCount(401);
  start = Date.now();
  await page.getByRole("checkbox", { name: "Leer src", exact: true }).uncheck();
  await expect(page.getByText("No hay código compatible.")).toBeVisible();
  console.log(`20000: excluir la carpeta en ${Date.now() - start} ms`);
});

test("causes no long task in the main thread while analyzing", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "`longtask` solo existe en Chromium");
  // Son 600 archivos y 17 MB: en la CI ha tardado de 16 s a más de 30, el tope general.
  test.setTimeout(120_000);
  // La hora a la que llega el resultado, para apartar la tarea que lo recibe.
  await page.addInitScript(() => {
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", (event) => {
          // Solo el del proyecto: después llegan los de los tonos.
          if (event.data.payload?.kind === "project") {
            Object.assign(window, { resultAt: performance.now() });
          }
        });
      }
    };
  });
  await openHome(page);
  await openFolder(page, many(600));
  await page.evaluate(() => {
    const tasks: { start: number; duration: number }[] = [];
    new PerformanceObserver((list) => {
      for (const { startTime, duration } of list.getEntries()) {
        tasks.push({ start: startTime, duration });
      }
    }).observe({ type: "longtask" });
    Object.assign(window, { tasks, from: performance.now() });
  });

  await analyze(page);

  const measured = await page.evaluate(() => {
    const { tasks, from, resultAt } = window as unknown as {
      tasks: { start: number; duration: number }[];
      from: number;
      resultAt: number;
    };
    const after = tasks.filter(({ start }) => start >= from);
    // El escuchador corre tras `onmessage`: la tarea del resultado es la que lo contiene.
    const receives = ({ start, duration }: { start: number; duration: number }) =>
      start <= resultAt && resultAt <= start + duration + 1;
    const others = after.filter((task) => !receives(task));
    return {
      result: after.filter(receives).map(({ duration }) => duration),
      during: others.filter(({ start }) => start < resultAt).map(({ duration }) => duration),
      // Ya con el resultado: preparar y pintar la referencia y el resumen.
      showing: others.filter(({ start }) => start >= resultAt).map(({ duration }) => duration),
    };
  });
  const { result, during, showing } = measured;
  console.log(`tareas largas: resultado ${result}, analizando ${during}, al enseñar ${showing}`);
  expect(during).toEqual([]);
  // `buildReference` es una sola llamada: aquí son 240.000 símbolos.
  expect(Math.max(0, ...showing)).toBeLessThan(1000);
});

const states: [string, (page: Page) => Promise<void>][] = [
  [
    "home with an error",
    async (page) => {
      await drop(page, [{ name: "a.txt", base64: "eA==" }]);
      await expect(page.getByText("Suelta un solo .zip")).toBeVisible();
    },
  ],
  [
    "review",
    async (page) => {
      await openSample(page);
    },
  ],
  [
    "summary",
    async (page) => {
      await openSample(page);
      await analyze(page);
      for (const summary of await page.locator("summary").all()) await summary.click();
    },
  ],
  [
    "analysis",
    async (page) => {
      await page.context().route(/\/grammars\/runtime\.wasm/, () => {});
      await openFolder(page, one);
      await page.getByRole("button", { name: "Analizar", exact: true }).click();
      await expect(heading(page, "Analizando")).toBeVisible();
    },
  ],
  [
    "failure",
    async (page) => {
      await page.context().route(/\/grammars\/runtime\.wasm/, (route) => route.abort());
      await openFolder(page, one);
      await page.getByRole("button", { name: "Analizar", exact: true }).click();
      await expect(heading(page, "El análisis no ha terminado")).toBeVisible();
    },
  ],
  [
    "no project",
    async (page) => {
      await page.goto("/proyecto");
      await expect(heading(page, "No hay ningún proyecto abierto")).toBeVisible();
    },
  ],
];

for (const [name, reach] of states) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`${name} is accessible in ${colorScheme} mode and fits 360 px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await openHome(page);
      await reach(page);
      // Al navegar en el cliente, Next cambia el título un instante después que la pantalla.
      await expect(page).toHaveTitle(/Glosa/);

      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.setViewportSize({ width: 360, height: 780 });
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
}

test("breaks a very long project name with markup and shows it as text", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openHome(page);
  const name = `<img src=x>${"a".repeat(190)}`;

  await openFolder(page, { [`${"b".repeat(150)}.ts`]: "" }, name);

  await expect(page.getByText(name)).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("can be driven with the keyboard", async ({ page }) => {
  await openHome(page);
  const sample = page.getByRole("button", { name: "Abrir el ejemplo" });
  await sample.focus();
  await sample.press("Enter");
  await expect(heading(page, REVIEW)).toBeFocused();

  const folder = page.getByRole("button", { name: "Carpeta src", exact: true });
  await folder.focus();
  // Empieza plegada: en el ejemplo, `src` es la cuarta carpeta y solo se abren las tres primeras.
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await folder.press("Enter");
  await expect(folder).toHaveAttribute("aria-expanded", "true");
  await folder.press("Enter");
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  const box = page.getByRole("checkbox", { name: "Leer src", exact: true });
  await box.focus();
  await box.press("Space");
  await expect(box).not.toBeChecked();
  await box.press("Space");

  const button = page.getByRole("button", { name: "Analizar", exact: true });
  await button.focus();
  await button.press("Enter");
  await expect(heading(page, "Referencia")).toBeFocused();
});

test("replaces the open project with the next one", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  await analyze(page);
  await page.getByRole("link", { name: "Abrir otro proyecto" }).click();

  await openFolder(page, one, "segundo");

  await expect(page.getByText("segundo", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Resumen" })).toHaveCount(0);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the home page reads and says it is needed", async ({ page, request }) => {
    await page.goto("/");

    // Desactivarlo por el protocolo no hace que el navegador pinte `noscript`: se mira el HTML.
    const html = await (await request.get("/")).text();
    expect(html).toMatch(/<noscript>.*Glosa necesita JavaScript.*<\/noscript>/);
    await expect(
      page.getByText("El código se analiza en tu navegador y no se ejecuta."),
    ).toBeVisible();
  });
});

test("has a folder button only where a folder can be chosen", async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "showDirectoryPicker");
    Reflect.deleteProperty(Window.prototype, "showDirectoryPicker");
    Reflect.deleteProperty(HTMLInputElement.prototype, "webkitdirectory");
  });
  await openHome(page);
  await fakeFolder(page, one);
  await page.reload();
  await expect(page.getByRole("button", { name: "Elegir un .zip" })).toBeEnabled();

  await expect(page.getByRole("button", { name: "Elegir una carpeta" })).toHaveCount(0);
});

const HOME = "La documentación, al margen de tu código";

/** En estrecho las secciones van en el panel. */
async function goToSection(page: Page, name: string) {
  const index = page.getByRole("button", { name: "Índice" });
  if (await index.isVisible()) await index.click();
  await page.getByRole("link", { name, exact: true }).click();
}

for (const [how, name] of [
  ["the link", "Abrir otro proyecto"],
  ["the brand", "Glosa"],
] as const) {
  test(`R17: back after leaving through ${how} shows the summary again`, async ({
    page,
    baseURL,
  }) => {
    await openHome(page);
    await openSample(page);
    await analyze(page);
    await page.getByRole("link", { name, exact: true }).click();
    await expect(heading(page, HOME)).toBeVisible();

    await page.goBack();

    await expect(page).toHaveURL(savedUrl(baseURL, "resumen"));
    await expect(heading(page, "Resumen")).toBeVisible();
    await expect(heading(page, HOME)).toHaveCount(0);
  });
}

test("R17: back and forward work across the header sections", async ({ page, baseURL }) => {
  await openHome(page);
  await openSample(page);
  await analyze(page);
  await goToSection(page, "Revisión");
  await expect(heading(page, REVIEW)).toBeFocused();
  await page.getByRole("link", { name: "Glosa", exact: true }).click();
  await expect(heading(page, HOME)).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(savedUrl(baseURL, "revision"));
  await expect(heading(page, REVIEW)).toBeVisible();
  await page.goBack();
  await expect(heading(page, "Resumen")).toBeVisible();
  await page.goForward();
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("R17: Ctrl and click on a section opens a tab and stays", async ({ page, isMobile }) => {
  test.skip(isMobile, "Sin teclado");
  await openHome(page);
  await openSample(page);
  await analyze(page);
  const tab = page.context().waitForEvent("page");

  await page
    .getByRole("link", { name: "Revisión", exact: true })
    .click({ modifiers: ["ControlOrMeta"] });

  await (await tab).close();
  await expect(heading(page, "Resumen")).toBeVisible();
});

test("keeps the result when the choices change and says it is the old one", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  await analyze(page);
  await goToSection(page, "Revisión");
  const stale = page.getByText("El resumen es de la selección anterior.");
  const box = page.getByRole("checkbox", { name: "Leer src", exact: true });
  await expect(stale).toHaveCount(0);

  await box.uncheck();
  await expect(stale).toBeVisible();
  await goToSection(page, "Resumen");
  await expect(count(page, "Endpoints")).not.toHaveText("0");
  await goToSection(page, "Revisión");
  await box.check();
  await expect(stale).toHaveCount(0);
});

test("keeps the open project when the picker is closed or denied", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  const url = page.url();
  await page.getByRole("link", { name: "Glosa", exact: true }).click();
  for (const error of ["AbortError", "NotAllowedError"]) {
    await page.evaluate((name) => {
      Object.assign(window, {
        showDirectoryPicker: () => Promise.reject(new DOMException("x", name)),
      });
    }, error);
    await page.getByRole("button", { name: "Elegir una carpeta" }).click();
  }
  await expect(page.getByText("No se ha podido leer la carpeta.")).toBeVisible();

  await page.goBack();

  await expect(page).toHaveURL(url);
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("says so when the chosen folder comes empty", async ({ page }) => {
  await openHome(page);

  await page.getByTestId("folder-input").dispatchEvent("change");

  await expect(page.getByText("No hay código compatible.")).toBeVisible();
});

test("keeps the focus somewhere useful when opening fails", async ({ page }) => {
  await page.route("**/sample/taller.zip", (route) => route.abort());
  await openHome(page);
  await page.getByRole("button", { name: "Abrir el ejemplo" }).press("Enter");
  await expect(page.getByRole("button", { name: "Reintentar" })).toBeFocused();

  await page.getByRole("button", { name: "Reintentar" }).press("Enter");
  await expect(page.getByRole("button", { name: "Reintentar" })).toBeFocused();
});
