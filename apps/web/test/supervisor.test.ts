import type { EngineEvent, EngineRequest, ProjectInput } from "@glosa/engine";
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSupervisor, type Limits, type WorkerLike } from "../src/worker/supervisor";

type Phase = "read" | "load" | "parse" | "link" | "generate";

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  onmessageerror: WorkerLike["onmessageerror"] = null;
  requests: EngineRequest[] = [];
  terminated = false;

  postMessage(request: EngineRequest) {
    this.requests.push(request);
  }
  terminate() {
    this.terminated = true;
  }
  get request() {
    const request = this.requests.at(-1);
    if (request?.type !== "analyze") throw new Error("sin análisis");
    return request;
  }
  get jobId() {
    return this.requests.at(-1)?.jobId ?? "";
  }
  emit(event: EngineEvent) {
    this.onmessage?.({ data: event });
  }
  ready() {
    this.emit({ type: "ready" });
  }
  progress(phase: Phase, path: string | null = null, done = 0, total = 3) {
    const grammar = phase === "load" ? "typescript" : null;
    this.emit({ type: "progress", jobId: this.jobId, phase, done, total, path, grammar });
  }
  finish() {
    this.emit({
      type: "result",
      jobId: this.jobId,
      payload: { kind: "project", project: {} as never },
    });
  }
  die() {
    this.onerror?.({});
  }
}

const input: ProjectInput = {
  kind: "zip",
  origin: { kind: "zip", fileName: "a.zip" },
  data: new Blob([]),
};

let workers: FakeWorker[] = [];
const worker = (at: number) => {
  const found = workers[at];
  if (!found) throw new Error(`no hay worker ${at}`);
  return found;
};

