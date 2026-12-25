// @vitest-environment happy-dom
/** Carreras y límites de exportar, copiar y la privacidad (1.12). */
import type { EngineEvent, ProjectModel, StoredProject } from "@glosa/engine";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopyMarkdown } from "../src/components/reference/copy";
import { createProjectStore } from "../src/project/store";
import { createRateLimit } from "../src/server/rate-limit";
import { createSupervisor, type Supervisor, type WorkerLike } from "../src/worker/supervisor";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  onmessageerror: WorkerLike["onmessageerror"] = null;
  requests: { type: string; jobId: string }[] = [];
  terminated = false;
  postMessage(request: { type: string; jobId: string }) {
    this.requests.push(request);
  }
  terminate() {
    this.terminated = true;
  }
  emit(event: EngineEvent) {
    this.onmessage?.({ data: event });
  }
  get last() {
    return this.requests.at(-1) as { type: string; jobId: string };
  }
  zip(jobId = this.last.jobId) {
    this.emit({
      type: "result",
      jobId,
      payload: {
        kind: "export",
        fileName: "a-docs.zip",
        mimeType: "application/zip",
        bytes: new Uint8Array([1]),
      },
    });
  }
}

const OPTIONS = {
  format: "markdown",
  include: { reference: true, diagrams: false },
  readme: null,
} as const;
const model = {} as ProjectModel;
const tint = { path: "a.ts", language: "typescript", source: "x" };

