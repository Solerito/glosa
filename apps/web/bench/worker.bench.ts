/**
 * Banco de la tarea 0.5. Recibe las carpetas en `GLOSA_BENCH_PROJECTS`, separadas como en `PATH`.
 * No escribe nombres de archivo de los proyectos ni en la consola ni en el JSON.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { arch, cpus, release, tmpdir, totalmem, type } from "node:os";
import path from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import type { JobReport } from "../src/worker/report";
import { createDatasets, type Dataset } from "./datasets.ts";
import { type MemoryResult, measureMemory } from "./memory.ts";

const REPETITIONS = 3;

interface Run {
  report: JobReport;
  responsiveness:
    | { kind: "longtask"; count: number; maxMs: number; totalMs: number }
    | { kind: "gap"; maxGapMs: number };
}

interface Cancel {
  delayMs: number;
  doneAtCancel: number | null;
  uiMs: number | null;
  workerReadyMs: number | null;
}

const sources = (process.env.GLOSA_BENCH_PROJECTS ?? "").split(path.delimiter).filter(Boolean);
let datasets: Dataset[] = [];
let remove = () => {};

test.beforeAll(() => {
  if (sources.length === 0) return;
  ({ datasets, remove } = createDatasets(sources));
});
test.afterAll(() => remove());

async function withPage<T>(
  browser: Browser,
  baseURL: string,
  dataset: Dataset,
  problems: string[],
  use: (page: Page) => Promise<T>,
): Promise<T> {
  // Un contexto nuevo: sin caché HTTP y con otro renderer.
  const context = await browser.newContext({ baseURL });
  try {
    const page = await context.newPage();
    page.on("console", (message) => {
      if (/content.security.policy|refused to/i.test(message.text())) problems.push("csp");
    });
    page.on("request", (request) => {
      if (new URL(request.url()).origin !== baseURL) problems.push("external request");
    });
    await page.goto("/laboratorio");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("folder").setInputFiles(dataset.folder);
    await expect(page.getByRole("button", { name: "Analizar" })).toBeEnabled({ timeout: 60_000 });
    return await use(page);
  } finally {
    await context.close();
  }
}

async function analyze(page: Page, run: number): Promise<Run> {
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")];
    buttons.find((button) => button.textContent === "Analizar")?.click();
  });
  const result = page.locator(`[data-testid="lab-report"][data-run="${run}"]`);
  await expect(result).toBeAttached({ timeout: 180_000 });
  const data = JSON.parse((await result.textContent()) ?? "") as Run;
  expect(data.report.status).toBe("done");
  return data;
}

async function cancelAfter(page: Page, delayMs: number): Promise<Cancel> {
  await page.evaluate((delay) => {
    const button = (name: string) =>
      [...document.querySelectorAll("button")].find((item) => item.textContent === name);
    button("Analizar")?.click();
    setTimeout(() => button("Cancelar")?.click(), delay);
  }, delayMs);
  const line = page.getByTestId("lab-cancel");
  const report = page.locator('[data-testid="lab-report"][data-run="1"]');
  await expect(report).toBeAttached({ timeout: 180_000 });
  if ((await line.count()) === 0) {
    return { delayMs, doneAtCancel: null, uiMs: null, workerReadyMs: null };
  }
  const read = async () => JSON.parse((await line.getAttribute("data-json")) ?? "{}");
  await expect.poll(async () => (await read()).workerReadyMs).not.toBeNull();
  await expect.poll(async () => (await read()).uiMs).not.toBeNull();
  return { delayMs, ...(await read()) };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? Number.NaN;
  return ((sorted[middle - 1] ?? Number.NaN) + (sorted[middle] ?? Number.NaN)) / 2;
}

const round = (value: number) => Math.round(value * 10) / 10;

function summarize(runs: Run[]) {
  const of = (read: (run: Run) => number) => round(median(runs.map(read)));
  const grammars = Object.keys(runs[0]?.report.grammars ?? {}) as (keyof JobReport["grammars"])[];
  return {
    totalMs: of((run) => run.report.totalMs),
    // Cada repetición por separado: la mediana escondería una primera lectura lenta.
    runs: runs.map(({ report }) => ({
      totalMs: round(report.totalMs),
      workerStartMs: round(report.workerStartMs ?? 0),
      loadMs: round(Object.values(report.loadMs).reduce((sum, ms) => sum + ms, 0)),
      readMs: round(report.readMs),
      parseMs: round(report.parseMs),
      walkMs: round(report.walkMs),
    })),
    workerStartMs: of((run) => run.report.workerStartMs ?? 0),
    loadMs: of((run) => Object.values(run.report.loadMs).reduce((sum, ms) => sum + ms, 0)),
    loadByGrammarMs: Object.fromEntries(
      grammars.map((grammar) => [grammar, of((run) => run.report.loadMs[grammar] ?? 0)]),
    ),
    readMs: of((run) => run.report.readMs),
    parseMs: of((run) => run.report.parseMs),
    walkMs: of((run) => run.report.walkMs),
    filesPerSecond: of((run) => run.report.filesPerSecond),
    megabytesPerSecond: of((run) => run.report.megabytesPerSecond),
    analyzed: of((run) => run.report.analyzed),
    bytes: of((run) => run.report.bytes),
    nodes: of((run) => run.report.nodes),
    filesWithErrors: of((run) => run.report.filesWithErrors),
    errorNodes: of((run) => run.report.errorNodes),
    restarts: Math.max(...runs.map((run) => run.report.restarts)),
    skipped: runs[0]?.report.skipped ?? {},
    // Del más lento, solo el tiempo y el tamaño: la ruta no sale de aquí.
    slowest: Object.fromEntries(
      grammars.map((grammar) => [
        grammar,
        {
          ms: of((run) => run.report.grammars[grammar]?.slowest.ms ?? 0),
          bytes: of((run) => run.report.grammars[grammar]?.slowest.bytes ?? 0),
        },
      ]),
    ),
    perGrammar: Object.fromEntries(
      grammars.map((grammar) => [
        grammar,
        {
          files: of((run) => run.report.grammars[grammar]?.files ?? 0),
          bytes: of((run) => run.report.grammars[grammar]?.bytes ?? 0),
          workMs: of((run) => {
            const stats = run.report.grammars[grammar];
            return stats ? stats.readMs + stats.parseMs + stats.walkMs : 0;
          }),
        },
      ]),
    ),
    mainThread:
      runs[0]?.responsiveness.kind === "longtask"
        ? {
            longTasks: runs.map((run) =>
              run.responsiveness.kind === "longtask" ? run.responsiveness.count : 0,
            ),
            longestMs: runs.map((run) =>
              run.responsiveness.kind === "longtask" ? round(run.responsiveness.maxMs) : 0,
            ),
          }
        : {
            maxGapMs: runs.map((run) =>
              run.responsiveness.kind === "gap" ? round(run.responsiveness.maxGapMs) : 0,
            ),
          },
  };
}

/**
 * Control de la medida del hilo principal: se le mete una tarea de 120 ms a mitad de un análisis
 * y el monitor tiene que verla. Si no, un «cero tareas largas» no diría nada.
 */
