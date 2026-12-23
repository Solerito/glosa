import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InputFile } from "../src/worker/files";
import type { Limits } from "../src/worker/limits";
import type { FileResult, WorkerEvent, WorkerRequest } from "../src/worker/protocol";
import { createSupervisor, type WorkerLike } from "../src/worker/supervisor";

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  onmessageerror: WorkerLike["onmessageerror"] = null;
  requests: WorkerRequest[] = [];
  terminated = false;

  postMessage(request: WorkerRequest) {
    this.requests.push(request);
  }
  terminate() {
    this.terminated = true;
  }

  get request(): WorkerRequest {
    const request = this.requests.at(-1);
    if (!request) throw new Error("sin petición");
    return request;
  }
  get queue() {
    return this.request.files.map((file) => file.index);
  }
  emit(event: WorkerEvent) {
    this.onmessage?.({ data: event });
  }
  ready() {
    this.emit({ type: "ready" });
  }
  load(index: number, grammar: "typescript" | "python" = "typescript") {
    const { jobId } = this.request;
    this.emit({ type: "loading", jobId, index, grammar });
    this.emit({ type: "loaded", jobId, grammar, ms: 5 });
  }
  start(index: number) {
    const { jobId } = this.request;
    this.emit({ type: "reading", jobId, index });
    this.emit({ type: "parsing", jobId, index });
  }
  finish(index: number, result: FileResult = parsed) {
    this.emit({ type: "file", jobId: this.request.jobId, index, result });
  }
  complete() {
    for (const index of this.queue) {
      this.start(index);
      this.finish(index);
    }
    this.emit({ type: "done", jobId: this.request.jobId });
  }
}

const parsed: FileResult = {
  status: "parsed",
  readMs: 1,
  parseMs: 2,
  walkMs: 3,
  nodes: 10,
  errorNodes: 0,
};

const file = (path: string, size = 10): InputFile => ({ path, size, file: new Blob(["x"]) });
const three = [file("a.ts"), file("b.ts"), file("c.ts")];

const limits: Partial<Limits> = {
  fileTimeMs: 100,
  watchdogMarginMs: 50,
  loadTimeMs: 1000,
  readTimeMs: 500,
  bootTimeMs: 2000,
  totalTimeMs: 60_000,
};

let workers: FakeWorker[];

function setup(overrides: Partial<Limits> = {}) {
  return createSupervisor({
    createWorker: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    clock: {
      now: () => Date.now(),
      setTimeout: (callback, ms) => setTimeout(callback, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout> | undefined),
    },
    limits: { ...limits, ...overrides },
  });
}

function worker(index: number): FakeWorker {
  const found = workers[index];
  if (!found) throw new Error(`no hay worker ${index}`);
  return found;
}