function supervised() {
  vi.useFakeTimers();
  const workers: FakeWorker[] = [];
  const supervisor = createSupervisor({
    createWorker: () => {
      const created = new FakeWorker();
      workers.push(created);
      return created;
    },
    clock: {
      setTimeout: (callback, ms) => setTimeout(callback, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
  });
  return { supervisor, workers, at: (i: number) => workers[i] as FakeWorker };
}

describe("supervisor", () => {
  it("R1 a late answer of a cancelled export does not end the next one", async () => {
    const { supervisor, at } = supervised();
    const first = supervisor.exportDocs(model, OPTIONS, () => {});
    at(0).emit({ type: "ready" });
    const stale = at(0).last.jobId;
    const late = at(0).onmessage;
    supervisor.cancelExport();
    await expect(first).resolves.toEqual({ status: "cancelled" });

    let settled = false;
    const second = supervisor.exportDocs(model, OPTIONS, () => {});
    void second.then(() => {
      settled = true;
    });
    at(1).emit({ type: "ready" });
    late?.({ data: { type: "failure", jobId: stale, code: "internal", params: {} } });
    at(1).zip(stale);
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    at(1).zip();
    await expect(second).resolves.toMatchObject({ status: "done" });
  });

  it("R3 a worker that dies with the export inside, or never starts, ends it", async () => {
    for (const ready of [true, false]) {
      const { supervisor, at } = supervised();
      const outcome = supervisor.exportDocs(model, OPTIONS, () => {});
      const waiting = supervisor.highlight(tint);
      if (ready) at(0).emit({ type: "ready" });
      at(0).onerror?.({});
      await expect(outcome).resolves.toEqual({ status: "failed" });
      // Lo que esperaba no se queda colgado: con otro worker, o sin él.
      if (ready) at(1).emit({ type: "ready" });
      await vi.advanceTimersByTimeAsync(120_000);
      await expect(waiting).resolves.toHaveProperty("status");
      vi.useRealTimers();
    }
  });

  it("R3 colors that hang do not leave the export waiting for ever", async () => {
    const { supervisor, at } = supervised();
    const first = supervisor.highlight(tint);
    at(0).emit({ type: "ready" });
    const outcome = supervisor.exportDocs(model, OPTIONS, () => {});
    await vi.advanceTimersByTimeAsync(35_000);
    await expect(first).resolves.toEqual({ status: "failed" });
    at(1).emit({ type: "ready" });
    at(1).zip();
    await expect(outcome).resolves.toMatchObject({ status: "done" });
  });

  it("R1 cancelling while the colors are in progress leaves them finishing", async () => {
    const { supervisor, at, workers } = supervised();
    const colors = supervisor.highlight(tint);
    at(0).emit({ type: "ready" });
    const outcome = supervisor.exportDocs(model, OPTIONS, () => {});
    supervisor.cancelExport();
    await expect(outcome).resolves.toEqual({ status: "cancelled" });
    at(0).emit({
      type: "result",
      jobId: at(0).last.jobId,
      payload: { kind: "highlight", path: "a.ts", tokens: [] },
    });
    await expect(colors).resolves.toMatchObject({ status: "done" });
    expect(at(0).requests.map((r) => r.type)).toEqual(["highlight"]);
    expect(workers).toHaveLength(1);
  });
});

const project = { model: { files: [] }, sources: [] } as unknown as StoredProject;

async function opened() {
  const calls: { finish: (value: unknown) => void; progress: (c: unknown) => void }[] = [];
  const supervisor = {
    open: () => Promise.resolve({ status: "done", inventory: {} }),
    analyze: () => Promise.resolve({ status: "done", project, restarts: 0 }),
    cancel: () => {},
    cancelExport: () => {},
    layout: () => new Promise(() => {}),
    cancelLayout: () => {},
    prepareLayout: () => {},
    exportDocs: (_m: unknown, _o: unknown, progress: (c: unknown) => void) =>
      new Promise((finish) => calls.push({ finish, progress })),
  } as unknown as Supervisor;
  const save = vi.fn();
  const store = createProjectStore(() => supervisor, undefined, save);
  await store.open("zip", () => Promise.resolve({} as never));
  await store.analyze();
  return { store, save, calls };
}
const done = { status: "done", fileName: "a-docs.zip", mimeType: "application/zip", bytes: [] };

describe("store", () => {
  it("R1 the zip that arrives after cancelling is not downloaded, even with another asked", async () => {
    const { store, save, calls } = await opened();
    const first = store.exportDocs();
    store.cancelExport();
    const second = store.exportDocs();
    calls[0]?.progress({ done: 9, total: 9 });
    calls[0]?.finish(done);
    await first;
    expect(save).not.toHaveBeenCalled();
    expect(store.getExport()).toEqual({ status: "working", done: 0, total: 0 });
    calls[1]?.finish(done);
    await second;
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("R1 analyzing again while exporting drops the zip of the old result", async () => {
    const { store, save, calls } = await opened();
    const pending = store.exportDocs();
    await store.analyze();
    calls[0]?.finish(done);
    await pending;
    // El mismo objeto de proyecto en esta prueba: lo que manda es que se ha pasado por «analizando».
    expect(save).not.toHaveBeenCalled();
    expect(store.getExport()).toEqual({ status: "idle" });
  });
});

describe("copy", () => {
  const press = () => screen.getByRole("button", { name: "Copiar en Markdown" });

  it("R4 confirms once after several presses, and shows nothing by hand", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    render(<CopyMarkdown write={() => "x\n"} />);
    await user.tripleClick(press());
    expect(write).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("status").textContent).toBe("Copiado en Markdown.");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("R4 leaving before the browser answers does nothing afterwards", async () => {
    const user = userEvent.setup();
    let reject: (reason: Error) => void = () => {};
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(
      () =>
        new Promise((_, no) => {
          reject = no;
        }),
    );
    const errors = vi.spyOn(console, "error");
    const view = render(<CopyMarkdown write={() => "x\n"} />);
    await user.click(press());
    view.unmount();
    reject(new Error("tarde"));
    await Promise.resolve();
    expect(errors).not.toHaveBeenCalled();
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("R4 keeps the hand copy focused and selected when pressed again", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("no"));
    render(<CopyMarkdown write={() => "x\n"} />);
    await user.click(press());
    await user.click(press());
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
  });
});

describe("privacy claim about the address", () => {
  it("R6 «Pasado ese tiempo la borra cuando llegan otras descargas»", () => {
    let minutes = 0;
    const limit = createRateLimit({
      max: 10,
      windowMs: 10 * 60_000,
      maxActive: 2,
      maxKeys: 5000,
      now: () => minutes * 60_000,
    });
    const download = (ip: string) => {
      const admission = limit.acquire(ip);
      if (admission.ok) admission.release();
    };
    download("primera");
    minutes = 1;
    download("visitante");
    minutes = 10;
    download("tercera");
    // A los 11 minutos la de «visitante» ha caducado, y llega otra descarga.
    minutes = 11.5;
    download("cuarta");
    // Quedan «tercera» y «cuarta».
    expect(limit.size()).toBe(2);
  });
});
