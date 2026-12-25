/** Límites de la pantalla de diagramas (2.9): reglas generales y carreras, sin pintar. */
import {
  analyzeProject,
  buildDiagram,
  createCodeParser,
  cyclesOf,
  type DiagramRequest,
  type EngineEvent,
  type EngineRequest,
  languageAdapters,
  openInput,
  type ProjectModel,
  type StoredProject,
} from "@glosa/engine";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { diagramFileName } from "../src/features/diagrams/file-name";
import { loadFunctions } from "../src/features/diagrams/functions";
import { KINDS, readParams, targetFor } from "../src/features/diagrams/params";
import { MAX_PIXELS, MAX_SIDE, pngSize } from "../src/features/diagrams/png";
import { readRoute, routeHref } from "../src/navigation/fragment";
import { createModelAssembler, modelParts } from "../src/worker/diagram-model";
import { createHandler, sha256 } from "../src/worker/handler";
import { createSupervisor, type WorkerLike } from "../src/worker/supervisor";

// ---------- modelos arbitrarios ----------

const PATHS = [
  "a.ts",
  "src/a.ts",
  "src/core/b.ts",
  "src/core/c.ts",
  "src/ui/d.ts",
  "src/ui/d.test.ts",
  "tests/e.ts",
  "examples/f.ts",
  "__proto__/constructor.ts",
  "toString.ts",
  "ñ ü/日本.ts",
  "api/package.json",
  "web/package.json",
];
const NAMES = ["a", "b", "__proto__", "toString", "constructor", "ñ", "x y&z=1", ""];
const KIND = [
  "class",
  "interface",
  "function",
  "method",
  "constructor",
  "property",
  "enum",
  "enum-member",
  "namespace",
] as const;
const span = (at: number) => ({
  startLine: 1,
  startColumn: 0,
  endLine: 1,
  endColumn: 1,
  startOffset: at,
  endOffset: at + 1,
});

const rawModel = fc.record({
  /** Con `many`, pasa de 150 cajas y hay que agrupar. */
  modules: fc.oneof(
    fc.uniqueArray(fc.constantFrom(...PATHS), { maxLength: PATHS.length }),
    fc
      .integer({ min: 140, max: 190 })
      .map((count) => Array.from({ length: count }, (_, i) => `d${i % 9}/s${i % 3}/m${i}.ts`)),
  ),
  testMask: fc.array(fc.boolean(), { maxLength: 20 }),
  symbols: fc.array(
    fc.record({
      module: fc.nat(200),
      parent: fc.option(fc.nat(30), { nil: null }),
      kind: fc.constantFrom(...KIND),
      name: fc.constantFrom(...NAMES),
      visibility: fc.constantFrom("public", "private" as const),
      isStatic: fc.boolean(),
      at: fc.nat(50),
    }),
    { maxLength: 30 },
  ),
  relations: fc.array(
    fc.record({
      kind: fc.constantFrom("imports", "calls", "instantiates", "extends", "implements" as const),
      from: fc.nat(1000),
      to: fc.nat(1000),
      confidence: fc.constantFrom("exact", "inferred", "ambiguous" as const),
      external: fc.boolean(),
    }),
    { maxLength: 60 },
  ),
  tables: fc.array(
    fc.record({ at: fc.nat(200), name: fc.constantFrom(...NAMES), to: fc.constantFrom(...NAMES) }),
    { maxLength: 6 },
  ),
  services: fc.array(fc.constantFrom("db", "web", "__proto__"), { maxLength: 4 }),
});

type Raw = typeof rawModel extends fc.Arbitrary<infer T> ? T : never;

