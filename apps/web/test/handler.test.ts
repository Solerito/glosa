import {
  type CodeParser,
  createCodeParser,
  createHighlighter,
  type EngineEvent,
  type ProjectInput,
} from "@glosa/engine";
import { describe, expect, it, vi } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { createHandler, sha256 } from "../src/worker/handler";

const input: ProjectInput = {
  kind: "files",
  origin: { kind: "folder", folderName: "demo" },
  files: [{ path: "a.ts", data: new Blob(["export const a = 1;\n"]) }],
  omittedFolders: [],
};

function setup(parser: CodeParser, hash = sha256) {
  const events: EngineEvent[] = [];
  const handle = createHandler({
    parser,
    post: (event) => events.push(event),
    now: () => 0,
    hash,
  });
  return { events, handle };
}

const broken: CodeParser = { parse: () => Promise.reject(new Error("secreto de a.ts")) };
const unused = createCodeParser({
  loadRuntime: () => Promise.reject(new Error("sin red")),
  loadGrammar: () => Promise.reject(new Error("sin red")),
});

describe("worker handler", () => {
  it("answers the inventory", async () => {
    const { events, handle } = setup(unused);
    await handle({ type: "inventory", jobId: "1:1", input });

    expect(events).toMatchObject([
      { type: "result", jobId: "1:1", payload: { kind: "inventory" } },
    ]);
  });

  it("says why the input cannot be opened", async () => {
    const { events, handle } = setup(unused);
    const zip: ProjectInput = {
      kind: "zip",
      origin: { kind: "zip", fileName: "x.zip" },
      data: new Blob(["no es un zip"]),
    };
    await handle({ type: "inventory", jobId: "1:1", input: zip });

    expect(events).toMatchObject([{ type: "failure", code: "input-unreadable" }]);
  });

  it("turns a rejection into an internal failure without the message", async () => {
    const { events, handle } = setup(broken, () => Promise.reject(new Error("a.ts")));
    await handle({
      type: "analyze",
      jobId: "1:2",
      input,
      overrides: [],
      avoid: { files: [], grammars: [] },
    });

    expect(events.at(-1)).toEqual({ type: "failure", jobId: "1:2", code: "internal", params: {} });
  });

  it("hashes with SHA-256 in hexadecimal", async () => {
    await expect(sha256(new TextEncoder().encode("abc"))).resolves.toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("ignores messages of later tasks", async () => {
    const { events, handle } = setup(unused);
    await handle({ type: "patch", jobId: "1:3", drafts: [] });
    expect(events).toEqual([]);
  });

  it("places a diagram, and says only that it failed when it cannot", async () => {
    const { events, handle } = setup(unused);
    const graph = {
      kind: "dependencies" as const,
      nodes: [],
      groups: [],
      edges: [],
      omitted: { nodes: 0, edges: 0 },
    };
    await handle({ type: "layout", jobId: "layout:1", graph });
    await handle({ type: "layout", jobId: "layout:2", graph: {} as never });

    expect(events).toMatchObject([
      { type: "result", jobId: "layout:1", payload: { kind: "layout" } },
      { type: "failure", jobId: "layout:2", code: "internal", params: {} },
    ]);
  });

  const analyze = (jobId: string, from: ProjectInput = input) => ({
    type: "analyze" as const,
    jobId,
    input: from,
    overrides: [],
    avoid: { files: [], grammars: [] },
  });

  it("analyzes a project, saying each step on the way", async () => {
    const { events, handle } = setup(createCodeParser(nodeHost));
    await handle(analyze("1:1"));

    const phases = events.flatMap((event) => (event.type === "progress" ? [event.phase] : []));
    expect(phases).toEqual(["read", "load", "parse", "link", "generate"]);
    expect(events.every((event) => event.type === "progress" || event.type === "result")).toBe(
      true,
    );
    expect(events.at(-1)).toMatchObject({
      type: "result",
      jobId: "1:1",
      payload: { kind: "project", project: { model: { symbols: [{ name: "a" }] } } },
    });
  });

  it("says which file broke the parser", async () => {
    const { events, handle } = setup({
      parse: async (request) =>
        request.source === ""
          ? { status: "parsed", value: undefined as never }
          : { status: "crashed", cause: null },
    });
    await handle(analyze("1:1"));

    expect(events.at(-1)).toEqual({ type: "crashed", jobId: "1:1", path: "a.ts" });
  });

  it("does not take the inventory again with the same input", async () => {
    const rules = new Blob(["nada\n"]);
    const arrayBuffer = vi.fn(() => rules.arrayBuffer());
    const watched: ProjectInput = {
      ...input,
      kind: "files",
      files: [
        { path: ".gitignore", data: { size: rules.size, arrayBuffer } },
        { path: "a.ts", data: new Blob(["export const a = 1;\n"]) },
      ],
      omittedFolders: [],
    };
    const { handle } = setup(unused);
    await handle({ type: "inventory", jobId: "7:1", input: watched });
    // Sin él en la selección, solo lo lee el inventario.
    const overrides = [{ path: ".gitignore", include: false }];
    await handle({ ...analyze("7:2", watched), overrides });
    expect(arrayBuffer).toHaveBeenCalledTimes(1);

    await handle({ type: "inventory", jobId: "8:3", input: watched });
    expect(arrayBuffer).toHaveBeenCalledTimes(2);
  });

  it("R2: notes what could not be opened when walking the folder", async () => {
    const { events, handle } = setup(createCodeParser(nodeHost));
    const files = [
      ...(input.kind === "files" ? input.files : []),
      { path: "gone.ts", data: new Blob([]), unreadable: true },
    ];
    await handle(analyze("1:1", { ...input, kind: "files", files, omittedFolders: [] }));

    expect(events.at(-1)).toMatchObject({
      payload: {
        project: { model: { diagnostics: [{ code: "read-error", params: { path: "gone.ts" } }] } },
      },
    });
  });
});

describe("worker highlight", () => {
  it("answers with the tones of the file, by its grammar", async () => {
    const events: EngineEvent[] = [];
    const host = {
      ...nodeHost,
      loadHighlights: () => Promise.resolve('"const" @keyword'),
    };
    const handle = createHandler({
      parser: unused,
      highlighter: createHighlighter(host),
      post: (event) => events.push(event),
      now: () => 0,
      hash: sha256,
    });
    const request = {
      type: "highlight" as const,
      jobId: "highlight:1",
      path: "a.tsx",
      language: "typescript",
      source: "const a = 1;",
    };

    await handle(request);

    expect(events).toEqual([
      {
        type: "result",
        jobId: "highlight:1",
        payload: {
          kind: "highlight",
          path: "a.tsx",
          tokens: [{ start: 0, end: 5, name: "keyword" }],
        },
      },
    ]);
  });
});
