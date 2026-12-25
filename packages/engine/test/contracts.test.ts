// R3: los mensajes con el worker se pueden clonar. Los tipos se comprueban en
// `contract.types.ts`.
import { describe, expect, it } from "vitest";
import type {
  BinarySource,
  DocDraft,
  Endpoint,
  EngineEvent,
  EngineRequest,
  EngineResult,
  FileExtraction,
  ModuleNode,
  ProjectInput,
  ProjectOrigin,
  Span,
  SymbolNode,
} from "../src";
import { sampleProject } from "./sample-project";

const span: Span = {
  startLine: 1,
  startColumn: 0,
  endLine: 1,
  endColumn: 1,
  startOffset: 0,
  endOffset: 1,
};
const bytes = new Uint8Array([1, 2, 3]);
const blob: BinarySource = new Blob([bytes]);
const origin: ProjectOrigin = { kind: "sample" };
const stored = sampleProject();
const draft: DocDraft = {
  summary: "s",
  params: [{ name: "a", text: "t" }],
  returns: null,
  throws: [{ type: "Error", text: "t" }],
};
const zip: ProjectInput = { kind: "zip", origin, data: blob };
const loose: ProjectInput = {
  kind: "files",
  origin,
  files: [{ path: "a.ts", data: blob }],
  omittedFolders: [{ path: "node_modules", reason: "dependency" }],
};

// Los `Record` obligan a tener un mensaje de cada tipo.
const requests: Record<EngineRequest["type"], EngineRequest> = {
  inventory: { type: "inventory", jobId: "1", input: loose },
  open: { type: "open", jobId: "1", stored },
  analyze: {
    type: "analyze",
    jobId: "1",
    input: zip,
    overrides: [{ path: "a.ts", include: false }],
    avoid: { files: [{ path: "b.ts", reason: "crashed" }], grammars: ["tsx"] },
  },
  highlight: { type: "highlight", jobId: "1", path: "a.ts" },
  layout: {
    type: "layout",
    jobId: "1",
    graph: {
      kind: "calls",
      nodes: [
        {
          id: "n",
          label: "n",
          rows: ["a"],
          groupId: "g",
          ref: "m:a.ts",
          weight: 1,
          type: "module",
          path: "a.ts",
        },
      ],
      groups: [{ id: "g", label: "g", collapsed: false }],
      edges: [
        {
          id: "e",
          from: "n",
          to: "n",
          kind: "calls",
          confidence: "exact",
          inCycle: true,
          weight: 2,
          label: null,
        },
      ],
      omitted: { nodes: 0, edges: 0 },
    },
  },
  patch: { type: "patch", jobId: "1", drafts: [{ symbolId: "s:a.ts#f~0", doc: draft }] },
  export: {
    type: "export",
    jobId: "1",
    options: { format: "markdown", include: { reference: true, diagrams: false }, readme: null },
  },
};

const results: Record<EngineResult["kind"], EngineResult> = {
  inventory: {
    kind: "inventory",
    inventory: {
      name: "a",
      origin,
      files: [
        {
          path: "a.ts",
          size: 1,
          role: "source",
          language: "typescript",
          isTest: false,
          decision: { kind: "include" },
        },
        {
          path: "b.png",
          size: 1,
          role: "other",
          language: null,
          isTest: false,
          decision: { kind: "skip", reason: "binary", locked: true },
        },
      ],
      omittedFolders: [],
      diagnostics: [{ severity: "info", code: "read-error", params: {}, at: null }],
    },
  },
  project: { kind: "project", project: stored },
  highlight: { kind: "highlight", path: "a.ts", tokens: [{ start: 0, end: 1, name: "keyword" }] },
  layout: {
    kind: "layout",
    layout: {
      width: 1,
      height: 1,
      nodes: [{ id: "n", x: 0, y: 0, width: 1, height: 1 }],
      groups: [{ id: "g", x: 0, y: 0, width: 1, height: 1 }],
      edges: [{ id: "e", points: [{ x: 0, y: 0 }] }],
    },
  },
  patch: { kind: "patch", text: "diff", rejected: ["s:a.ts#f~0"] },
  export: { kind: "export", fileName: "a.zip", mimeType: "application/zip", bytes },
};

const events: Record<EngineEvent["type"], EngineEvent> = {
  ready: { type: "ready" },
  crashed: { type: "crashed", jobId: "1", path: null },
  progress: {
    type: "progress",
    jobId: "1",
    phase: "load",
    done: 0,
    total: 1,
    path: null,
    grammar: "tsx",
  },
  result: { type: "result", jobId: "1", payload: results.export },
  failure: { type: "failure", jobId: "1", code: "stored-invalid", params: { n: 1, a: "b" } },
};

describe("R3: los mensajes salen idénticos tras structuredClone", () => {
  const messages = [
    ...Object.entries(requests),
    ...Object.entries(events),
    ...Object.entries(results),
  ];

  it.each(messages)("%s", (_, message) => {
    expect(structuredClone(message)).toStrictEqual(message);
  });

  it("los archivos de entrada conservan su contenido", async () => {
    const copy = structuredClone(zip);
    if (copy.kind !== "zip") throw new Error(copy.kind);
    expect(copy.data.size).toBe(3);
    expect(new Uint8Array(await copy.data.arrayBuffer())).toEqual(bytes);
  });
});

// Ejemplos de lo que entrega un adaptador, para que el contrato se pueda construir entero.
const symbol = stored.model.symbols[0] as SymbolNode;
const { bodyHash: _, ...withoutHash } = symbol;
const module = stored.model.modules[0] as ModuleNode;
const endpoint = stored.model.endpoints[0] as Endpoint;

const extraction: FileExtraction = {
  module,
  symbols: [{ ...withoutHash, hashText: "class Cart {}" }],
  imports: [
    {
      specifier: "./a",
      kind: "reexport",
      typeOnly: false,
      names: [{ imported: "*", local: "a" }],
      span,
    },
  ],
  references: [
    {
      kind: "calls",
      from: "s:a.ts#f~0",
      name: "g",
      span,
      receiver: { kind: "name", name: "cart" },
      builtinName: false,
    },
    {
      kind: "extends",
      from: "m:a.ts",
      name: "B",
      span,
      receiver: { kind: "none" },
      builtinName: false,
    },
  ],
  endpoints: [
    { ...endpoint, router: "router", handler: { name: "list", receiver: { kind: "self" } } },
    { ...endpoint, router: null, handler: null },
  ],
  mounts: [
    {
      router: null,
      child: { kind: "name", name: "router" },
      prefix: "/api",
      prefixFrom: null,
      isExact: true,
      passes: false,
      span,
    },
  ],
  routers: [{ name: "router", framework: "express", isRoot: false }],
  constants: [{ name: "BASE", value: "/api" }],
  diagnostics: [],
};

describe("contrato de extracción", () => {
  it("se puede guardar entre archivos: es JSON puro", () => {
    expect(JSON.parse(JSON.stringify(extraction))).toStrictEqual(extraction);
  });
});
