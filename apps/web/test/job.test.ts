import {
  type CodeParser,
  GrammarLoadError,
  RuntimeCrashedError,
  RuntimeLoadError,
} from "@glosa/engine";
import { describe, expect, it } from "vitest";
import { grammarFor, selectFiles } from "../src/worker/files";
import { type JobContext, runJob } from "../src/worker/job";
import type { WorkerEvent, WorkerRequest } from "../src/worker/protocol";

/** Un parser falso: decide qué pasa según el texto del archivo. */
function fakeParser(behaviour: (source: string, grammar: string) => unknown): CodeParser {
  return {
    async parse(request) {
      const outcome = behaviour(request.source, request.grammar);
      if (outcome instanceof Error) throw outcome;
      return outcome as never;
    },
  };
}

async function collect(behaviour: (source: string, grammar: string) => unknown, sources: string[]) {
  const events: WorkerEvent[] = [];
  const context: JobContext = {
    parser: fakeParser(behaviour),
    post: (event) => events.push(event),
    now: () => 0,
    loaded: new Set(),
  };
  const request: WorkerRequest = {
    type: "analyze",
    jobId: "j",
    fileTimeMs: 10,
    files: sources.map((source, index) => ({
      index,
      grammar: source.startsWith("py") ? "python" : "typescript",
      file: new Blob([source]),
    })),
  };
  await runJob(context, request);
  return events;
}

const run = async (...args: Parameters<typeof collect>) =>
  (await collect(...args)).map((event) => event.type);

const value = { status: "parsed", value: { nodes: 1, errorNodes: 0, parseMs: 0, walkMs: 0 } };
const failOn = (bad: string, outcome: unknown) => (source: string) =>
  source === bad ? outcome : value;

describe("runJob", () => {
  it("announces the phases so the watchdog can tell them apart", async () => {
    await expect(run(() => value, ["ts"])).resolves.toEqual([
      "loading",
      "loaded",
      "reading",
      "parsing",
      "file",
      "done",
    ]);
  });

  it.each([
    ["a crashed file", { status: "crashed" }, "crashed"],
    ["a dead runtime", new RuntimeCrashedError(null), "runtime-crashed"],
    ["a runtime that cannot load", new RuntimeLoadError(null), "runtime-load-failed"],
  ])("stops after %s", async (_, outcome, last) => {
    const events = await run(failOn("bad", outcome), ["bad", "ts"]);

    expect(events.at(-1)).toBe(last);
    expect(events).not.toContain("done");
  });

  it("goes on when one grammar cannot load", async () => {
    const events = await run(
      (_, grammar) => (grammar === "python" ? new GrammarLoadError("python", null) : value),
      ["py", "ts", "py2"],
    );

    expect(events.filter((type) => type === "grammar-failed")).toHaveLength(1);
    expect(events.filter((type) => type === "file")).toHaveLength(1);
    expect(events.at(-1)).toBe("done");
  });

  it("records an unexpected error without its message and goes on", async () => {
    const events = await collect(failOn("bad", new Error("código secreto")), ["bad", "ts"]);

    expect(events.filter((event) => event.type === "file")).toHaveLength(2);
    expect(events.at(-1)?.type).toBe("done");
    expect(JSON.stringify(events)).not.toContain("secreto");
  });
});

describe("files", () => {
  it.each([
    ["a.mts", "typescript"],
    ["a.cts", "typescript"],
    ["a.tsx", "tsx"],
    ["a.cjs", "javascript"],
    ["a.jsx", "javascript"],
    ["a.py", "python"],
    ["a.cs", "csharp"],
    ["a.constructor", undefined],
    ["ts", undefined],
  ])("reads %s as %s", (path, grammar) => {
    expect(grammarFor(path)).toBe(grammar);
  });

  it("ignores generated folders but not the chosen one", () => {
    const at = (path: string) =>
      Object.defineProperty(new File(["x"], "a.ts"), "webkitRelativePath", { value: path });

    const selection = selectFiles([
      at("build/a.ts"),
      at("build/node_modules/b.ts"),
      at("build/.git/c.ts"),
    ]);

    expect(selection.files.map((file) => file.path)).toEqual(["build/a.ts"]);
    expect(selection.ignored).toBe(2);
  });
});
