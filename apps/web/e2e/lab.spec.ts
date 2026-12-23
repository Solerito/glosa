import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, isHydrated, test } from "./fixtures.ts";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../../fixtures/projects/${name}`, import.meta.url));

const source = (name: string, content: string) => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(content),
});

async function open(page: Page) {
  await page.goto("/laboratorio");
  await expect.poll(() => isHydrated(page)).toBe(true);
}

async function analyze(page: Page, run = 1) {
  await page.getByRole("button", { name: "Analizar" }).click();
  const report = page.locator(`[data-testid="lab-report"][data-run="${run}"]`);
  await expect(report).toBeAttached({ timeout: 60_000 });
  return JSON.parse((await report.textContent()) ?? "");
}

const projects = [
  { name: "ts-basic", grammars: ["typescript", "tsx"], files: 5, unsupported: 1 },
  { name: "js-basic", grammars: ["javascript"], files: 4, unsupported: 1 },
  { name: "py-basic", grammars: ["python"], files: 1, unsupported: 0 },
  { name: "cs-basic", grammars: ["csharp"], files: 1, unsupported: 0 },
];

for (const { name, grammars, files, unsupported } of projects) {
  test(`analyzes ${name} under the policy`, async ({ page, watch, baseURL }) => {
    await open(page);
    await page.getByTestId("folder").setInputFiles(fixture(name));

    const { report } = await analyze(page);

    expect(report.status).toBe("done");
    expect(report.analyzed).toBe(files);
    // Los `expected.json` del motor están en la misma carpeta y no son código.
    expect(report.skipped).toEqual(unsupported ? { unsupported } : {});
    expect(report.filesWithErrors).toBe(0);
    expect(report.restarts).toBe(0);
    expect(report.nodes).toBeGreaterThan(20);
    expect(Object.keys(report.grammars).sort()).toEqual([...grammars].sort());
    expect(Object.keys(report.loadMs).sort()).toEqual([...grammars].sort());
    expect(await watch.violations()).toEqual([]);
    // Ni fuera del origen ni con nombres de archivo.
    expect(watch.requests.filter((url) => new URL(url).origin !== baseURL)).toEqual([]);
    const named =
      /cart|cartview|slug|inventory|library\.cs|catalog\.ts|legacy\.cts|badge\.jsx|(store|single)\.cjs/i;
    expect(watch.requests.filter((url) => named.test(url))).toEqual([]);
    expect(page.url()).toBe(`${baseURL}/laboratorio`);
  });
}

test("runs the worker from a static script with the fixed policy", async ({ page }) => {
  await open(page);
  await page.getByTestId("files").setInputFiles([source("one.ts", "const a = 1;\n")]);
  const started = page.waitForEvent("worker");
  const script = page.context().waitForEvent("response", {
    predicate: (response) => /\/_next\/static\/.*worker.*\.js/i.test(response.url()),
  });

  await analyze(page);

  expect((await started).url()).not.toMatch(/^(blob|data):/);
  expect((await script).headers()["content-security-policy"]).toBe(
    "default-src 'none'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'",
  );
});

test("survives deeply nested hostile files and analyzes what follows", async ({ page, watch }) => {
  await open(page);
  const sizes = [1024, 2040, 2049, 2050, 2051, 2060, 4096];
  await page
    .getByTestId("files")
    .setInputFiles([
      ...sizes.map((size) => source(`hostile-${size}.ts`, ";!".repeat(size))),
      source("broken.py", "def (:\n"),
      source("notes.txt", "texto"),
      source("huge.js", "//".padEnd(1024 * 1024 + 1, "a")),
      source("after.ts", "export const value: number = 1;\n"),
      source("after.cs", "class A { int B() => 1; }\n"),
    ]);

  const { report } = await analyze(page);

  expect(report.status).toBe("done");
  expect(report.files).toBe(sizes.length + 5);
  expect(report.skipped.unsupported).toBe(1);
  expect(report.skipped["too-large"]).toBe(1);
  // Cada hostil acaba analizado o anotado con su motivo, y los de después salen bien.
  const skipped = report.diagnostics.map((item: { path: string }) => item.path);
  expect(report.analyzed + skipped.length).toBe(report.files);
  expect(skipped).not.toContain("after.ts");
  expect(skipped).not.toContain("after.cs");
  expect(report.grammars.csharp.files).toBe(1);
  expect(await watch.violations()).toEqual([]);
});

test("cancels halfway and is ready again in under 500 ms", async ({ page, watch }) => {
  await open(page);
  const body = "export function add(a: number, b: number): number {\n  return a + b;\n}\n";
  const content = body.repeat(400);
  await page
    .getByTestId("files")
    .setInputFiles(Array.from({ length: 600 }, (_, i) => source(`file-${i}.ts`, content)));

  await page.getByRole("button", { name: "Analizar" }).click();
  await expect.poll(() => page.locator("progress").getAttribute("value")).not.toBe("0");
  await page.getByRole("button", { name: "Cancelar" }).click();

  await expect(page.getByRole("status")).toHaveText("Análisis cancelado.");
  const line = page.getByTestId("lab-cancel");
  await expect
    .poll(async () => JSON.parse((await line.getAttribute("data-json")) ?? "{}").workerReadyMs)
    .not.toBeNull();
  const cancel = JSON.parse((await line.getAttribute("data-json")) ?? "{}");
  expect(cancel.uiMs).toBeLessThan(500);
  expect(cancel.workerReadyMs).toBeLessThan(500);
  await expect(page.locator("progress")).toHaveCount(0);

  await page.getByTestId("files").setInputFiles([source("one.ts", "const a = 1;\n")]);
  const { report } = await analyze(page, 2);
  expect(report).toMatchObject({ status: "done", analyzed: 1 });
  expect(await watch.violations()).toEqual([]);
});

test("says so when nothing is compatible", async ({ page }) => {
  await open(page);
  await page.getByTestId("files").setInputFiles([source("notes.txt", "texto")]);

  await analyze(page);

  await expect(page.getByText("No hay código compatible.")).toBeVisible();
});

test("shows a clear error when the runtime cannot load", async ({ page }) => {
  await page.context().route("**/grammars/runtime.wasm", (route) => route.abort());
  await open(page);
  await page.getByTestId("files").setInputFiles([source("one.ts", "const a = 1;\n")]);

  const { report } = await analyze(page);

  expect(report).toMatchObject({ status: "failed", error: "runtime-load", analyzed: 0 });
  await expect(page.getByText("No se ha podido arrancar el analizador.")).toBeVisible();
  // En la región viva, para que un lector de pantalla diga también la causa.
  await expect(page.getByRole("status")).toContainText("No se ha podido arrancar el analizador.");
});

test("is not linked from home and asks not to be indexed", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('a[href*="laboratorio"]')).toHaveCount(0);

  await page.goto("/laboratorio");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("keeps the lab and worker code out of the home page", async ({ page, request }) => {
  const scriptsOf = async (path: string) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const urls = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.endsWith(".js")),
    );
    const texts = await Promise.all(urls.map(async (url) => (await request.get(url)).text()));
    return texts.join("\n");
  };

  const home = await scriptsOf("/");
  const lab = await scriptsOf("/laboratorio");

  for (const marker of ["lab-report", "parse.worker", "runtime-load-failed"]) {
    expect(home).not.toContain(marker);
  }
  expect(lab).toContain("lab-report");
  // Sin esto, un marcador que el empaquetado borrase daría la portada por limpia.
  expect(lab).toContain("runtime-load-failed");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`has no accessibility issues with results in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page);
    await page
      .getByTestId("files")
      .setInputFiles([source("one.ts", "const a = 1;\n"), source("notes.txt", "texto")]);
    await analyze(page);
    await page.getByText("Datos en JSON").click();

    const results = await new AxeBuilder({ page }).analyze();

    expect(results.violations).toEqual([]);
  });
}

