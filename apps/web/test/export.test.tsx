// @vitest-environment happy-dom
/** Exportar y copiar (1.12): worker, supervisor, proyecto abierto, descarga y botón. */
import {
  analyzeProject,
  buildReference,
  createCodeParser,
  createSectionRenderer,
  type EngineEvent,
  languageAdapters,
  openInput,
  type ProjectModel,
  type StoredProject,
} from "@glosa/engine";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { ANSWER_MS, CopyMarkdown } from "../src/components/reference/copy";
import { REVOKE_AFTER_MS, saveFile } from "../src/project/download";
import { indexReference, isExported } from "../src/project/reference";
import { createProjectStore } from "../src/project/store";
import { createFetchGrammarHost } from "../src/worker/grammar-host";
import { createHandler, sha256 } from "../src/worker/handler";
import { createSupervisor, type Supervisor, type WorkerLike } from "../src/worker/supervisor";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SOURCE = `export class Shelf {
  private secret = 1;
  private hide() {
    return this.secret;
  }
  protected show() {
    return 1;
  }
  add(a: number) {
    return a;
  }
}
function local() {}
`;

let project: StoredProject;

beforeAll(async () => {
  const opened = await openInput(
    {
      kind: "files",
      origin: { kind: "folder", folderName: "demo" },
      files: [{ path: "a.ts", data: new Blob([SOURCE]) }],
      omittedFolders: [],
    },
    languageAdapters,
  );
  if (!opened.ok) throw new Error(opened.code);
  const result = await analyzeProject({
    input: opened.project,
    overrides: [],
    avoid: { files: [], grammars: [] },
    parser: createCodeParser(nodeHost),
    hash: sha256,
    now: () => 0,
    signal: { aborted: false },
    onProgress: () => {},
  });
  if (result.status !== "done") throw new Error(result.status);
  project = result.project;
});

const OPTIONS = {
  format: "markdown",
  include: { reference: true, diagrams: false },
  readme: null,
} as const;

describe("copy", () => {
  it("R4 offers the button exactly where the zip has something", () => {
    const reference = buildReference(project.model);
    const section = createSectionRenderer(project.model, reference);
    const data = indexReference(project, reference, section);
    const entries = [...new Set(data.symbols.values())];

    for (const entry of entries) {
      const id = entry.symbol.declarations[0]?.id as string;
      expect([id, isExported(entry)]).toEqual([id, section({ symbol: id }) !== null]);
    }
    expect(entries.filter((entry) => !isExported(entry)).length).toBeGreaterThan(0);
  });

  it("R4 confirms with text once the browser has copied", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    render(<CopyMarkdown write={() => "## hola\n"} />);

    await user.click(screen.getByRole("button", { name: "Copiar en Markdown" }));

    expect(write).toHaveBeenCalledWith("## hola\n");
    expect(screen.getByRole("status").textContent).toBe("Copiado en Markdown.");
  });

  it.each(["rejects", "is missing"])("R4 shows the text when the clipboard %s", async (how) => {
    const user = userEvent.setup();
    if (how === "rejects") {
      vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    } else {
      vi.spyOn(navigator, "clipboard", "get").mockReturnValue(undefined as never);
    }
    render(<CopyMarkdown write={() => "## hola\n"} />);

    await user.click(screen.getByRole("button", { name: "Copiar en Markdown" }));

    const field = screen.getByRole<HTMLTextAreaElement>("textbox");
    expect(field.value).toBe("## hola\n");
    expect(field.readOnly).toBe(true);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    expect(screen.getByRole("status").textContent).toBe("");
  });
});

