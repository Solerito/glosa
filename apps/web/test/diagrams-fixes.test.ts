/** Las correcciones de la revisión de la 2.9 que no pintan: vacíos, archivos, PNG y worker. */
import {
  analyzeProject,
  buildDiagram,
  createCodeParser,
  cyclesOf,
  type DiagramRequest,
  type EngineEvent,
  type EngineRequest,
  languageAdapters,
  layoutDiagram,
  openInput,
  type ProjectModel,
  renderSvg,
  type StoredProject,
} from "@glosa/engine";
import { Window } from "happy-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { centreView, unionOf } from "../src/features/diagrams/canvas/view";
import { bareOf, emptyOf } from "../src/features/diagrams/empty";
import { loadFunctions } from "../src/features/diagrams/functions";
import type { Params } from "../src/features/diagrams/params";
import { unpaintable } from "../src/features/diagrams/png";
import {
  type Choices,
  DEFAULT_CHOICES,
  keepDiagram,
  MAX_KEPT,
  readyDiagram,
  requestFor,
} from "../src/features/diagrams/session";
import { createProjectStore } from "../src/project/store";
import { createModelAssembler, modelParts } from "../src/worker/diagram-model";
import { createHandler, sha256 } from "../src/worker/handler";
import { createSupervisor, type Supervisor, type WorkerLike } from "../src/worker/supervisor";