test("does not scroll sideways at 360 px with long names", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page);
  await page
    .getByTestId("files")
    .setInputFiles([source(`${"a".repeat(120)}.ts`, "const a = 1;\n"), source("x.txt", "x")]);
  await analyze(page);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(0);
});

test("can be driven with the keyboard", async ({ page }) => {
  await open(page);
  await page.getByTestId("files").setInputFiles([source("one.ts", "const a = 1;\n")]);
  const button = page.getByRole("button", { name: "Analizar" });
  await button.focus();

  await button.press("Enter");

  await expect(page.getByRole("status")).toHaveText("Análisis terminado.");
});

test("reads empty, BOM, CRLF, invalid UTF-8 and odd names", async ({ page, watch }) => {
  await open(page);
  const names = ["__proto__.ts", "constructor.py", ".ts", "UPPER.TS", "ñandú café.cs"];
  await page
    .getByTestId("files")
    .setInputFiles([
      ...names.map((name) => source(name, "")),
      source("bom.py", "\uFEFF"),
      source("bom.ts", "\uFEFFexport const a = 1;\r\n"),
      source("crlf.cs", "class A\r\n{\r\n    int B() => 1;\r\n}\r\n"),
      { name: "bytes.js", mimeType: "text/plain", buffer: Buffer.from([0xff, 0xfe, 0x00, 0xc3]) },
      source("max.js", "//".padEnd(1024 * 1024, "a")),
      source("Makefile", "all:"),
    ]);

  const { report } = await analyze(page);

  expect(report).toMatchObject({ status: "done", files: 11, analyzed: 10, restarts: 0 });
  expect(report.diagnostics).toEqual([{ path: "Makefile", reason: "unsupported" }]);
  expect(await watch.violations()).toEqual([]);
});