async function controlMonitor(page: Page): Promise<number> {
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")];
    buttons.find((button) => button.textContent === "Analizar")?.click();
    setTimeout(() => {
      const end = performance.now() + 120;
      while (performance.now() < end);
    }, 20);
  });
  const result = page.locator('[data-testid="lab-report"][data-run="1"]');
  await expect(result).toBeAttached({ timeout: 180_000 });
  const { responsiveness } = JSON.parse((await result.textContent()) ?? "") as Run;
  return responsiveness.kind === "longtask" ? responsiveness.maxMs : responsiveness.maxGapMs;
}

/** A 1.000 archivos y a 8 MB desde la parte TypeScript de un proyecto, en primera carga. */
function extrapolate(cold: ReturnType<typeof summarize>) {
  const parts = ["typescript", "tsx"].flatMap((grammar) => cold.perGrammar[grammar] ?? []);
  const files = parts.reduce((sum, part) => sum + part.files, 0);
  if (files === 0) return null;
  const bytes = parts.reduce((sum, part) => sum + part.bytes, 0);
  const workMs = parts.reduce((sum, part) => sum + part.workMs, 0);
  // Lo que no crece con el proyecto: arranque, carga y el resto del tiempo total.
  const fixedMs = Math.max(0, cold.totalMs - cold.readMs - cold.parseMs - cold.walkMs);
  return {
    fromFiles: files,
    fromBytes: bytes,
    by1000FilesMs: round(fixedMs + (workMs / files) * 1000),
    by8MbMs: round(fixedMs + (workMs / bytes) * 8_000_000),
  };
}