async function analyze(files: Record<string, string>): Promise<ProjectModel> {
  const opened = await openInput(
    {
      kind: "files",
      origin: { kind: "folder", folderName: "tienda" },
      files: Object.entries(files).map(([path, text]) => ({ path, data: new Blob([text]) })),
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
  return result.project.model;
}

const params = (changed: Partial<Params> = {}): Params => ({
  kind: "dependencies",
  folder: null,
  symbol: null,
  depth: 2,
  direction: "both",
  ignored: [],
  ...changed,
});
const chosen = (changed: Partial<Choices> = {}): Choices => ({ ...DEFAULT_CHOICES, ...changed });
const graphOf = (model: ProjectModel, asked: Params, choices = chosen()) =>
  buildDiagram(model, requestFor(asked, choices) as DiagramRequest);
const idOf = (model: ProjectModel, name: string) =>
  model.symbols.find((symbol) => symbol.qualifiedName === name)?.id as string;
const labels = (actions: { label: string }[] | undefined) => actions?.map(({ label }) => label);

/** Con los cinco diagramas: tablas, Docker, dos manifiestos, sobrecargas y estáticos. */
const RICH = {
  "docker-compose.yml": "services:\n  db:\n    image: postgres\n",
  "api/package.json": '{ "name": "api" }\n',
  "api/prisma/schema.prisma":
    "model User {\n  id Int @id\n  orders Order[]\n}\n\nmodel Order {\n  id Int @id\n  userId Int\n  user User @relation(fields: [userId], references: [id])\n}\n",
  "api/src/store.ts":
    "export interface Store {\n  save(): unknown;\n}\nexport class Repo implements Store {\n  static make() {\n    return new Repo();\n  }\n  make() {\n    return Repo.make();\n  }\n  save(): void;\n  save(id: string): void;\n  save(id?: string) {\n    return this.make();\n  }\n}\n",
  "web/package.json": '{ "name": "web" }\n',
  "web/src/app.ts":
    'import { Repo } from "../../api/src/store";\nimport "left-pad";\nexport class Page extends Repo {}\nexport function start() {\n  return Repo.make();\n}\n',
};

/** Cada filtro tiene algo que tapar. */
const FILTERED = {
  "src/core/a.ts":
    'import { out } from "../out";\n\nexport function lone() {}\nexport function caller() {\n  return out();\n}\nexport class Alone {}\n',
  "src/out.ts":
    "export function out() {\n  return 1;\n}\nexport class Base {}\nexport function tested() {}\n",
  "src/out.test.ts":
    'import { tested, Base } from "./out";\nclass Fake extends Base {}\nexport function check() {\n  tested();\n}\n',
  "lib/x.ts": 'import "./y";\nexport const x = 1;\n',
  "lib/y.ts": 'import "./x";\nexport const y = 1;\n',
  "only/one.test.ts": "export class Hidden {}\nexport function hidden() {}\n",
};

let rich: ProjectModel;
let filtered: ProjectModel;

beforeAll(async () => {
  [rich, filtered] = await Promise.all([analyze(RICH), analyze(FILTERED)]);
});

describe("empty diagrams say only what has been looked at", () => {
  it("R8: a folder that imports from outside does not say that nobody imports", () => {
    const asked = params({ folder: "src/core" });
    const found = bareOf(filtered, asked, chosen(), graphOf(filtered, asked));
    expect(found?.text).toBe("Ningún archivo de esta carpeta importa otro de ella.");
    expect(found?.note).toBeUndefined();
    expect(labels(found?.actions)).toEqual(["Quitar la carpeta"]);
  });

  it("R14: a direction only speaks of that direction, and offers the other", () => {
    const lone = (direction: Params["direction"]) => {
      const asked = params({ kind: "calls", symbol: idOf(filtered, "caller"), direction });
      return bareOf(filtered, asked, chosen(), graphOf(filtered, asked));
    };
    // `caller` llama a `out` y nadie la llama.
    expect(lone("callers")?.text).toBe(
      "No se ha visto ninguna llamada directa hacia ella, con estos filtros.",
    );
    expect(labels(lone("callers")?.actions)).toEqual(["Ver las dos direcciones"]);
    const out = params({ kind: "calls", symbol: idOf(filtered, "out"), direction: "callees" });
    const found = bareOf(filtered, out, chosen(), graphOf(filtered, out));
    expect(found?.text).toBe(
      "No se ha visto que llame directamente a nada del proyecto, con estos filtros.",
    );
  });

  it("R14: offers only the filters that hide something", () => {
    const asked = params({ kind: "calls", symbol: idOf(filtered, "lone") });
    const off = chosen({ possible: false });
    const found = bareOf(filtered, asked, off, graphOf(filtered, asked, off));
    expect(found?.actions).toEqual([]);
    const tested = params({ kind: "calls", symbol: idOf(filtered, "tested") });
    const hidden = bareOf(filtered, tested, chosen(), graphOf(filtered, tested));
    expect(labels(hidden?.actions)).toEqual(["Incluir archivos de prueba"]);
  });

  it("R14: the classes are in tests, not the whole project or folder", () => {
    const folder = emptyOf(filtered, params({ kind: "classes", folder: "only" }), chosen());
    expect(folder.text).toBe(
      "Las clases, interfaces, registros, estructuras y enumeraciones de esta carpeta están en archivos de prueba, y ahora no salen.",
    );
    expect(labels(folder.actions)).toEqual(["Incluir archivos de prueba", "Quitar la carpeta"]);
    const none = emptyOf(filtered, params({ kind: "classes", folder: "lib" }), chosen());
    expect(none.text).toContain("En esta carpeta no hay clases");
  });

  it("R14: related classes hidden by the tests are said and can be included", () => {
    const hidden = emptyOf(filtered, params({ kind: "classes" }), chosen({ related: true }));
    expect(hidden.text).toBe("Ninguna clase hereda ni implementa otra.");
    expect(hidden.note).toBe("Las pruebas no se han mirado.");
    expect(labels(hidden.actions)).toEqual([
      "Enseñar todas las clases",
      "Incluir archivos de prueba",
    ]);
    const inside = params({ kind: "classes", folder: "src/core" });
    const own = emptyOf(filtered, inside, chosen({ related: true }));
    expect(own.text).toBe("Ninguna clase de esta carpeta hereda ni implementa otra de ella.");
    expect(own.note).toBeUndefined();
    expect(labels(own.actions)).toEqual(["Enseñar todas las clases", "Quitar la carpeta"]);
  });

  it("R14: a folder with only tests says so", () => {
    const found = emptyOf(filtered, params({ folder: "only" }), chosen());
    expect(found.text).toBe("En esta carpeta solo hay archivos de prueba, y ahora no salen.");
    expect(labels(found.actions)).toEqual(["Incluir archivos de prueba", "Quitar la carpeta"]);
  });
});

describe("functions", () => {
  it("counts what is hidden in tests and tells static methods apart", async () => {
    const found = await loadFunctions({ model: filtered } as StoredProject, false);
    expect(found.hidden).toBe(2);
    expect(found.top.map(({ name }) => name)).not.toContain("tested");
    const all = await loadFunctions({ model: rich } as StoredProject, false);
    const made = all.index.search("make");
    expect(made).toHaveLength(2);
    expect(made.filter(({ id }) => all.statics.has(id))).toHaveLength(1);
    // Las sobrecargas siguen siendo una.
    expect(all.index.search("save").filter(({ name }) => name === "Repo.save")).toHaveLength(1);
  });
});

describe("memory", () => {
  it("drops the diagram that has not been used for longest, also by reading", () => {
    const owner = {} as StoredProject;
    const diagram = { graph: {} as never, cycles: [], outcome: null };
    for (let i = 0; i < MAX_KEPT; i += 1) keepDiagram(owner, `${i}`, diagram);
    readyDiagram(owner, "0");
    keepDiagram(owner, "more", diagram);
    expect(readyDiagram(owner, "0")).not.toBeNull();
    expect(readyDiagram(owner, "1")).toBeNull();
  });
});

describe("model for the worker", () => {
  const assembled = (model: ProjectModel) => {
    const assembler = createModelAssembler();
    for (const part of modelParts(model)) assembler.add(structuredClone(part));
    return assembler;
  };

  it("draws the same five graphs with tables, Docker, manifests, overloads and statics", () => {
    const copy = assembled(rich).model();
    const requests = [
      params(),
      params({ kind: "classes" }),
      params({ kind: "calls", symbol: idOf(rich, "start"), depth: 4 }),
      params({ kind: "entities" }),
      params({ kind: "architecture" }),
    ].map((asked) => requestFor(asked, chosen({ external: true })) as DiagramRequest);
    for (const request of requests) {
      const graph = buildDiagram(rich, request);
      expect(graph.nodes.length).toBeGreaterThan(1);
      expect(buildDiagram(copy, request)).toEqual(graph);
    }
    expect(cyclesOf(copy, false)).toEqual(cyclesOf(rich, false));
  });

  it("forgets the model when asked to", () => {
    const assembler = assembled(rich);
    assembler.clear();
    expect(assembler.model().modules).toBeUndefined();
  });
});

class Fake implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  onmessageerror: WorkerLike["onmessageerror"] = null;
  sent: { type: string; jobId?: string }[] = [];
  terminated = false;
  postMessage(request: EngineRequest) {
    this.sent.push(request as { type: string; jobId?: string });
  }
  terminate() {
    this.terminated = true;
  }
  emit(event: unknown) {
    this.onmessage?.({ data: event as EngineEvent });
  }
  of(type: string) {
    return this.sent.filter((one) => one.type === type);
  }
}

describe("supervisor", () => {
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
  const worker = (at: number) => workers[at] as Fake;
  const request = { kind: "architecture", tests: false } as const;
  const tick = () => vi.advanceTimersByTimeAsync(100);
  const done = (one: Fake) =>
    one.emit({ type: "diagram", jobId: one.of("diagram").at(-1)?.jobId, graph: {}, cycles: [] });

  beforeEach(() => {
    workers = [];
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("releases the model, and sends it again if asked again", async () => {
    const supervisor = setup();
    void supervisor.diagram(rich, request, true);
    worker(0).emit({ type: "ready" });
    await tick();
    done(worker(0));
    const parts = worker(0).of("diagram-part").length;
    supervisor.forgetDiagram();
    expect(worker(0).sent.at(-1)).toEqual({ type: "diagram-forget" });
    void supervisor.diagram(rich, request, true);
    await tick();
    expect(worker(0).of("diagram-part")).toHaveLength(parts * 2);
  });

  it("stops sending a model that has been released half way", async () => {
    const supervisor = setup();
    const pending = supervisor.diagram(rich, request, true);
    worker(0).emit({ type: "ready" });
    supervisor.forgetDiagram();
    await expect(pending).resolves.toEqual({ status: "cancelled" });
    const sent = worker(0).sent.length;
    await tick();
    expect(worker(0).sent).toHaveLength(sent);
  });

  it("does not take the model for loaded after a part fails", async () => {
    const supervisor = setup();
    const broken = supervisor.diagram(rich, request, true);
    worker(0).emit({ type: "ready" });
    await tick();
    worker(0).emit({ type: "failure", jobId: "diagram:part", code: "internal", params: {} });
    await expect(broken).resolves.toEqual({ status: "failed" });
    expect(worker(0).terminated).toBe(true);
    void supervisor.diagram(rich, request, true);
    worker(1).emit({ type: "ready" });
    await tick();
    expect(worker(1).of("diagram-part").length).toBeGreaterThan(0);
  });

  it("counts the 5 s of a layout once the graph ahead of it is done", async () => {
    const supervisor = setup();
    void supervisor.diagram(rich, request, true);
    worker(0).emit({ type: "ready" });
    await tick();
    supervisor.cancelDiagram();
    let found: unknown = null;
    void supervisor.layout({} as never).then((outcome) => {
      found = outcome;
    });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(found).toBeNull();
    done(worker(0));
    await vi.advanceTimersByTimeAsync(5100);
    expect(found).toEqual({ status: "failed", code: "layout-timeout" });
  });
});

describe("centring a cycle", () => {
  const size = { width: 400, height: 300 };
  const boxes = [
    { x: 0, y: 0, width: 100, height: 40 },
    { x: 900, y: 500, width: 100, height: 40 },
  ];

  it("puts the whole set in the middle, zooming out only if needed", () => {
    const whole = unionOf(boxes);
    expect(whole).toEqual({ x: 0, y: 0, width: 1000, height: 540 });
    const far = centreView({ k: 1, x: 0, y: 0 }, whole, size);
    expect(far.k).toBeCloseTo(376 / 1000);
    expect(far.x + 500 * far.k).toBeCloseTo(200);
    expect(far.y + 270 * far.k).toBeCloseTo(150);
    const near = centreView({ k: 1, x: 0, y: 0 }, boxes[1] as (typeof boxes)[number], size);
    expect(near).toEqual({ k: 1, x: 200 - 950, y: 150 - 520 });
  });
});

describe("PNG: only what is known gets painted", () => {
  const parse = (svg: string) =>
    new new Window().DOMParser().parseFromString(svg, "image/svg+xml")
      .documentElement as unknown as Element;

  it("knows everything the five diagrams write", () => {
    for (const asked of [
      params(),
      params({ kind: "classes" }),
      params({ kind: "calls", symbol: idOf(rich, "start"), depth: 4 }),
      params({ kind: "entities" }),
      params({ kind: "architecture" }),
    ]) {
      const graph = graphOf(rich, asked, chosen({ external: true }));
      const layout = layoutDiagram(graph);
      if (!("nodes" in layout)) throw new Error("layout");
      for (const theme of ["light", "dark"] as const) {
        const root = parse(renderSvg(graph, layout, { theme, title: "a & <b>" }));
        expect(root.querySelectorAll("rect").length).toBeGreaterThan(2);
        expect(unpaintable(root)).toBeNull();
      }
    }
  });

  it("names what it does not know", () => {
    const svg = (inside: string) =>
      parse(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1">${inside}</svg>`);
    expect(unpaintable(svg("<g><circle r='1'/></g>"))).toBe("circle");
    expect(unpaintable(svg("<rect transform='scale(2)'/>"))).toBe("rect transform");
    expect(unpaintable(svg("<text font-weight='900'>a</text>"))).toBe("text font-weight=900");
    expect(unpaintable(svg("<svg x='1' y='1' width='2' height='2' viewBox='0 0 2 2'/>"))).toBe(
      "svg viewBox=0 0 2 2",
    );
  });
});

describe("handler", () => {
  it("answers a diagram and forgets the model", async () => {
    const events: unknown[] = [];
    const handle = createHandler({
      parser: {} as never,
      post: (event) => events.push(event),
      now: () => 0,
      hash: sha256,
    });
    for (const part of modelParts(rich)) await handle(part);
    const ask = { type: "diagram", jobId: "diagram:1", cycles: false } as const;
    await handle({ ...ask, request: { kind: "architecture", tests: false } });
    expect(events.at(-1)).toMatchObject({ type: "diagram", jobId: "diagram:1" });
    await handle({ type: "diagram-forget" });
    await handle({ ...ask, request: { kind: "architecture", tests: false } });
    expect(events.at(-1)).toMatchObject({ type: "failure", jobId: "diagram:1" });
  });
});

describe("store", () => {
  it("releases the model in the worker when the project goes away", async () => {
    const forgetDiagram = vi.fn();
    const supervisor = {
      diagram: async () => ({ status: "cancelled" as const }),
      forgetDiagram,
      cancel: () => {},
      open: () => new Promise(() => {}),
    };
    const store = createProjectStore(() => supervisor as unknown as Supervisor);
    await store.diagram(rich, { kind: "architecture", tests: false }, false);
    expect(forgetDiagram).not.toHaveBeenCalled();
    void store.open("folder", async () => ({}) as never);
    expect(forgetDiagram).toHaveBeenCalledTimes(1);
  });
});