beforeEach(() => {
  workers = [];
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("planning", () => {
  it("records why each file is skipped and only queues the rest", async () => {
    const supervisor = setup({ maxFiles: 2, maxFileBytes: 100 });
    const report = supervisor.analyze([
      file("a.txt"),
      file("big.ts", 101),
      file("a.ts"),
      file("b.PY"),
      file("c.cs"),
    ]);
    worker(0).ready();

    expect(worker(0).queue).toEqual([2, 3]);
    worker(0).complete();

    await expect(report).resolves.toMatchObject({
      status: "done",
      analyzed: 2,
      skipped: { unsupported: 1, "too-large": 1, "too-many-files": 1 },
      restarts: 0,
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not create a worker when there is nothing to analyze", async () => {
    await expect(setup().analyze([file("a.txt")])).resolves.toMatchObject({ status: "done" });

    expect(workers).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("messages", () => {
  it("ignores messages from previous jobs", async () => {
    const supervisor = setup();
    const first = supervisor.analyze(three);
    worker(0).ready();
    const oldId = worker(0).request.jobId;
    worker(0).complete();
    await first;

    const second = supervisor.analyze(three);
    worker(0).emit({ type: "file", jobId: oldId, index: 0, result: parsed });
    worker(0).emit({ type: "done", jobId: oldId });
    worker(0).emit({ type: "crashed", jobId: oldId, index: 0 });

    expect(supervisor.progress().done).toBe(0);
    expect(workers).toHaveLength(1);
    worker(0).complete();
    await expect(second).resolves.toMatchObject({ analyzed: 3 });
  });
});

describe("failures", () => {
  it("skips the file that crashed the runtime and keeps what was done", async () => {
    const report = setup().analyze(three);
    worker(0).ready();
    worker(0).start(0);
    worker(0).finish(0);
    worker(0).start(1);
    worker(0).emit({ type: "crashed", jobId: worker(0).request.jobId, index: 1 });

    expect(worker(0).terminated).toBe(true);
    worker(1).ready();
    expect(worker(1).queue).toEqual([2]);
    worker(1).complete();

    await expect(report).resolves.toMatchObject({
      analyzed: 2,
      skipped: { crashed: 1 },
      restarts: 1,
    });
  });

  it("retries after a dead runtime, with a limit", async () => {
    const report = setup({ maxRetries: 2 }).analyze([file("a.ts"), file("b.ts")]);
    for (let i = 0; i < 3; i += 1) {
      worker(i).ready();
      expect(worker(i).queue).toEqual([0, 1]);
      worker(i).emit({ type: "runtime-crashed", jobId: worker(i).request.jobId, index: 0 });
    }
    worker(3).ready();
    expect(worker(3).queue).toEqual([1]);
    worker(3).complete();

    await expect(report).resolves.toMatchObject({
      analyzed: 1,
      skipped: { "runtime-crashed": 1 },
      restarts: 3,
    });
  });

  it("stops the whole job when the runtime cannot load", async () => {
    const report = setup().analyze(three);
    worker(0).ready();
    worker(0).emit({ type: "runtime-load-failed", jobId: worker(0).request.jobId });

    await expect(report).resolves.toMatchObject({ status: "failed", error: "runtime-load" });
    expect(workers).toHaveLength(1);
    expect(worker(0).terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("skips a language whose grammar fails and goes on with the rest", async () => {
    const report = setup().analyze([file("a.py"), file("b.ts"), file("c.py")]);
    worker(0).ready();
    const { jobId } = worker(0).request;
    worker(0).emit({ type: "grammar-failed", jobId, grammar: "python" });
    worker(0).start(1);
    worker(0).finish(1);
    worker(0).emit({ type: "done", jobId });

    await expect(report).resolves.toMatchObject({
      analyzed: 1,
      skipped: { "grammar-failed": 2 },
      restarts: 0,
    });
  });

  it("terminates the worker when a file runs past its time", async () => {
    const report = setup().analyze(three);
    worker(0).ready();
    worker(0).load(0);
    worker(0).start(0);

    vi.advanceTimersByTime(149);
    expect(worker(0).terminated).toBe(false);
    vi.advanceTimersByTime(1);

    expect(worker(0).terminated).toBe(true);
    worker(1).ready();
    expect(worker(1).queue).toEqual([1, 2]);
    worker(1).complete();
    await expect(report).resolves.toMatchObject({ analyzed: 2, skipped: { timeout: 1 } });
  });

  it("does not count loading as file time", () => {
    setup().analyze(three);
    worker(0).ready();
    worker(0).emit({
      type: "loading",
      jobId: worker(0).request.jobId,
      index: 0,
      grammar: "typescript",
    });

    vi.advanceTimersByTime(999);

    expect(worker(0).terminated).toBe(false);
  });

  it("fails when the first load never ends", async () => {
    const report = setup().analyze(three);
    worker(0).ready();
    vi.advanceTimersByTime(1000);

    await expect(report).resolves.toMatchObject({ status: "failed", error: "load-timeout" });
  });

  it("drops a language whose load never ends once another has loaded", async () => {
    const report = setup().analyze([file("a.ts"), file("b.py")]);
    worker(0).ready();
    worker(0).load(0);
    worker(0).start(0);
    worker(0).finish(0);
    worker(0).emit({
      type: "loading",
      jobId: worker(0).request.jobId,
      index: 1,
      grammar: "python",
    });
    vi.advanceTimersByTime(1000);

    await expect(report).resolves.toMatchObject({
      status: "done",
      analyzed: 1,
      skipped: { "grammar-failed": 1 },
    });
  });

  it("skips the file in progress when the worker errors", async () => {
    const report = setup().analyze(three);
    worker(0).ready();
    worker(0).start(0);
    const preventDefault = vi.fn();
    worker(0).onerror?.({ preventDefault });

    expect(preventDefault).toHaveBeenCalled();
    worker(1).ready();
    worker(1).complete();
    await expect(report).resolves.toMatchObject({ analyzed: 2, skipped: { "worker-error": 1 } });
  });

  it("retries after messageerror outside a parse, with a limit", async () => {
    const report = setup({ maxRetries: 1 }).analyze([file("a.ts")]);
    worker(0).ready();
    worker(0).onmessageerror?.();
    worker(1).ready();
    worker(1).onmessageerror?.();

    await expect(report).resolves.toMatchObject({ skipped: { "worker-error": 1 }, restarts: 2 });
    expect(workers).toHaveLength(2);
  });

  it("fails when the worker never gets ready", async () => {
    const report = setup().analyze(three);
    vi.advanceTimersByTime(2000);

    await expect(report).resolves.toMatchObject({ status: "failed", error: "worker-start" });
    expect(worker(0).terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fails when the worker errors before being ready", async () => {
    const report = setup().analyze(three);
    worker(0).onerror?.({});

    await expect(report).resolves.toMatchObject({ error: "worker-start" });
  });

  it("fails when the worker cannot be created", async () => {
    const supervisor = createSupervisor({
      createWorker: () => {
        throw new Error("CSP");
      },
      clock: { now: () => 0, setTimeout: () => 1, clearTimeout: () => {} },
    });

    await expect(supervisor.analyze(three)).resolves.toMatchObject({ error: "worker-start" });
  });

  it("cuts at the total time and marks what is left", async () => {
    const report = setup({ totalTimeMs: 500 }).analyze(three);
    worker(0).ready();
    worker(0).start(0);
    worker(0).finish(0);
    vi.advanceTimersByTime(500);

    await expect(report).resolves.toMatchObject({
      status: "done",
      truncated: true,
      analyzed: 1,
      skipped: { "total-time": 2 },
    });
    expect(worker(0).terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("cancel", () => {
  it("terminates, starts another worker and leaves nothing behind", async () => {
    const supervisor = setup();
    const report = supervisor.analyze(three);
    worker(0).ready();
    worker(0).start(0);
    const { jobId } = worker(0).request;
    const stale = worker(0).onmessage;

    supervisor.cancel();

    await expect(report).resolves.toMatchObject({ status: "cancelled", analyzed: 0 });
    expect(worker(0).terminated).toBe(true);
    expect(worker(0).onmessage).toBeNull();
    expect(workers).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
    // Un mensaje que ya estaba en cola no hace nada.
    stale?.({ data: { type: "crashed", jobId, index: 0 } });
    expect(workers).toHaveLength(2);

    const ready = supervisor.whenReady();
    worker(1).ready();
    await expect(ready).resolves.toBe(true);
    const next = supervisor.analyze(three);
    worker(1).complete();
    await expect(next).resolves.toMatchObject({ analyzed: 3, workerStartMs: null });
    expect(workers).toHaveLength(2);
  });
});

/** Los números son los de PLAN.md 4.5, escritos a mano: no se leen de `DEFAULT_LIMITS`. */
describe("limits of section 4.5, with the defaults", () => {
  const withDefaults = () =>
    createSupervisor({
      createWorker: () => {
        const created = new FakeWorker();
        workers.push(created);
        return created;
      },
      clock: {
        now: () => Date.now(),
        setTimeout: (callback, ms) => setTimeout(callback, ms),
        clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout> | undefined),
      },
    });

  it("queues 5000 files and records the 5001st", async () => {
    const report = withDefaults().analyze(Array.from({ length: 5001 }, (_, i) => file(`${i}.ts`)));
    worker(0).ready();

    expect(worker(0).queue).toHaveLength(5000);
    worker(0).complete();
    await expect(report).resolves.toMatchObject({
      analyzed: 5000,
      diagnostics: [{ path: "5000.ts", reason: "too-many-files" }],
    });
  });

  it("accepts exactly 1 MB and empty files, and records one byte more", async () => {
    const report = withDefaults().analyze([
      file("empty.ts", 0),
      file("max.ts", 1_048_576),
      file("over.ts", 1_048_577),
    ]);
    worker(0).ready();

    expect(worker(0).queue).toEqual([0, 1]);
    expect(worker(0).request.fileTimeMs).toBe(2000);
    worker(0).complete();
    await expect(report).resolves.toMatchObject({
      diagnostics: [{ path: "over.ts", reason: "too-large" }],
    });
  });

  it("cuts at 120 s even if every file stays under its own time", async () => {
    const report = withDefaults().analyze(Array.from({ length: 100 }, (_, i) => file(`${i}.ts`)));
    worker(0).ready();
    // 59 archivos de 2 s son 118 s; el 60.º está en curso cuando llegan los 120 s.
    for (let i = 0; i < 59; i += 1) {
      worker(0).start(i);
      vi.advanceTimersByTime(2000);
      worker(0).finish(i);
    }
    worker(0).start(59);
    vi.advanceTimersByTime(1999);
    expect(worker(0).terminated).toBe(false);
    vi.advanceTimersByTime(1);

    await expect(report).resolves.toMatchObject({
      status: "done",
      truncated: true,
      totalMs: 120_000,
      analyzed: 59,
      skipped: { "total-time": 41 },
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("actions at once", () => {
  it("analyzing again cancels the previous job and runs the new one", async () => {
    const supervisor = setup();
    const first = supervisor.analyze(three);
    const second = supervisor.analyze([file("z.ts")]);

    await expect(first).resolves.toMatchObject({ status: "cancelled", analyzed: 0 });
    expect(worker(0).terminated).toBe(true);
    worker(1).ready();
    expect(worker(1).queue).toEqual([0]);
    worker(1).complete();
    await expect(second).resolves.toMatchObject({ status: "done", analyzed: 1 });
  });

  it("cancelling twice during boot creates only one spare worker", async () => {
    const supervisor = setup();
    const report = supervisor.analyze(three);
    supervisor.cancel();
    supervisor.cancel();

    await expect(report).resolves.toMatchObject({ status: "cancelled" });
    expect(workers).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("disposing halfway leaves no worker or timer behind", async () => {
    const supervisor = setup();
    const report = supervisor.analyze(three);
    worker(0).ready();
    worker(0).start(0);
    supervisor.dispose();

    await expect(report).resolves.toMatchObject({ status: "cancelled" });
    expect(workers.map((created) => created.terminated)).toEqual([true]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

/**
 * fast-check no está instalado: secuencias de sucesos generadas con semillas fijas. Incluyen
 * mensajes repetidos, fuera de orden y de trabajos viejos, errores, silencios y cancelaciones.
 */
describe("any order of events", () => {
  function random(seed: number) {
    let state = seed;
    return (below: number) => {
      state = (state * 48_271) % 2_147_483_647;
      return state % below;
    };
  }

  async function play(seed: number) {
    workers = [];
    const next = random(seed * 7919);
    const supervisor = setup({ totalTimeMs: 8000, maxFileBytes: 100 });
    const names = ["a.ts", "b.py", "c.ts", "d.txt"];
    const files = Array.from({ length: next(6) }, (_, i) =>
      file(`${i}-${names[next(4)]}`, next(5) === 0 ? 101 : 10),
    );
    const report = supervisor.analyze(files);
    let settled = false;
    report.then(() => {
      settled = true;
    });
    let previous = 0;
    const stale: string[] = ["job-0"];

    for (let step = 0; step < 60; step += 1) {
      const current = workers.at(-1);
      if (!current) break;
      const request = current.requests.at(-1);
      const jobId = next(8) === 0 ? "job-0" : (request?.jobId ?? (stale[0] as string));
      const index = request?.files[next(request.files.length)]?.index ?? 0;
      const actions = [
        () => current.ready(),
        () => current.emit({ type: "loading", jobId, index, grammar: "typescript" }),
        () => current.emit({ type: "loaded", jobId, grammar: "typescript", ms: 1 }),
        () => current.emit({ type: "grammar-failed", jobId, grammar: "python" }),
        () => current.emit({ type: "reading", jobId, index }),
        () => current.emit({ type: "parsing", jobId, index }),
        () => current.emit({ type: "file", jobId, index, result: parsed }),
        () => current.emit({ type: "file", jobId, index: 99, result: parsed }),
        () => current.emit({ type: "crashed", jobId, index }),
        () => current.emit({ type: "runtime-crashed", jobId, index }),
        () => current.emit({ type: "done", jobId }),
        () => current.onerror?.({}),
        () => current.onmessageerror?.(),
        () => vi.advanceTimersByTime([1, 150, 500, 1000, 2000][next(5)] as number),
      ];
      // La cancelación, rara, para que casi todos los trabajos lleguen lejos.
      const usual = [0, 4, 5, 6];
      if (next(150) === 0) supervisor.cancel();
      else if (!current.requests.length && next(10) < 8) current.ready();
      // Tres de cada cuatro pasos son del camino normal; el resto, cualquier cosa.
      else if (next(4) > 0) actions[usual[next(usual.length)] as number]?.();
      else actions[next(actions.length)]?.();

      const { done, total } = supervisor.progress();
      expect(done).toBeGreaterThanOrEqual(previous);
      expect(done).toBeLessThanOrEqual(total);
      previous = done;
      expect(workers.filter((created) => !created.terminated).length).toBeLessThanOrEqual(1);
    }

    // Aunque el worker calle para siempre, el tiempo total cierra el trabajo.
    await vi.advanceTimersByTimeAsync(8000);
    expect(settled).toBe(true);
    const result = await report;
    expect(vi.getTimerCount()).toBe(0);
    expect(result.analyzed + result.diagnostics.length).toBeLessThanOrEqual(result.files);
    if (result.status === "done") {
      expect(result.analyzed + result.diagnostics.length).toBe(files.length);
    }
  }

  it("ends and keeps the counts right with 300 generated sequences", async () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      try {
        await play(seed);
      } catch (cause) {
        throw new Error(`falla la secuencia con semilla ${seed}`, { cause });
      }
    }
  });
});

describe("criterion 5: one hung grammar must not lose the other files", () => {
  it("goes on with TypeScript when the first grammar asked for never loads", async () => {
    const report = setup().analyze([file("a.py"), file("b.ts")]);
    worker(0).ready();
    worker(0).emit({
      type: "loading",
      jobId: worker(0).request.jobId,
      index: 0,
      grammar: "python",
    });
    vi.advanceTimersByTime(1000);
    // Si el trabajo sigue, habrá otro worker con lo que queda.
    workers[1]?.ready();
    workers[1]?.complete();

    await expect(report).resolves.toMatchObject({ status: "done", analyzed: 1 });
  });
});

describe("a hung grammar once the runtime has worked in this supervisor", () => {
  const hang = (target: FakeWorker, index: number, grammar: "python" | "csharp") =>
    target.emit({ type: "loading", jobId: target.request.jobId, index, grammar });

  async function analyzeTypeScriptOnly() {
    const supervisor = setup();
    const first = supervisor.analyze([file("a.ts")]);
    worker(0).ready();
    worker(0).load(0);
    worker(0).complete();
    await first;
    return supervisor;
  }

  it.each([
    ["first in the queue", ["b.py", "a.ts"]],
    ["after a TypeScript file", ["a.ts", "b.py"]],
  ])("is skipped when it comes %s", async (_, paths) => {
    const supervisor = await analyzeTypeScriptOnly();
    const report = supervisor.analyze(paths.map((path) => file(path)));
    // TypeScript ya está cargado en este worker: solo Python anuncia carga.
    for (const [index, path] of paths.entries()) {
      if (path.endsWith(".py")) {
        hang(worker(0), index, "python");
        break;
      }
      worker(0).start(index);
      worker(0).finish(index);
    }
    vi.advanceTimersByTime(1000);
    workers[1]?.ready();
    workers[1]?.complete();

    await expect(report).resolves.toMatchObject({
      status: "done",
      analyzed: 1,
      skipped: { "grammar-failed": 1 },
    });
  });

  it("keeps the proof in the next worker and skips a second hung grammar", async () => {
    const supervisor = await analyzeTypeScriptOnly();
    const report = supervisor.analyze([file("a.py"), file("b.cs")]);
    hang(worker(0), 0, "python");
    vi.advanceTimersByTime(1000);
    worker(1).ready();
    hang(worker(1), 1, "csharp");
    vi.advanceTimersByTime(1000);

    await expect(report).resolves.toMatchObject({
      status: "done",
      skipped: { "grammar-failed": 2 },
    });
  });

  it("gives up at the second hung grammar when nothing has ever worked", async () => {
    const report = setup().analyze([file("a.py"), file("b.cs"), file("c.ts")]);
    worker(0).ready();
    hang(worker(0), 0, "python");
    vi.advanceTimersByTime(1000);
    workers[1]?.ready();
    if (workers[1]) hang(workers[1], 1, "csharp");
    vi.advanceTimersByTime(1000);

    await expect(report).resolves.toMatchObject({ status: "failed", error: "load-timeout" });
    expect(workers).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a grammar whose load kills the worker", () => {
  it.each([
    [
      "the runtime dies",
      (target: FakeWorker, index: number) =>
        target.emit({ type: "runtime-crashed", jobId: target.request.jobId, index }),
    ],
    ["the worker errors", (target: FakeWorker) => target.onerror?.({})],
  ])("is dropped after a few workers when %s", async (_, kill) => {
    const python = Array.from({ length: 50 }, (_, i) => file(`${i}.py`));
    const report = setup({ maxRetries: 2 }).analyze([...python, file("z.ts")]);
    // Cada worker nuevo muere al cargar Python, mientras quede algún `.py` en la cola.
    let spawned = 0;
    for (; spawned < 200; spawned += 1) {
      const current = worker(spawned);
      current.ready();
      const index = current.queue[0] as number;
      if (index === python.length) break;
      current.emit({
        type: "loading",
        jobId: current.request.jobId,
        index,
        grammar: "python",
      });
      kill(current, index);
    }
    worker(spawned).complete();

    await expect(report).resolves.toMatchObject({
      status: "done",
      analyzed: 1,
      skipped: { "grammar-failed": 50 },
      restarts: 3,
    });
  });
});