test("goes on with the other languages when one grammar is not there", async ({ page }) => {
  await page.context().route(/\/grammars\/python\.wasm/, (route) => route.fulfill({ status: 404 }));
  await open(page);
  await page
    .getByTestId("files")
    .setInputFiles([source("a.py", "a = 1\n"), source("b.ts", "const b = 1;\n")]);

  const { report } = await analyze(page);

  expect(report).toMatchObject({ status: "done", analyzed: 1 });
  expect(report.skipped).toEqual({ "grammar-failed": 1 });
});

test("can analyze again after the runtime failed to load, without reloading", async ({ page }) => {
  let requests = 0;
  await page.context().route(/\/grammars\/runtime\.wasm/, (route) => {
    requests += 1;
    return requests === 1 ? route.abort() : route.continue();
  });
  await open(page);
  await page.getByTestId("files").setInputFiles([source("one.ts", "const a = 1;\n")]);
  expect((await analyze(page)).report).toMatchObject({ error: "runtime-load" });

  const { report } = await analyze(page, 2);

  expect(report).toMatchObject({ status: "done", analyzed: 1 });
  expect(requests).toBe(2);
});

/** El runtime no llega nunca: el análisis se queda cargando todo lo que haga falta. */
async function hangRuntime(page: Page) {
  let requests = 0;
  await page.context().route(/\/grammars\/runtime\.wasm/, () => {
    requests += 1;
  });
  return () => requests;
}

// El reloj de la página está parado: solo avanza lo que dice la prueba, así que no depende de la
// velocidad de la máquina. Falla si la interfaz repinta el progreso cada más de 250 ms.
test("repaints the progress at least every 250 ms", async ({ page }) => {
  await page.clock.install();
  const requests = await hangRuntime(page);
  await open(page);
  await page.getByTestId("files").setInputFiles([source("one.ts", "const a = 1;\n")]);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await page.getByRole("button", { name: "Analizar" }).click();
  await expect.poll(requests).toBe(1);
  const line = page.getByText(/^0 de 1 archivos\./);
  await expect(line).toBeVisible();

  let previous = await line.innerText();
  for (let step = 0; step < 4; step += 1) {
    await page.clock.runFor(250);
    await expect(line).not.toHaveText(previous);
    previous = await line.innerText();
  }
});