function setup(limits?: Partial<Limits>) {
  return createSupervisor({
    createWorker: () => {
      const created = new FakeWorker();
      workers.push(created);
      return created;
    },
    clock: {
      setTimeout: (callback, ms) => setTimeout(callback, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
    limits,
  });
}

beforeEach(() => {
  workers = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("open", () => {
  it("sends the inventory once the worker is ready and returns it", async () => {
    const supervisor = setup();
    const opened = supervisor.open(input);
    expect(worker(0).requests).toEqual([]);
    worker(0).ready();
    expect(worker(0).requests[0]).toMatchObject({ type: "inventory", input });
    worker(0).emit({
      type: "result",
      jobId: worker(0).jobId,
      payload: { kind: "inventory", inventory: { name: "a" } as never },
    });

    await expect(opened).resolves.toEqual({ status: "done", inventory: { name: "a" } });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the same input prefix in the job id so the worker does not open it again", async () => {
    const supervisor = setup();
    void supervisor.open(input);
    worker(0).ready();
    const [first] = worker(0).jobId.split(":");
    void supervisor.analyze(input, []);
    worker(1).ready();
    expect(worker(1).jobId.split(":")[0]).toBe(first);
    void supervisor.analyze({ ...input }, []);
    worker(2).ready();
    expect(worker(2).jobId.split(":")[0]).not.toBe(first);
  });

  it("fails when the worker dies or never starts", async () => {
    const supervisor = setup();
    const dead = supervisor.open(input);
    worker(0).ready();
    worker(0).die();
    await expect(dead).resolves.toMatchObject({ error: { code: "internal" } });

    const silent = supervisor.open(input);
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(silent).resolves.toMatchObject({ error: { code: "worker-start" } });
  });
});

describe("analyze", () => {
  it("returns the project and ignores messages from older attempts", async () => {
    const supervisor = setup();
    void supervisor.analyze(input, []);
    worker(0).ready();
    const old = worker(0).jobId;
    const second = supervisor.analyze(input, [{ path: "a.ts", include: false }]);
    worker(1).ready();
    worker(1).emit({ type: "failure", jobId: old, code: "internal", params: {} });
    expect(worker(1).request.overrides).toEqual([{ path: "a.ts", include: false }]);
    worker(1).finish();

    await expect(second).resolves.toMatchObject({ status: "done", restarts: 0 });
  });

  it.each([
    ["read", 10_000, "read-error"],
    ["parse", 3000, "timeout"],
  ] as const)("skips the file that hangs while in %s", async (phase, ms, reason) => {
    const supervisor = setup();
    void supervisor.analyze(input, []);
    worker(0).ready();
    worker(0).progress(phase, "a.ts");
    await vi.advanceTimersByTimeAsync(ms);

    expect(worker(0).terminated).toBe(true);
    worker(1).ready();
    expect(worker(1).request.avoid.files).toEqual([{ path: "a.ts", reason }]);
    expect(supervisor.progress()).toMatchObject({ restarts: 1, done: 0 });
  });

  it("skips the file reported as crashed or that killed the worker", () => {
    const supervisor = setup();
    void supervisor.analyze(input, []);
    worker(0).ready();
    worker(0).emit({ type: "crashed", jobId: worker(0).jobId, path: "a.ts" });
    worker(1).ready();
    worker(1).progress("parse", "b.ts");
    worker(1).die();
    worker(2).ready();

    expect(worker(2).request.avoid.files).toEqual([
      { path: "a.ts", reason: "crashed" },
      { path: "b.ts", reason: "crashed" },
    ]);
  });

  it("retries a death that is not the file's fault and only then skips it", () => {
    const supervisor = setup();
    void supervisor.analyze(input, []);
    for (let i = 0; i < 3; i += 1) {
      worker(i).ready();
      expect(worker(i).request.avoid.files).toEqual([]);
      worker(i).progress("read", "a.ts");
      worker(i).emit({ type: "crashed", jobId: worker(i).jobId, path: null });
    }
    worker(3).ready();
    expect(worker(3).request.avoid.files).toEqual([{ path: "a.ts", reason: "crashed" }]);
  });

  it("gives up after five restarts", async () => {
    const supervisor = setup();
    const done = supervisor.analyze(input, []);
    for (let i = 0; i < 6; i += 1) {
      worker(i).ready();
      worker(i).emit({ type: "crashed", jobId: worker(i).jobId, path: `${i}.ts` });
    }

    await expect(done).resolves.toMatchObject({ error: { code: "too-many-restarts" } });
    expect(workers).toHaveLength(6);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("avoids a hung grammar once the runtime is known to work", async () => {
    const supervisor = setup();
    void supervisor.analyze(input, []);
    worker(0).ready();
    worker(0).progress("parse", "a.ts");
    worker(0).progress("load", null, 1, 2);
    await vi.advanceTimersByTimeAsync(30_000);
    worker(1).ready();

    expect(worker(1).request.avoid.grammars).toEqual(["typescript"]);
  });

  it("fails when the only grammar never loads and nothing has worked", async () => {
    const supervisor = setup();
    const done = supervisor.analyze(input, []);
    worker(0).ready();
    worker(0).progress("load", null, 0, 1);
    await vi.advanceTimersByTimeAsync(30_000);

    await expect(done).resolves.toMatchObject({ error: { code: "load-timeout" } });
  });

  it("passes on the engine failure and drops that worker", async () => {
    const supervisor = setup();
    const done = supervisor.analyze(input, []);
    worker(0).ready();
    worker(0).emit({
      type: "failure",
      jobId: worker(0).jobId,
      code: "runtime-unavailable",
      params: {},
    });

    await expect(done).resolves.toMatchObject({ error: { code: "runtime-unavailable" } });
    expect(worker(0).terminated).toBe(true);
  });

  it("cancels at once and has another worker starting", async () => {
    const supervisor = setup();
    const done = supervisor.analyze(input, []);
    worker(0).ready();
    supervisor.cancel();

    await expect(done).resolves.toEqual({ status: "cancelled" });
    expect(worker(0).terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("races and accumulation", () => {
  it("R12: accumulates what is avoided over the restarts and lists each file once", () => {
    const supervisor = setup();
    void supervisor.analyze(input, []);
    worker(0).ready();
    worker(0).progress("parse", "a.ts");
    worker(0).die();
    worker(1).ready();
    worker(1).progress("parse", "b.ts");
    vi.advanceTimersByTime(3000);
    worker(2).ready();

    expect(worker(2).request).toMatchObject({
      avoid: {
        files: [
          { path: "a.ts", reason: "crashed" },
          { path: "b.ts", reason: "timeout" },
        ],
      },
    });
    expect(supervisor.progress().restarts).toBe(2);
  });

  it("R19: a late result of a cancelled inventory does not reach the next one", async () => {
    const supervisor = setup();
    const first = supervisor.open(input);
    worker(0).ready();
    const late = worker(0).onmessage;
    const staleId = worker(0).jobId;
    const second = supervisor.open({ ...input });
    worker(1).ready();
    const inventory = (name: string) => ({ name }) as never;
    late?.({
      data: {
        type: "result",
        jobId: staleId,
        payload: { kind: "inventory", inventory: inventory("A") },
      },
    });
    worker(1).emit({
      type: "result",
      jobId: worker(1).jobId,
      payload: { kind: "inventory", inventory: inventory("B") },
    });

    expect(await first).toEqual({ status: "cancelled" });
    expect(await second).toEqual({ status: "done", inventory: { name: "B" } });
    expect(worker(0).terminated).toBe(true);
  });
});

describe("failures of the worker itself", () => {
  it("skips a hung grammar blindly only once while nothing has worked", async () => {
    const done = setup().analyze(input, []);
    worker(0).ready();
    worker(0).progress("load", null, 0, 2);
    await vi.advanceTimersByTimeAsync(30_000);
    worker(1).ready();
    expect(worker(1).request.avoid.grammars).toEqual(["typescript"]);
    worker(1).progress("load", null, 0, 2);
    await vi.advanceTimersByTimeAsync(30_000);

    await expect(done).resolves.toMatchObject({ error: { code: "load-timeout" } });
    expect(workers).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("avoids a grammar whose load keeps killing the worker", () => {
    const supervisor = setup();
    void supervisor.analyze(input, []);
    for (let i = 0; i < 3; i += 1) {
      worker(i).ready();
      expect(worker(i).request.avoid.grammars).toEqual([]);
      worker(i).progress("load", null, 0, 2);
      worker(i).die();
    }
    worker(3).ready();

    expect(worker(3).request.avoid).toEqual({ files: [], grammars: ["typescript"] });
  });

  it.each(["link", "generate"] as const)(
    "fails when %s hangs and can analyze again",
    async (phase) => {
      const supervisor = setup();
      const hung = supervisor.analyze(input, []);
      worker(0).ready();
      worker(0).progress(phase);
      await vi.advanceTimersByTimeAsync(60_000);
      await expect(hung).resolves.toMatchObject({ error: { code: "internal" } });
      expect(worker(0).terminated).toBe(true);

      const again = supervisor.analyze(input, []);
      worker(1).ready();
      worker(1).finish();
      await expect(again).resolves.toMatchObject({ status: "done", restarts: 0 });
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("treats a message that cannot be read as the death of the worker", () => {
    const supervisor = setup();
    void supervisor.analyze(input, []);
    worker(0).ready();
    worker(0).progress("parse", "a.ts");
    worker(0).onmessageerror?.();
    expect(worker(0).terminated).toBe(true);
    worker(1).ready();

    expect(worker(1).request.avoid.files).toEqual([{ path: "a.ts", reason: "crashed" }]);
  });

  it("fails when the worker cannot be created", async () => {
    const supervisor = createSupervisor({
      createWorker: () => {
        throw new Error("CSP");
      },
      clock: { setTimeout: () => 1, clearTimeout: () => {} },
    });

    await expect(supervisor.analyze(input, [])).resolves.toMatchObject({
      error: { code: "worker-start" },
    });
  });

  it("fails when the worker errors before being ready and swallows the event", async () => {
    const done = setup().analyze(input, []);
    const preventDefault = vi.fn();
    worker(0).onerror?.({ preventDefault });

    await expect(done).resolves.toMatchObject({ error: { code: "worker-start" } });
    expect(preventDefault).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("creates only one spare worker when cancelled twice", async () => {
    const supervisor = setup();
    const done = supervisor.analyze(input, []);
    supervisor.cancel();
    supervisor.cancel();

    await expect(done).resolves.toEqual({ status: "cancelled" });
    expect(workers).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("R12: still says what was avoided after giving up", async () => {
    const supervisor = setup();
    const done = supervisor.analyze(input, []);
    for (let i = 0; i < 6; i += 1) {
      worker(i).ready();
      worker(i).emit({ type: "crashed", jobId: worker(i).jobId, path: `${i}.ts` });
    }
    await done;

    expect(supervisor.progress().avoided.map(({ path }) => path)).toEqual([
      "0.ts",
      "1.ts",
      "2.ts",
      "3.ts",
      "4.ts",
      "5.ts",
    ]);
  });
});

/** Mensajes repetidos, fuera de orden y de trabajos viejos, muertes, silencios y cancelaciones. */
describe("any order of events", () => {
  type Step = (current: FakeWorker, cancel: () => void) => unknown;
  const path = fc.constantFrom("a.ts", "b.ts");
  const phase = fc.constantFrom<Phase>("read", "load", "parse", "link", "generate");
  const to = (step: Step) => fc.constant(step);
  const step = fc.oneof(
    { weight: 6, arbitrary: to((w) => w.ready()) },
    {
      weight: 8,
      arbitrary: fc.tuple(phase, path).map(
        ([at, file]): Step =>
          (w) =>
            w.progress(at, at === "load" ? null : file, 0, 2),
      ),
    },
    {
      weight: 2,
      arbitrary: path.map(
        (file): Step =>
          (w) => {
            w.emit({ type: "crashed", jobId: w.jobId, path: file });
          },
      ),
    },
    to((w) => w.emit({ type: "crashed", jobId: w.jobId, path: null })),
    to((w) => w.emit({ type: "crashed", jobId: "0:0", path: "old.ts" })),
    to((w) => w.emit({ type: "failure", jobId: w.jobId, code: "internal", params: {} })),
    to((w) => w.die()),
    to((w) => w.onmessageerror?.()),
    to((w) => w.finish()),
    to((_, cancel) => cancel()),
    {
      weight: 4,
      arbitrary: fc.constantFrom(1, 3000, 10_000, 15_000, 30_000, 60_000).map(
        (ms): Step =>
          () =>
            vi.advanceTimersByTime(ms),
      ),
    },
  );

  it("R12: ends once, with at most one worker and no timer left (property)", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 60 }), async (steps) => {
        workers = [];
        vi.clearAllTimers();
        const supervisor = setup();
        let outcome: string | undefined;
        const done = supervisor.analyze(input, []).then(({ status }) => {
          outcome = status;
        });
        for (const run of steps) {
          const current = workers.at(-1) as FakeWorker;
          run(current, supervisor.cancel);
          expect(workers.filter((created) => !created.terminated).length).toBeLessThanOrEqual(1);
          expect(supervisor.progress().restarts).toBeLessThanOrEqual(5);
        }
        // Aunque el worker calle para siempre, algún vigilante cierra el trabajo.
        await vi.advanceTimersByTimeAsync(600_000);
        await done;
        expect(["done", "failed", "cancelled"]).toContain(outcome);
        expect(vi.getTimerCount()).toBe(0);
      }),
      { numRuns: 300 },
    );
  });
});

describe("highlight", () => {
  const ask = (path: string) => ({ path, language: "typescript", source: "const a = 1;" });
  const tokens = [{ start: 0, end: 5, name: "keyword" }];
  const answer = (at: FakeWorker) =>
    at.emit({
      type: "result",
      jobId: at.jobId,
      payload: { kind: "highlight", path: "a.ts", tokens },
    });

  it("asks one file at a time and answers each with its tones", async () => {
    const supervisor = setup();
    const first = supervisor.highlight(ask("a.ts"));
    const second = supervisor.highlight(ask("b.ts"));
    worker(0).ready();
    expect(worker(0).requests).toHaveLength(1);

    answer(worker(0));
    await expect(first).resolves.toEqual({ status: "done", tokens });
    expect(worker(0).requests.at(-1)).toMatchObject({ type: "highlight", path: "b.ts" });
    answer(worker(0));
    await expect(second).resolves.toMatchObject({ status: "done" });
  });

  it("terminates a hung worker and goes on with the next file in another", async () => {
    const supervisor = setup({ highlightTimeMs: 100, loadTimeMs: 0 });
    const first = supervisor.highlight(ask("a.ts"));
    const second = supervisor.highlight(ask("b.ts"));
    worker(0).ready();

    await vi.advanceTimersByTimeAsync(100);
    await expect(first).resolves.toEqual({ status: "failed" });
    expect(worker(0).terminated).toBe(true);
    worker(1).ready();
    expect(worker(1).requests.at(-1)).toMatchObject({ path: "b.ts" });
    answer(worker(1));
    await expect(second).resolves.toMatchObject({ status: "done" });
  });

  it("gives the first file of each grammar time to load it", async () => {
    const supervisor = setup({ highlightTimeMs: 100, loadTimeMs: 1000 });
    const first = supervisor.highlight(ask("a.ts"));
    worker(0).ready();
    await vi.advanceTimersByTimeAsync(1000);
    answer(worker(0));
    await expect(first).resolves.toMatchObject({ status: "done" });

    const second = supervisor.highlight(ask("b.ts"));
    await vi.advanceTimersByTimeAsync(100);
    await expect(second).resolves.toEqual({ status: "failed" });
  });

  it("does not ask for what no view is waiting for", async () => {
    const supervisor = setup();
    const first = supervisor.highlight(ask("a.ts"));
    let wanted = true;
    const gone = supervisor.highlight(ask("b.ts"), () => wanted);
    const third = supervisor.highlight(ask("c.ts"));
    worker(0).ready();
    wanted = false;

    answer(worker(0));
    await expect(first).resolves.toMatchObject({ status: "done" });
    await expect(gone).resolves.toEqual({ status: "skipped" });
    expect(worker(0).requests.at(-1)).toMatchObject({ path: "c.ts" });
    answer(worker(0));
    await expect(third).resolves.toMatchObject({ status: "done" });
  });

  it("skips while there is a job, and gives way to one that starts", async () => {
    const supervisor = setup();
    const waiting = supervisor.highlight(ask("a.ts"));
    worker(0).ready();

    void supervisor.analyze(input, []);
    await expect(waiting).resolves.toEqual({ status: "skipped" });
    expect(worker(0).terminated).toBe(true);
    await expect(supervisor.highlight(ask("b.ts"))).resolves.toEqual({ status: "skipped" });
  });

  it("gives up on the file when its worker dies", async () => {
    const supervisor = setup();
    const waiting = supervisor.highlight(ask("a.ts"));
    worker(0).ready();

    worker(0).die();
    await expect(waiting).resolves.toEqual({ status: "failed" });
  });
});

describe("layout", () => {
  const graph = { kind: "dependencies" } as never;
  const answer = (at: number, layout: unknown = { width: 1 }) =>
    worker(at).emit({
      type: "result",
      jobId: worker(at).jobId,
      payload: { kind: "layout", layout: layout as never },
    });

  it("uses a worker of its own and returns the positions", async () => {
    const supervisor = setup();
    const placed = supervisor.layout(graph);
    expect(worker(0).requests).toEqual([]);
    worker(0).ready();
    expect(worker(0).requests).toMatchObject([{ type: "layout" }]);
    answer(0);
    await expect(placed).resolves.toEqual({ status: "done", layout: { width: 1 } });

    void supervisor.layout(graph);
    expect(workers.length).toBe(1);
  });

  it("R1: terminates a worker that does not answer in 5 s and leaves another one", async () => {
    const supervisor = setup();
    const placed = supervisor.layout(graph);
    worker(0).ready();
    await vi.advanceTimersByTimeAsync(4999);
    expect(worker(0).terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(placed).resolves.toEqual({ status: "failed", code: "layout-timeout" });
    expect(worker(0).terminated).toBe(true);
    expect(worker(1).terminated).toBe(false);
  });

  it("R1: a new diagram cancels the one before, which its worker is left to finish", async () => {
    const supervisor = setup();
    const first = supervisor.layout(graph);
    worker(0).ready();
    const abandoned = worker(0).jobId;
    await vi.advanceTimersByTimeAsync(4000);
    const second = supervisor.layout(graph);
    await expect(first).resolves.toEqual({ status: "cancelled" });
    expect(worker(0).terminated).toBe(false);
    expect(workers.length).toBe(1);

    // Al acabar el que ya no se espera, el siguiente tiene sus 5 s enteros.
    await vi.advanceTimersByTimeAsync(900);
    const payload = { kind: "layout" as const, layout: {} as never };
    worker(0).emit({ type: "result", jobId: abandoned, payload });
    await vi.advanceTimersByTimeAsync(4999);
    expect(worker(0).terminated).toBe(false);
    answer(0);
    await expect(second).resolves.toEqual({ status: "done", layout: { width: 1 } });
  });

  it("R1 R16: cancelling does not end a worker that may finish soon", async () => {
    const supervisor = setup();
    const placed = supervisor.layout(graph);
    worker(0).ready();
    supervisor.cancelLayout();
    await expect(placed).resolves.toEqual({ status: "cancelled" });
    expect(worker(0).terminated).toBe(false);

    // Acabado, sigue sirviendo: sin red no habría que descargar otro.
    answer(0);
    await vi.advanceTimersByTimeAsync(60_000);
    void supervisor.layout(graph);
    expect(workers.length).toBe(1);
    expect(worker(0).requests.length).toBe(2);
  });

  it("R1: what nobody waits for has 5 s; then another worker takes what is pending", async () => {
    const supervisor = setup();
    void supervisor.layout(graph);
    worker(0).ready();
    await vi.advanceTimersByTimeAsync(3000);
    const second = supervisor.layout(graph);
    await vi.advanceTimersByTimeAsync(2000);
    expect(worker(0).terminated).toBe(true);
    worker(1).ready();
    expect(worker(1).requests).toMatchObject([{ type: "layout" }]);
    await vi.advanceTimersByTimeAsync(4999);
    answer(1);
    await expect(second).resolves.toMatchObject({ status: "done" });
  });

  it("R1: with two abandoned in a row the worker is not waited for", async () => {
    const supervisor = setup();
    void supervisor.layout(graph);
    worker(0).ready();
    void supervisor.layout(graph);
    void supervisor.layout(graph);
    expect(worker(0).terminated).toBe(true);
    worker(1).ready();
    expect(worker(1).requests).toMatchObject([{ type: "layout", jobId: "layout:3" }]);
    expect(workers.length).toBe(2);
  });

  it("R1: answers internal on a failure or a worker that dies or never starts", async () => {
    const supervisor = setup();
    const failed = supervisor.layout(graph);
    worker(0).ready();
    worker(0).emit({ type: "failure", jobId: worker(0).jobId, code: "internal", params: {} });
    await expect(failed).resolves.toEqual({ status: "failed", code: "internal" });

    const died = supervisor.layout(graph);
    worker(1).die();
    await expect(died).resolves.toEqual({ status: "failed", code: "internal" });

    const silent = supervisor.layout(graph);
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(silent).resolves.toEqual({ status: "failed", code: "internal" });
  });

  it("R1: a slow diagram does not touch an analysis, its tones or the project", async () => {
    const supervisor = setup();
    supervisor.prepareLayout();
    const analyzed = supervisor.analyze(input, []);
    worker(1).ready();
    const placed = supervisor.layout(graph);
    worker(0).ready();
    supervisor.cancelLayout();

    await expect(placed).resolves.toEqual({ status: "cancelled" });
    expect(worker(1).terminated).toBe(false);
    worker(1).finish();
    await expect(analyzed).resolves.toMatchObject({ status: "done" });
  });
});