function toModel(raw: Raw): ProjectModel {
  const modules = raw.modules.map((path) => ({
    id: `m:${path}`,
    path,
    language: "typescript",
    name: path.slice(path.lastIndexOf("/") + 1),
    namespace: null,
    doc: { summary: "no viaja" },
    symbolIds: [],
    exports: [],
    lineCount: 3,
  }));
  const moduleAt = (at: number) => modules[at % Math.max(1, modules.length)];
  const symbols = modules.length
    ? raw.symbols.map((one, i) => ({
        id: `s${i}`,
        moduleId: moduleAt(one.module)?.id as string,
        parentId: one.parent === null || one.parent >= i ? null : `s${one.parent}`,
        kind: one.kind,
        name: one.name,
        qualifiedName: one.parent === null ? one.name : `C.${one.name}`,
        language: "typescript",
        visibility: one.visibility,
        exported: true,
        modifiers: one.isStatic ? ["static"] : [],
        decorators: [],
        signature: `${one.name}(): void`,
        typeParameters: [],
        callable: null,
        valueType: null,
        doc: null,
        span: span(one.at),
        nameSpan: span(one.at),
        bodyHash: "h",
      }))
    : [];
  const ids = [...modules.map(({ id }) => id), ...symbols.map(({ id }) => id)];
  const relations = ids.length
    ? raw.relations.map((one) => {
        const to = ids[one.to % ids.length] as string;
        const from =
          one.kind === "imports"
            ? (moduleAt(one.from)?.id ?? "")
            : (ids[one.from % ids.length] as string);
        const target = one.external
          ? { kind: "external", name: "left-pad/x", packageName: null }
          : to.startsWith("m:")
            ? { kind: "module", id: to }
            : { kind: "symbol", id: to };
        return {
          kind: one.kind,
          from,
          targets: [target],
          confidence: one.confidence,
          at: { path: "a.ts", span: span(0) },
        };
      })
    : [];
  const files = raw.modules.map((path, i) => ({
    path,
    size: 1,
    hash: "h",
    language: "typescript",
    role: path.endsWith("package.json") ? "manifest" : "source",
    isTest: raw.testMask[i % 20] ?? false,
    status: { kind: "analyzed" },
  }));
  const entities = raw.tables.map((one, i) => ({
    name: one.name,
    source: "prisma",
    fields: [{ name: "id", type: "Int", nullable: false, primaryKey: true, unique: true }],
    relations: [
      { toEntity: one.to, fromFields: ["id"], toFields: ["id"], cardinality: "one-to-many" },
    ],
    at: { path: moduleAt(one.at)?.path ?? "s.prisma", span: span(i) },
  }));
  const endpoints = raw.tables.map((one) => ({
    method: "GET",
    path: "/x",
    rawPath: "/x",
    framework: "x",
    handlerId: null,
    confidence: "exact",
    at: { path: moduleAt(one.at + 1)?.path ?? "a.ts", span: span(0) },
  }));
  const docker = raw.services.length
    ? {
        status: "found",
        items: raw.services.map((name) => ({
          value: { kind: "service", name },
          sources: [{ path: "docker-compose.yml", span: span(0) }],
          conflict: false,
        })),
      }
    : { status: "missing", lookedIn: [] };
  return {
    name: "p",
    modules,
    symbols,
    relations,
    files,
    endpoints,
    entities,
    facts: { docker },
  } as unknown as ProjectModel;
}

const rawRequest = fc.record({
  kind: fc.constantFrom(...KINDS.map(({ kind }) => kind)),
  tests: fc.boolean(),
  external: fc.boolean(),
  related: fc.boolean(),
  possible: fc.boolean(),
  folder: fc.constantFrom(null, "src", "src/core", "d1", "d1/s1", "__proto__"),
  depth: fc.constantFrom(1, 2, 3, 4 as const),
  direction: fc.constantFrom("callees", "callers", "both" as const),
  from: fc.nat(100),
  groups: fc.array(fc.tuple(fc.nat(20), fc.constantFrom("open", "closed" as const)), {
    maxLength: 4,
  }),
});
type RawRequest = typeof rawRequest extends fc.Arbitrary<infer T> ? T : never;