test("cancels while the analyzer is still loading", async ({ page }) => {
  const requests = await hangRuntime(page);
  await open(page);
  await page.getByTestId("files").setInputFiles([source("one.ts", "const a = 1;\n")]);
  await page.getByRole("button", { name: "Analizar" }).click();
  await expect.poll(requests).toBe(1);

  await page.getByRole("button", { name: "Cancelar" }).click();

  await expect(page.getByRole("status")).toHaveText("Análisis cancelado.");
  await page.context().unrouteAll();
  expect((await analyze(page, 2)).report).toMatchObject({ status: "done", analyzed: 1 });
});

test("keeps the keyboard focus on a control after cancelling", async ({ page }) => {
  const requests = await hangRuntime(page);
  await open(page);
  await page.getByTestId("files").setInputFiles([source("one.ts", "const a = 1;\n")]);
  await page.getByRole("button", { name: "Analizar" }).click();
  await expect.poll(requests).toBe(1);
  const cancel = page.getByRole("button", { name: "Cancelar" });
  await cancel.focus();

  await cancel.press("Enter");

  await expect(page.getByRole("status")).toHaveText("Análisis cancelado.");
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
});

test("does not say there is no code when its grammar is missing", async ({ page }) => {
  await page.context().route(/\/grammars\/python\.wasm/, (route) => route.fulfill({ status: 404 }));
  await open(page);
  await page.getByTestId("files").setInputFiles([source("a.py", "a = 1\n")]);

  await analyze(page);

  await expect(page.getByText("no se ha podido cargar su gramática: 1")).toBeVisible();
  await expect(page.getByText("No hay código compatible.")).toHaveCount(0);
});

test("warns about the file limit only for files it would analyze", async ({ page }) => {
  await open(page);
  const input = page.getByTestId("files");
  const many = (extension: string) =>
    Array.from({ length: 5001 }, (_, i) => source(`${i}.${extension}`, "x"));
  const warning = page.getByText("Se analizan como mucho 5000 archivos");

  await input.setInputFiles([...many("png"), source("one.ts", "const a = 1;\n")]);
  await expect(page.getByRole("status")).toHaveText("Archivos elegidos: 5002.");
  await expect(warning).toHaveCount(0);

  await input.setInputFiles(many("ts"));
  await expect(warning).toBeVisible();
});

// Un worker de mentira que da señales de vida y nunca acaba: solo puede cortarlo el tiempo total.
test("announces that the result is partial when the total time runs out", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    class EndlessWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      timer: ReturnType<typeof setInterval> | undefined;
      constructor() {
        queueMicrotask(() => this.onmessage?.({ data: { type: "ready" } }));
      }
      postMessage({ jobId }: { jobId: string }) {
        const data = { type: "reading", jobId, index: 0 };
        this.timer = setInterval(() => this.onmessage?.({ data }), 5000);
      }
      terminate() {
        clearInterval(this.timer);
      }
    }
    window.Worker = EndlessWorker as unknown as typeof Worker;
  });
  await open(page);
  await page.getByTestId("files").setInputFiles([source("one.ts", "const a = 1;\n")]);
  await page.getByRole("button", { name: "Analizar" }).click();

  // A saltos: cada uno dispara cada temporizador una sola vez. Uno a uno, WebKit no acaba a tiempo.
  for (let jump = 0; jump < 25; jump += 1) await page.clock.fastForward(5000);

  await expect(page.getByRole("status")).toContainText("el resultado es parcial");
});
