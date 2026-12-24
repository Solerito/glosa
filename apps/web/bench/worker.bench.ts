/**
 * Banco de la tarea 0.5. Recibe las carpetas en `GLOSA_BENCH_PROJECTS`, separadas como en `PATH`.
 * No escribe nombres de archivo de los proyectos ni en la consola ni en el JSON.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { arch, cpus, release, tmpdir, totalmem, type } from "node:os";
import path from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { heading } from "../e2e/app.ts";
import { createDatasets, type Dataset } from "./datasets.ts";
import { type MemoryResult, measureMemory } from "./memory.ts";

const REPETITIONS = Number(process.env.GLOSA_BENCH_REPETITIONS ?? 3);
const REVIEW = "Revisa qué se va a leer";

interface Run {
  totalMs: number;
  /** Tareas largas entre pulsar «Analizar» y ver el resumen. Solo las mide Chromium. */
  longTasksMs: number[];
}

const sources = (process.env.GLOSA_BENCH_PROJECTS ?? "").split(path.delimiter).filter(Boolean);
let datasets: Dataset[] = [];
let remove = () => {};

test.beforeAll(() => {
  if (sources.length === 0) return;
  ({ datasets, remove } = createDatasets(sources));
});
test.afterAll(() => remove());

/** Un contexto nuevo, sin caché HTTP, con el proyecto ya en la revisión. */
async function withPage<T>(
  browser: Browser,
  baseURL: string,
  dataset: Dataset,
  problems: string[],
  use: (page: Page) => Promise<T>,
): Promise<T> {
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    page.on("console", (message) => {
      if (/content.security.policy|refused to/i.test(message.text())) problems.push("csp");
    });
    page.on("request", (request) => {
      if (new URL(request.url()).origin !== baseURL) problems.push("external request");
    });
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Elegir un .zip" })).toBeEnabled();
    await page.getByTestId("folder-input").setInputFiles(dataset.folder);
    await expect(heading(page, REVIEW)).toBeVisible({ timeout: 120_000 });
    return await use(page);
  } finally {
    await context.close();
  }
}

/** El reloj va en la página, para no contar las idas y venidas de Playwright. */
function analyze(page: Page): Promise<Run> {
  return page.evaluate(async () => {
    const longTasksMs: number[] = [];
    let observer: PerformanceObserver | undefined;
    if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) longTasksMs.push(Math.round(entry.duration));
      });
      observer.observe({ type: "longtask" });
    }
    const start = performance.now();
    const buttons = [...document.querySelectorAll("button")];
    buttons.find((button) => button.textContent === "Analizar")?.click();
    for (;;) {
      const title = document.querySelector("h1")?.textContent;
      if (title === "Referencia") break;
      if (title === "El análisis no ha terminado") throw new Error("análisis fallido");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const totalMs = Math.round(performance.now() - start);
    await new Promise((resolve) => setTimeout(resolve, 100));
    observer?.disconnect();
    return { totalMs, longTasksMs };
  });
}

/** `null`: ha terminado antes de poder cancelar. */
function cancelAfter(page: Page, delayMs: number): Promise<number | null> {
  return page.evaluate(async (delay) => {
    const button = (name: string) =>
      [...document.querySelectorAll("button")].find((item) => item.textContent === name);
    button("Analizar")?.click();
    await new Promise((resolve) => setTimeout(resolve, delay));
    const cancel = button("Cancelar");
    if (!cancel) return null;
    const start = performance.now();
    cancel.click();
    while (document.querySelector("h1")?.textContent === "Analizando") {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return Math.round(performance.now() - start);
  }, delayMs);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? Number.NaN;
  return ((sorted[middle - 1] ?? Number.NaN) + (sorted[middle] ?? Number.NaN)) / 2;
}

const round = (value: number) => Math.round(value * 10) / 10;

const summarize = (runs: Run[]) => ({
  totalMs: median(runs.map((run) => run.totalMs)),
  // Cada repetición por separado: la mediana escondería una primera lectura lenta.
  runs,
});

test("measures the analysis on real projects", async ({ browser, baseURL }, info) => {
  test.skip(sources.length === 0, "Falta GLOSA_BENCH_PROJECTS");
  const browserName = info.project.name;
  const origin = baseURL ?? "";
  const problems: string[] = [];
  const results = [];
  for (const dataset of datasets) {
    const cold: Run[] = [];
    const warm: Run[] = [];
    for (let i = 0; i < REPETITIONS; i += 1) {
      await withPage(browser, origin, dataset, problems, async (page) => {
        cold.push(await analyze(page));
        // Otra vez, con el mismo worker y las gramáticas cargadas.
        await page.getByRole("link", { name: "Revisión" }).click();
        await expect(heading(page, REVIEW)).toBeVisible();
        warm.push(await analyze(page));
      });
    }

    // Aparte, para que muestrear no cambie los tiempos.
    const memory: MemoryResult[] = [];
    if (browserName === "chromium") {
      for (let i = 0; i < REPETITIONS; i += 1) {
        await withPage(browser, origin, dataset, problems, async (page) => {
          const result = await measureMemory(browser, async () => {
            await analyze(page);
          });
          if (result) memory.push(result);
        });
      }
    }

    const summary = { cold: summarize(cold), warm: summarize(warm) };
    const cancelsMs: number[] = [];
    for (let i = 0; i < REPETITIONS; i += 1) {
      // Si el análisis acaba antes del clic, se reintenta a la mitad de tiempo.
      let delay = Math.round(summary.cold.totalMs / 2);
      let cancel: number | null;
      do {
        cancel = await withPage(browser, origin, dataset, problems, (page) =>
          cancelAfter(page, delay),
        );
        delay = Math.round(delay / 2);
      } while (cancel === null && delay >= 20);
      if (cancel !== null) cancelsMs.push(cancel);
    }

    const { name, files, bytes, extensions } = dataset;
    results.push({
      name,
      files,
      bytes,
      extensions,
      ...summary,
      memory:
        memory.length === 0
          ? null
          : {
              beforeMb: round(median(memory.map((item) => item.beforeMb))),
              peakMb: round(median(memory.map((item) => item.peakMb))),
              worstPeakMb: round(Math.max(...memory.map((item) => item.peakMb))),
              samples: memory.map((item) => item.samples),
            },
      cancelsMs,
    });
  }

  const output = {
    date: new Date().toISOString(),
    machine: {
      cpu: cpus()[0]?.model.trim(),
      threads: cpus().length,
      memoryGb: round(totalmem() / 1024 ** 3),
      os: `${type()} ${release()} ${arch()}`,
      node: process.version,
    },
    browser: { name: browserName, version: browser.version() },
    repetitions: REPETITIONS,
    cspViolationsOrExternalRequests: problems,
    results,
  };
  const folder = process.env.GLOSA_BENCH_OUT || path.join(tmpdir(), "glosa-bench-results");
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${browserName}.json`);
  writeFileSync(file, JSON.stringify(output, null, 2));

  console.log(`\n${browserName} ${browser.version()} · ${output.machine.cpu}`);
  console.table(
    results.map((result) => ({
      dataset: result.name,
      files: result.files,
      coldMs: result.cold.totalMs,
      warmMs: result.warm.totalMs,
      longTasks: result.cold.runs.map((run) => run.longTasksMs.join("+") || "0").join(" / "),
      memory: result.memory && `${result.memory.beforeMb} -> ${result.memory.peakMb} MB`,
      cancelMs: result.cancelsMs.join(" / "),
    })),
  );
  console.log(`CSP o peticiones externas: ${problems.length}. JSON en ${file}`);
  expect(problems).toEqual([]);
});
