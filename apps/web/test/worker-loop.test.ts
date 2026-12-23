/** El supervisor con el bucle real del worker; solo el parser es de mentira. */
import { type CodeParser, GrammarLoadError } from "@glosa/engine";
import { describe, expect, it } from "vitest";
import type { InputFile } from "../src/worker/files";
import { type JobContext, runJob } from "../src/worker/job";
import { createSupervisor, type WorkerLike } from "../src/worker/supervisor";

/** `pythonFailures`: cuántas veces falla la carga de Python antes de ir bien. */
function setup(pythonFailures: number) {
  let left = pythonFailures;
  const parser: CodeParser = {
    async parse(request) {
      if (request.grammar === "python" && left > 0) {
        left -= 1;
        throw new GrammarLoadError("python", null);
      }
      return {
        status: "parsed",
        value: { nodes: 1, errorNodes: 0, parseMs: 0, walkMs: 0 },
      } as never;
    },
  };
  return createSupervisor({
    createWorker: () => {
      const worker: WorkerLike = {
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        postMessage: (request) => void runJob(context, request),
        terminate: () => {},
      };
      const context: JobContext = {
        parser,
        post: (data) => queueMicrotask(() => worker.onmessage?.({ data })),
        now: () => 0,
        loaded: new Set(),
      };
      queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
      return worker;
    },
    clock: {
      now: () => 0,
      setTimeout: () => 0,
      clearTimeout: () => {},
    },
  });
}

const file = (path: string, blob: Blob = new Blob(["x"])): InputFile => ({
  path,
  size: 1,
  file: blob,
});

describe("a file that can no longer be read", () => {
  it("is recorded as read-error and the rest goes on", async () => {
    const gone = new Blob(["x"]);
    gone.text = () => Promise.reject(new DOMException("borrado", "NotReadableError"));

    const report = await setup(0).analyze([file("gone.ts", gone), file("b.ts")]);

    expect(report).toMatchObject({ status: "done", analyzed: 1 });
    expect(report.diagnostics).toEqual([{ path: "gone.ts", reason: "read-error" }]);
  });
});

describe("analyzing again after a grammar failed to load", () => {
  const files = [file("a.py"), file("b.ts")];

  it("keeps the true reason while the grammar is still unavailable", async () => {
    const supervisor = setup(Number.POSITIVE_INFINITY);
    const first = await supervisor.analyze(files);
    expect(first.skipped).toEqual({ "grammar-failed": 1 });

    const second = await supervisor.analyze(files);

    expect(second.skipped).toEqual({ "grammar-failed": 1 });
  });

  it("loads it on the next analysis, without reloading the page", async () => {
    const supervisor = setup(1);
    await supervisor.analyze(files);

    const second = await supervisor.analyze(files);

    expect(second).toMatchObject({ analyzed: 2, skipped: {} });
  });
});