test("measures tree-sitter in a worker on real projects", async ({ browser, baseURL }, info) => {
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
        cold.push(await analyze(page, 1));
        warm.push(await analyze(page, 2));
      });
    }

    // Aparte, para que muestrear no cambie los tiempos.
    const memory: MemoryResult[] = [];
    if (browserName === "chromium") {
      for (let i = 0; i < REPETITIONS; i += 1) {
        await withPage(browser, origin, dataset, problems, async (page) => {
          const result = await measureMemory(browser, async () => {
            await analyze(page, 1);
          });
          if (result) memory.push(result);
        });
      }
    }

    const summary = { cold: summarize(cold), warm: summarize(warm) };
    const cancels: Cancel[] = [];
    for (let i = 0; i < REPETITIONS; i += 1) {
      // Si el análisis acaba antes del clic, se reintenta a la mitad de tiempo.
      let delay = Math.round(summary.cold.totalMs / 2);
      let cancel: Cancel;
      do {
        cancel = await withPage(browser, origin, dataset, problems, (page) =>
          cancelAfter(page, delay),
        );
        delay = Math.round(delay / 2);
      } while (cancel.doneAtCancel === null && delay >= 20);
      cancels.push(cancel);
    }

    const { name, files, bytes, extensions } = dataset;
    results.push({
      name,
      files,
      bytes,
      extensions,
      ...summary,
      extrapolation: name === "1000-ts" ? null : extrapolate(summary.cold),
      memory:
        memory.length === 0
          ? null
          : {
              beforeMb: round(median(memory.map((item) => item.beforeMb))),
              peakMb: round(median(memory.map((item) => item.peakMb))),
              worstPeakMb: round(Math.max(...memory.map((item) => item.peakMb))),
              samples: memory.map((item) => item.samples),
            },
      cancels,
    });
  }

  // Al final: antes leería los archivos y escondería el coste de la primera lectura.
  let monitorControlMs = 0;
  const largest = datasets.at(-1);
  if (largest) {
    await withPage(browser, origin, largest, problems, async (page) => {
      monitorControlMs = await controlMonitor(page);
    });
  }
  expect(monitorControlMs).toBeGreaterThanOrEqual(100);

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
    monitorControlMs: round(monitorControlMs),
    results,
  };
  const folder = process.env.GLOSA_BENCH_OUT || path.join(tmpdir(), "glosa-bench-results");
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${browserName}.json`);
  writeFileSync(file, JSON.stringify(output, null, 2));

  console.log(`\n${browserName} ${browser.version()} · ${output.machine.cpu}`);
  console.table(
    results.flatMap((result) =>
      (["cold", "warm"] as const).map((load) => {
        const data = result[load];
        return {
          dataset: result.name,
          load,
          files: data.analyzed,
          MB: round(data.bytes / 1_000_000),
          totalMs: data.totalMs,
          startMs: data.workerStartMs,
          loadMs: data.loadMs,
          readMs: data.readMs,
          parseMs: data.parseMs,
          walkMs: data.walkMs,
          "files/s": data.filesPerSecond,
          "MB/s": data.megabytesPerSecond,
          errors: data.filesWithErrors,
          restarts: data.restarts,
          mainThread: JSON.stringify(data.mainThread),
        };
      }),
    ),
  );
  console.table(
    results.map((result) => ({
      dataset: result.name,
      extensions: JSON.stringify(result.extensions),
      memory: result.memory && `${result.memory.beforeMb} -> ${result.memory.peakMb} MB`,
      cancelDone: result.cancels.map((item) => item.doneAtCancel).join(" / "),
      cancelUiMs: result.cancels.map((item) => item.uiMs && round(item.uiMs)).join(" / "),
      cancelReadyMs: result.cancels
        .map((item) => item.workerReadyMs && round(item.workerReadyMs))
        .join(" / "),
      to1000Ms: result.extrapolation?.by1000FilesMs ?? "",
      to8MbMs: result.extrapolation?.by8MbMs ?? "",
    })),
  );
  console.table(
    results.flatMap((result) =>
      result.cold.runs.map((run, index) => ({ dataset: result.name, rep: index + 1, ...run })),
    ),
  );
  console.log(
    `Control del monitor (tarea de 120 ms metida a propósito): ${round(monitorControlMs)} ms`,
  );
  console.log(`CSP o peticiones externas: ${problems.length}. JSON en ${file}`);
  expect(problems).toEqual([]);
});