function toRequest(model: ProjectModel, raw: RawRequest): DiagramRequest {
  const callable = model.symbols.filter(({ kind }) =>
    ["function", "method", "constructor"].includes(kind),
  );
  const make = (groups: ReadonlyMap<string, "open" | "closed">): DiagramRequest => {
    const { kind, tests, folder, external, related, possible, depth, direction } = raw;
    if (kind === "dependencies") return { kind, tests, folder, external, groups };
    if (kind === "classes") return { kind, tests, folder, related, groups };
    if (kind === "entities") return { kind, tests, folder, groups };
    if (kind === "architecture") return { kind, tests };
    const from = callable[raw.from % Math.max(1, callable.length)]?.id ?? "nada";
    return { kind, tests, from, depth, direction, possible, groups };
  };
  const shown = buildDiagram(model, make(new Map())).groups;
  return make(
    new Map(
      shown.length ? raw.groups.map(([at, how]) => [shown[at % shown.length]?.id ?? "", how]) : [],
    ),
  );
}

describe("modelo recortado", () => {
  it("same graph and cycles from the copy in the worker, also after another project", async () => {
    // Uno solo para todos, como en el worker: el modelo anterior no puede quedarse.
    const assembler = createModelAssembler();
    await fc.assert(
      fc.asyncProperty(rawModel, rawRequest, async (raw, asked) => {
        const model = toModel(raw);
        for (const part of modelParts(model)) assembler.add(structuredClone(part));
        const request = toRequest(model, asked);
        const copy = assembler.model();
        expect(buildDiagram(copy, structuredClone(request))).toEqual(buildDiagram(model, request));
        expect(cyclesOf(copy, request.tests)).toEqual(cyclesOf(model, request.tests));
      }),
      { numRuns: 400 },
    );
  }, 60_000);
});

// ---------- el supervisor con el worker de verdad detrás ----------

const later = () => new Promise((resolve) => setTimeout(resolve));

function realWorker(): WorkerLike {
  let dead = false;
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message: EngineRequest) {
      const copy = structuredClone(message);
      setTimeout(() => !dead && void handle(copy));
    },
    terminate() {
      dead = true;
    },
  };
  const send = (data: unknown) =>
    setTimeout(() => !dead && worker.onmessage?.({ data: data as EngineEvent }));
  const handle = createHandler({
    parser: {} as never,
    post: (event) => send(structuredClone(event)),
    now: () => 0,
    hash: sha256,
  });
  send({ type: "ready" });
  return worker;
}