describe("copy with a clipboard that does not answer", () => {
  const press = () => fireEvent.click(screen.getByRole("button", { name: "Copiar en Markdown" }));
  const status = () => screen.getByRole("status").textContent;
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  /** Cada copia queda pendiente hasta que la prueba la contesta. */
  function hanging() {
    vi.useFakeTimers();
    const answers: { yes: () => void; no: () => void }[] = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          answers.push({ yes: () => resolve(), no: () => reject(new Error("no")) });
        }),
    );
    render(<CopyMarkdown write={() => "## hola\n"} />);
    return answers;
  }

  it("R4 shows the text after a couple of seconds, and a late answer changes nothing", async () => {
    const answers = hanging();
    press();
    await wait(ANSWER_MS - 1);
    expect(screen.queryByRole("textbox")).toBeNull();
    await wait(1);
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("## hola\n");

    answers[0]?.yes();
    await wait(0);
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(status()).toBe("");
  });

  it("R4 an answer in time stops the wait", async () => {
    const answers = hanging();
    press();
    answers[0]?.yes();
    await wait(ANSWER_MS * 2);
    expect(status()).toBe("Copiado en Markdown.");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("R4 the wait of an earlier press does not overwrite a later copy", async () => {
    const answers = hanging();
    press();
    await wait(ANSWER_MS / 2);
    press();
    answers[1]?.yes();
    answers[0]?.no();
    await wait(ANSWER_MS * 2);
    expect(status()).toBe("Copiado en Markdown.");
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("grammar host", () => {
  const respond = () => Promise.resolve(new Response("(x) @y"));

  it("asks as usual while there is network", async () => {
    const asked = vi.fn((_url: URL, _init?: RequestInit) => respond());
    vi.stubGlobal("fetch", asked);

    await createFetchGrammarHost("http://glosa.test").loadHighlights("python");

    expect(asked.mock.calls.map(([url, init]) => [url.href, init])).toEqual([
      ["http://glosa.test/grammars/python.scm", undefined],
    ]);
  });

  it("R11 takes the browser copy only when the network fails", async () => {
    const asked = vi.fn((_url: URL, init?: RequestInit) =>
      init ? respond() : Promise.reject(new TypeError("sin red")),
    );
    vi.stubGlobal("fetch", asked);

    const host = createFetchGrammarHost("http://glosa.test");
    await expect(host.loadHighlights("python")).resolves.toBe("(x) @y");
    await expect(host.loadGrammar("python")).resolves.toBeInstanceOf(Uint8Array);

    expect(asked.mock.calls.map(([, init]) => init?.cache)).toEqual([
      undefined,
      "force-cache",
      undefined,
      "force-cache",
    ]);
  });

  it("does not retry an answer with an error status", async () => {
    const asked = vi.fn(() => Promise.resolve(new Response("", { status: 404 })));
    vi.stubGlobal("fetch", asked);

    await expect(createFetchGrammarHost("http://glosa.test").loadRuntime()).rejects.toThrow("404");
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

describe("worker", () => {
  it("R1 exports from the model alone, with progress, and hands the bytes over", async () => {
    const events: EngineEvent[] = [];
    const transfers: unknown[] = [];
    const handle = createHandler({
      parser: createCodeParser(nodeHost),
      post: (event, transfer) => {
        events.push(event);
        transfers.push(transfer);
      },
      now: () => 0,
      hash: sha256,
    });
    await handle({
      type: "export",
      jobId: "export:1",
      options: OPTIONS,
      model: project.model,
    } as never);

    expect(events[0]).toMatchObject({ type: "progress", phase: "generate", done: 0, total: 3 });
    const result = events.at(-1);
    if (result?.type !== "result" || result.payload.kind !== "export") throw new Error("sin zip");
    expect(result.payload.fileName).toBe("demo-docs.zip");
    expect(transfers.at(-1)).toEqual([result.payload.bytes.buffer]);
  });

  it("R3 answers with a failure when the export throws", async () => {
    const events: EngineEvent[] = [];
    const handle = createHandler({
      parser: createCodeParser(nodeHost),
      post: (event) => events.push(event),
      now: () => 0,
      hash: sha256,
    });
    await handle({ type: "export", jobId: "export:1", options: OPTIONS, model: {} } as never);

    expect(events).toEqual([{ type: "failure", jobId: "export:1", code: "internal", params: {} }]);
  });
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
  answer() {
    this.emit({
      type: "result",
      jobId: this.last.jobId,
      payload: {
        kind: "export",
        fileName: "a-docs.zip",
        mimeType: "application/zip",
        bytes: new Uint8Array([1]),
      },
    });
  }
}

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
  const at = (index: number) => workers[index] as FakeWorker;
  return { supervisor, workers, at };
}

describe("supervisor", () => {
  it("R1 reports the progress and gives the zip", async () => {
    const { supervisor, at } = supervised();
    const seen: number[] = [];
    const outcome = supervisor.exportDocs(model, OPTIONS, ({ done }) => seen.push(done));
    at(0).emit({ type: "ready" });
    expect(at(0).last).toMatchObject({ type: "export", model });
    at(0).emit({
      type: "progress",
      jobId: at(0).last.jobId,
      phase: "generate",
      done: 2,
      total: 3,
      path: null,
      grammar: null,
    });
    at(0).answer();

    await expect(outcome).resolves.toMatchObject({ status: "done", fileName: "a-docs.zip" });
    expect(seen).toEqual([2]);
    expect(at(0).terminated).toBe(false);
  });

  it("R3 fails when the worker stops answering, and the next one starts clean", async () => {
    const { supervisor, at, workers } = supervised();
    const outcome = supervisor.exportDocs(model, OPTIONS, () => {});
    at(0).emit({ type: "ready" });
    await vi.advanceTimersByTimeAsync(60_000);

    await expect(outcome).resolves.toEqual({ status: "failed" });
    expect(at(0).terminated).toBe(true);
    void supervisor.exportDocs(model, OPTIONS, () => {});
    expect(workers).toHaveLength(2);
  });

  it("R1 cancelling terminates the busy worker and leaves another ready", async () => {
    const { supervisor, at, workers } = supervised();
    const outcome = supervisor.exportDocs(model, OPTIONS, () => {});
    at(0).emit({ type: "ready" });
    supervisor.cancelExport();

    await expect(outcome).resolves.toEqual({ status: "cancelled" });
    expect(at(0).terminated).toBe(true);
    expect(workers).toHaveLength(2);
  });

  it("R1 makes the colors wait while it exports, without losing them", async () => {
    const { supervisor, at } = supervised();
    const exported = supervisor.exportDocs(model, OPTIONS, () => {});
    at(0).emit({ type: "ready" });
    const tinted = supervisor.highlight(tint);
    expect(at(0).requests).toHaveLength(1);

    at(0).answer();
    await exported;
    expect(at(0).last.type).toBe("highlight");
    at(0).emit({
      type: "result",
      jobId: at(0).last.jobId,
      payload: { kind: "highlight", path: "a.ts", tokens: [] },
    });
    await expect(tinted).resolves.toEqual({ status: "done", tokens: [] });
  });

  it("R1 waits for the colors in progress and then goes first", async () => {
    const { supervisor, at } = supervised();
    const first = supervisor.highlight(tint);
    at(0).emit({ type: "ready" });
    void supervisor.highlight({ ...tint, path: "b.ts" });
    void supervisor.exportDocs(model, OPTIONS, () => {});
    at(0).emit({
      type: "result",
      jobId: at(0).last.jobId,
      payload: { kind: "highlight", path: "a.ts", tokens: [] },
    });

    await expect(first).resolves.toMatchObject({ status: "done" });
    expect(at(0).requests.map(({ type }) => type)).toEqual(["highlight", "export"]);
  });

  it("another job cancels the export", async () => {
    const { supervisor, at } = supervised();
    const outcome = supervisor.exportDocs(model, OPTIONS, () => {});
    at(0).emit({ type: "ready" });
    void supervisor.restore({});

    await expect(outcome).resolves.toEqual({ status: "cancelled" });
    expect(at(0).terminated).toBe(true);
  });
});

describe("store", () => {
  const fake = () => {
    let resolve: Parameters<ConstructorParameters<typeof Promise>[0]>[0] = () => {};
    const exportDocs = vi.fn(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const cancelExport = vi.fn(() => resolve({ status: "cancelled" }));
    const supervisor = {
      open: () => Promise.resolve({ status: "done", inventory: {} }),
      analyze: () => Promise.resolve({ status: "done", project, restarts: 0 }),
      cancel: () => {},
      exportDocs,
      cancelExport,
      prepareLayout: () => {},
    } as unknown as Supervisor;
    return { supervisor, exportDocs, cancelExport, finish: (value: unknown) => resolve(value) };
  };
  const done = { status: "done", fileName: "a-docs.zip", mimeType: "application/zip", bytes: [] };

  async function opened(save = vi.fn()) {
    const worker = fake();
    const store = createProjectStore(() => worker.supervisor, undefined, save);
    await store.open("zip", () => Promise.resolve({} as never));
    await store.analyze();
    return { store, save, ...worker };
  }

  it("downloads once however many times it is pressed", async () => {
    const { store, save, exportDocs, finish } = await opened();
    const first = store.exportDocs();
    void store.exportDocs();
    finish(done);
    await first;

    expect(exportDocs).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(store.getExport()).toEqual({ status: "done", fileName: "a-docs.zip" });
  });

  it("R3 keeps the project open when it fails, or when the download cannot be made", async () => {
    const broken = vi.fn(() => {
      throw new RangeError("sin memoria");
    });
    const { store, finish } = await opened(broken);
    for (const outcome of [{ status: "failed" }, done]) {
      const pending = store.exportDocs();
      finish(outcome);
      await pending;
      expect(store.getExport()).toEqual({ status: "failed" });
      expect(store.getState().status).toBe("done");
    }
  });

  it("drops the export when another project takes its place", async () => {
    const { store, save, cancelExport } = await opened();
    const pending = store.exportDocs();
    await store.open("zip", () => Promise.resolve({} as never));
    await pending;

    expect(cancelExport).toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(store.getExport()).toEqual({ status: "idle" });
  });
});

describe("download", () => {
  it("R1 clicks a link with the name and revokes the URL afterwards", () => {
    vi.useFakeTimers();
    const revoke = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: revoke });
    let link: { href: string | null; name: string } | undefined;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      link = { href: this.getAttribute("href"), name: this.download };
    });

    saveFile("taller-docs.zip", "application/zip", new Uint8Array([1]));

    expect(link).toEqual({ href: "blob:x", name: "taller-docs.zip" });
    expect(document.querySelector("a")).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(REVOKE_AFTER_MS);
    expect(revoke).toHaveBeenCalledWith("blob:x");
  });
});
