/** Lo de la pantalla de diagramas (2.9) que no pinta: parámetros, sesión, worker y archivos. */
import {
  analyzeProject,
  buildDiagram,
  createCodeParser,
  type DiagramRequest,
  type EngineEvent,
  type EngineRequest,
  languageAdapters,
  openInput,
  type ProjectModel,
  type StoredProject,
} from "@glosa/engine";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { emptyOf } from "../src/features/diagrams/empty";
import { diagramFileName } from "../src/features/diagrams/file-name";
import { loadFunctions } from "../src/features/diagrams/functions";
import { boxesOfCycle } from "../src/features/diagrams/lists";
import { foldersOf, type Params, readParams, targetFor } from "../src/features/diagrams/params";
import { MAX_PIXELS, MAX_SIDE, pngSize } from "../src/features/diagrams/png";
import {
  buildGraph,
  choicesOf,
  choose,
  DEFAULT_CHOICES,
  keepDiagram,
  LARGE_MODEL,
  MAX_KEPT,
  readyDiagram,
  requestFor,
  requestKey,
} from "../src/features/diagrams/session";
import { readRoute, routeHref } from "../src/navigation/fragment";
import { createModelAssembler, modelParts, PART_SIZE } from "../src/worker/diagram-model";
import { sha256 } from "../src/worker/handler";
import { createSupervisor, type WorkerLike } from "../src/worker/supervisor";

const FILES = {
  "src/core/a.ts":
    'import { b } from "./b";\n\nexport function first() {\n  return b();\n}\nexport class Base {}\n',
  "src/core/b.ts":
    'import { first, Base } from "./a";\n\nexport function b() {\n  return first();\n}\nexport class Child extends Base {}\n',
  "src/ui/view.ts": 'import { first } from "../core/a";\nexport const view = () => first();\n',
  "src/ui/view.test.ts":
    'import { view } from "./view";\nexport function check() {\n  view();\n}\n',
};

let project: StoredProject;
let model: ProjectModel;