describe("carreras en el worker", () => {
  it("only the last request answers, and always with its own project", async () => {
    await fc.assert(
      fc.asyncProperty(
        rawModel,
        rawModel,
        fc.array(
          fc.record({
            model: fc.nat(1),
            asked: rawRequest,
            wait: fc.nat(12),
            cancel: fc.boolean(),
            layout: fc.boolean(),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        async (first, second, steps) => {
          const models = [toModel(first), toModel(second)];
          const supervisor = createSupervisor({
            createWorker: realWorker,
            clock: {
              setTimeout: (callback, ms) => setTimeout(callback, ms),
              clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
            },
          });
          const found: Promise<void>[] = [];
          for (const [i, step] of steps.entries()) {
            const model = models[step.model] as ProjectModel;
            const request = toRequest(model, step.asked);
            if (step.layout) {
              void supervisor.layout(buildDiagram(model, request));
              supervisor.cancelLayout();
            }
            const last = i === steps.length - 1;
            found.push(
              supervisor.diagram(model, request, true).then((outcome) => {
                if (last) expect(outcome.status).toBe("done");
                if (outcome.status === "done") {
                  expect(outcome.graph).toEqual(buildDiagram(model, request));
                } else expect(outcome.status).toBe("cancelled");
              }),
            );
            for (let w = 0; w < step.wait; w += 1) await later();
            if (step.cancel && !last) supervisor.cancelDiagram();
          }
          await Promise.all(found);
        },
      ),
      { numRuns: 60 },
    );
  }, 90_000);
});

describe("reglas generales", () => {
  it("R11: the PNG never passes its limits and keeps the shape", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 5_000_000 }),
        fc.integer({ min: 1, max: 5_000_000 }),
        async (width, height) => {
          const found = pngSize(width, height);
          expect(found.width).toBeGreaterThanOrEqual(1);
          expect(found.height).toBeGreaterThanOrEqual(1);
          expect(found.width).toBeLessThanOrEqual(MAX_SIDE);
          expect(found.height).toBeLessThanOrEqual(MAX_SIDE);
          expect(found.width * found.height).toBeLessThanOrEqual(MAX_PIXELS);
          expect(found.reduced).toBe(found.scale < 2);
          expect(Math.abs(found.width - width * found.scale)).toBeLessThanOrEqual(1);
        },
      ),
      { numRuns: 2000 },
    );
  });

  it("R13: any project name gives a file name Windows accepts", async () => {
    const piece = fc.oneof(
      fc.string({ unit: "binary", maxLength: 8 }),
      fc.constantFrom("con", "NUL", "com1", "lpt¹", ".", " ", "..", "<>:|?*\\/", "‮", "😀"),
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(piece, { maxLength: 60 }),
        fc.constantFrom(...KINDS.map(({ slug }) => slug)),
        fc.constantFrom("svg", "png", "mmd"),
        async (pieces, slug, extension) => {
          const file = diagramFileName(pieces.join(""), slug, extension);
          expect(file.endsWith(`-${slug}.${extension}`)).toBe(true);
          expect(file).not.toMatch(/[<>:"/\\|?*]|\p{Cc}|\p{Cs}/u);
          expect(file).not.toMatch(/^[.\s]/);
          expect(file).not.toMatch(/^(con|prn|aux|nul|com\d|lpt\d) *\./i);
          expect(file.length).toBeLessThanOrEqual(255);
        },
      ),
      { numRuns: 2000 },
    );
  });

  it("R2: no fragment throws, and what is read back can be written and read the same", async () => {
    const value = fc.oneof(
      fc.string({ maxLength: 12 }),
      fc.constantFrom(
        "",
        "__proto__",
        "constructor",
        "%",
        "%E0%A4%A",
        "%00",
        "llamadas",
        "clases",
        "src",
        "4",
        "04",
        "llama",
        "x".repeat(9000),
      ),
    );
    const part = fc.tuple(
      fc.constantFrom("tipo", "carpeta", "simbolo", "nivel", "sentido", "modulo", "linea"),
      value,
      fc.boolean(),
    );
    const folders = () => ["src", "src/core"];
    await fc.assert(
      fc.asyncProperty(fc.array(part, { maxLength: 8 }), async (parts) => {
        const written = parts.map(([key, text, raw]) => {
          const safe = raw ? text : new URLSearchParams({ v: text }).toString().slice(2);
          return `${key}=${safe}`;
        });
        const params = readParams(readRoute(`#vista=diagramas&${written.join("&")}`), folders);
        expect(KINDS.map(({ kind }) => kind)).toContain(params.kind);
        expect([1, 2, 3, 4]).toContain(params.depth);
        expect(["both", "callees", "callers"]).toContain(params.direction);
        expect([null, ...folders()]).toContain(params.folder);
        const href = routeHref(targetFor(params));
        // Lo que Glosa escribe no puede pasar de lo que acepta leer.
        fc.pre(href.length <= 8000);
        expect(readParams(readRoute(href), folders)).toEqual({ ...params, ignored: [] });
      }),
      { numRuns: 1000 },
    );
  });
});

describe("buscador de función", () => {
  it("R4: offers both a static and an instance method with the same name", async () => {
    const code =
      "export class A {\n  static run() {\n    return 1;\n  }\n  run() {\n    return A.run();\n  }\n}\n";
    const opened = await openInput(
      {
        kind: "files",
        origin: { kind: "folder", folderName: "p" },
        files: [{ path: "a.ts", data: new Blob([code]) }],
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
    const project: StoredProject = result.project;
    const methods = project.model.symbols.filter(({ name }) => name === "run");
    expect(methods).toHaveLength(2);
    // El diagrama las trata como dos cajas distintas.
    const graph = buildDiagram(project.model, {
      kind: "calls",
      from: methods[1]?.id as string,
      depth: 1,
      direction: "both",
      possible: true,
      tests: false,
      groups: new Map(),
    });
    expect(graph.nodes).toHaveLength(2);
    // Y el buscador tiene que dejar elegir cualquiera de las dos.
    const found = await loadFunctions(project, false);
    expect(found.index.search("run").map(({ target }) => target.symbol)).toHaveLength(2);
  });
});