beforeAll(async () => {
  const opened = await openInput(
    {
      kind: "files",
      origin: { kind: "folder", folderName: "tienda" },
      files: Object.entries(FILES).map(([path, text]) => ({ path, data: new Blob([text]) })),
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
  model = project.model;
});

const params = (changed: Partial<Params> = {}): Params => ({
  kind: "dependencies",
  folder: null,
  symbol: null,
  depth: 2,
  direction: "both",
  ignored: [],
  ...changed,
});

describe("address", () => {
  const folders = () => ["src", "src/core"];

  it("R2: reads back what it writes and leaves the defaults out", () => {
    for (const asked of [
      params(),
      params({ kind: "classes", folder: "src/core" }),
      params({ kind: "calls", symbol: "x y&z=1", depth: 4, direction: "callers" }),
      params({ kind: "architecture" }),
    ]) {
      const href = routeHref(targetFor(asked));
      expect(readParams(readRoute(href), folders)).toEqual(asked);
    }
    expect(routeHref(targetFor(params()))).toBe("#vista=diagramas");
  });

  it("R2: says what it does not know and uses the default", () => {
    const route = readRoute("#vista=diagramas&tipo=x&carpeta=no");
    expect(readParams(route, folders)).toEqual(params({ ignored: ["type", "folder"] }));
    const calls = readRoute("#vista=diagramas&tipo=llamadas&nivel=5&sentido=arriba");
    expect(readParams(calls, folders)).toEqual(
      params({ kind: "calls", ignored: ["depth", "way"] }),
    );
  });

  it("offers the folders that have something to draw", () => {
    expect(foldersOf(model, "dependencies")).toEqual(["src", "src/core", "src/ui"]);
    expect(foldersOf(model, "entities")).toEqual([]);
    expect(foldersOf(model, "calls")).toEqual([]);
  });
});

describe("requests and memory", () => {
  const request = (changed: Partial<Params> = {}) =>
    requestFor(params(changed), DEFAULT_CHOICES) as DiagramRequest;

  it("asks nothing for calls without a function", () => {
    expect(requestFor(params({ kind: "calls" }), DEFAULT_CHOICES)).toBeNull();
  });

  it("tells apart requests by their groups, whatever their order", () => {
    const groups = (entries: [string, "open" | "closed"][]) =>
      requestKey({ ...request(), groups: new Map(entries) } as DiagramRequest);
    expect(groups([["g:a", "open"]])).not.toBe(groups([["g:a", "closed"]]));
    expect(
      groups([
        ["g:a", "open"],
        ["g:b", "open"],
      ]),
    ).toBe(
      groups([
        ["g:b", "open"],
        ["g:a", "open"],
      ]),
    );
  });

  it("keeps a few diagrams per project, dropping the least used", () => {
    const owner = {} as StoredProject;
    const diagram = { graph: {} as never, cycles: [], outcome: null };
    for (let i = 0; i < MAX_KEPT; i += 1) keepDiagram(owner, `${i}`, diagram);
    keepDiagram(owner, "0", diagram);
    keepDiagram(owner, "more", diagram);
    expect(readyDiagram(owner, "0")).not.toBeNull();
    expect(readyDiagram(owner, "1")).toBeNull();
    expect(readyDiagram(owner, "more")).not.toBeNull();
  });

  it("a new history entry keeps the filters, without groups nor the table", () => {
    const owner = {} as StoredProject;
    choose(owner, 0, { tests: true, table: true, groups: new Map([["g:a", "open"]]) });
    expect(choicesOf(owner, 1)).toEqual({ ...DEFAULT_CHOICES, tests: true });
    expect(choicesOf(owner, 0).table).toBe(true);
  });

  it("prepares a small project in the page and a large one in the worker", async () => {
    const ask = vi.fn(async () => ({ status: "done" as const, graph: {} as never, cycles: [] }));
    const small = await buildGraph(model, request(), ask);
    expect(ask).not.toHaveBeenCalled();
    expect(small?.graph).toEqual(buildDiagram(model, request()));
    expect(small?.cycles).toHaveLength(1);

    const relations = Array.from({ length: LARGE_MODEL + 1 }, () => model.relations[0] as never);
    await buildGraph({ ...model, relations }, request(), ask);
    expect(ask).toHaveBeenCalledOnce();
    const failing = async () => ({ status: "failed" as const });
    await expect(buildGraph({ ...model, relations }, request(), failing)).rejects.toThrow();
  });

  it("does not build what is no longer wanted", async () => {
    await expect(buildGraph(model, request(), vi.fn(), () => false)).resolves.toBeNull();
  });
});

describe("model for the worker", () => {
  it("draws the same five graphs from the slim copy", () => {
    const assembler = createModelAssembler();
    for (const part of modelParts(model)) assembler.add(structuredClone(part));
    const origin = model.symbols.find(({ name }) => name === "first")?.id as string;
    for (const asked of [
      params(),
      params({ kind: "classes" }),
      params({ kind: "calls", symbol: origin }),
      params({ kind: "entities" }),
      params({ kind: "architecture" }),
    ]) {
      const request = requestFor(asked, DEFAULT_CHOICES) as DiagramRequest;
      expect(buildDiagram(assembler.model(), request)).toEqual(buildDiagram(model, request));
    }
  });

  it("splits long lists and starts again with each model", () => {
    const symbols = Array.from({ length: PART_SIZE + 1 }, () => model.symbols[0] as never);
    const parts = [...modelParts({ ...model, symbols })];
    expect(parts.filter((part) => "list" in part && part.list === "symbols")).toHaveLength(2);
    const assembler = createModelAssembler();
    for (const part of parts) assembler.add(part);
    for (const part of modelParts(model)) assembler.add(part);
    expect(assembler.model().symbols).toHaveLength(model.symbols.length);
  });
});

class Fake implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  onmessageerror: WorkerLike["onmessageerror"] = null;
  sent: Record<string, unknown>[] = [];
  terminated = false;
  postMessage(request: EngineRequest) {
    this.sent.push(request as unknown as Record<string, unknown>);
  }
  terminate() {
    this.terminated = true;
  }
  emit(event: unknown) {
    this.onmessage?.({ data: event as EngineEvent });
  }
  get asked() {
    return this.sent.filter(({ type }) => type === "diagram");
  }
}

describe("diagrams in the layout worker", () => {
  let workers: Fake[] = [];
  const setup = () =>
    createSupervisor({
      createWorker: () => {
        const created = new Fake();
        workers.push(created);
        return created;
      },
      clock: {
        setTimeout: (callback, ms) => setTimeout(callback, ms),
        clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      },
    });
  const done = (worker: Fake) =>
    worker.emit({ type: "diagram", jobId: worker.asked.at(-1)?.jobId, graph: {}, cycles: [] });
  const request = { kind: "architecture", tests: false } as const;
  const worker = (at: number) => workers[at] as Fake;

  beforeEach(() => {
    workers = [];
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the model once, in parts, and then only the requests", async () => {
    const supervisor = setup();
    const first = supervisor.diagram(model, request, true);
    worker(0).emit({ type: "ready" });
    await vi.advanceTimersByTimeAsync(100);
    expect(worker(0).sent.at(0)).toMatchObject({ type: "diagram-part", first: true });
    expect(worker(0).asked).toHaveLength(1);
    done(worker(0));
    await expect(first).resolves.toMatchObject({ status: "done" });

    const before = worker(0).sent.length;
    void supervisor.diagram(model, request, true);
    expect(worker(0).sent.length).toBe(before + 1);
  });

  it("only the last request is answered", async () => {
    const supervisor = setup();
    const first = supervisor.diagram(model, request, true);
    const second = supervisor.diagram(model, request, true);
    await expect(first).resolves.toEqual({ status: "cancelled" });
    worker(0).emit({ type: "ready" });
    await vi.advanceTimersByTimeAsync(100);
    expect(worker(0).asked).toHaveLength(1);
    done(worker(0));
    await expect(second).resolves.toMatchObject({ status: "done" });
  });

  it("fails if the worker fails or does not answer", async () => {
    const supervisor = setup();
    const broken = supervisor.diagram(model, request, true);
    worker(0).emit({ type: "ready" });
    await vi.advanceTimersByTimeAsync(100);
    worker(0).onerror?.({});
    await expect(broken).resolves.toEqual({ status: "failed" });

    const silent = supervisor.diagram(model, request, true);
    await vi.advanceTimersByTimeAsync(80_000);
    await expect(silent).resolves.toEqual({ status: "failed" });
  });

  it("asks again in the new worker when a stuck layout takes the old one with it", async () => {
    const supervisor = setup();
    supervisor.prepareLayout();
    worker(0).emit({ type: "ready" });
    void supervisor.layout({} as never);
    supervisor.cancelLayout();
    const found = supervisor.diagram(model, request, true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(worker(0).terminated).toBe(true);
    worker(1).emit({ type: "ready" });
    await vi.advanceTimersByTimeAsync(100);
    done(worker(1));
    await expect(found).resolves.toMatchObject({ status: "done" });
  });
});

describe("files and images", () => {
  it("R13: names the file after the project and the diagram, valid in Windows", () => {
    expect(diagramFileName("tienda", "clases", "svg")).toBe("tienda-clases.svg");
    expect(diagramFileName('a/b:c*?"<>|', "clases", "svg")).toBe("a_b_c______-clases.svg");
    expect(diagramFileName("..", "clases", "png")).toBe("proyecto-clases.png");
    expect(diagramFileName("con.x", "clases", "png")).toBe("_con.x-clases.png");
    expect(diagramFileName("ñ".repeat(500), "clases", "mmd")).toHaveLength(111);
  });

  it("R11: doubles the PNG while it fits, and says when it does not", () => {
    expect(pngSize(100, 50)).toEqual({ scale: 2, width: 200, height: 100, reduced: false });
    for (const [width, height] of [
      [29_000, 500],
      [500, 29_000],
      [9000, 9000],
    ] as const) {
      const found = pngSize(width, height);
      expect(found.reduced).toBe(true);
      expect(Math.max(found.width, found.height)).toBeLessThanOrEqual(MAX_SIDE);
      expect(found.width * found.height).toBeLessThanOrEqual(MAX_PIXELS);
    }
  });
});

describe("functions, cycles and empty diagrams", () => {
  it("R4: proposes the functions with most relations, without the tests", async () => {
    const found = await loadFunctions(project, false);
    expect(found.top[0]?.name).toBe("first");
    expect(found.top.map(({ name }) => name)).not.toContain("check");
    expect(found.index.search("view")[0]?.name).toBe("view");
    const all = await loadFunctions(project, true);
    expect(all.index.search("check")[0]?.name).toBe("check");
  });

  it("R8: highlights the folder that hides a module of the cycle", () => {
    const cycle = model.modules.filter(({ path }) => path.startsWith("src/core")).map((m) => m.id);
    const closed = buildDiagram(model, {
      ...(requestFor(params(), DEFAULT_CHOICES) as Extract<
        DiagramRequest,
        { kind: "dependencies" }
      >),
      groups: new Map([["g:src/core", "closed"]]),
    });
    expect([...boxesOfCycle(closed, model, cycle)]).toEqual(["g:src/core"]);
  });

  it("R14: says what is missing and offers to remove the filter", () => {
    expect(emptyOf(model, params({ kind: "entities" }), DEFAULT_CHOICES).text).toBe(
      "No hay Prisma ni SQL.",
    );
    const old = { ...model, files: [{ path: "a.sql", role: "schema" }] } as never;
    expect(emptyOf(old, params({ kind: "entities" }), DEFAULT_CHOICES).text).toContain(
      "vuelve a analizarlo",
    );
    expect(emptyOf(model, params({ folder: "src" }), DEFAULT_CHOICES).actions).toContainEqual(
      expect.objectContaining({ params: { folder: null } }),
    );
  });
});
