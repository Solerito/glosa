// Modelos escritos a mano para los grafos, sin analizar nada, y el grafo contado en líneas.
import {
  buildDiagram,
  type Confidence,
  type DiagramGraph,
  type DiagramRequest,
  type Endpoint,
  MODEL_VERSION,
  type ModuleNode,
  moduleId,
  type ProjectModel,
  type Relation,
  type RelationKind,
  type SymbolKind,
  type SymbolNode,
  symbolId,
} from "../src";
import { at, NO_FACTS } from "./readme-helpers";

const span = (offset = 0) => ({
  startLine: 1,
  startColumn: 0,
  endLine: 1,
  endColumn: 0,
  startOffset: offset,
  endOffset: offset,
});

/** `m:src/a.ts` */
export const m = (path: string) => moduleId(path);
/** `s:src/a.ts#A.f~0` */
export const s = (path: string, name: string) => symbolId(path, name, 0);

const isTestPath = (path: string) => /\.test\./.test(path) || /(^|\/)tests?\//.test(path);

const nameOf = (path: string) =>
  path.slice(path.lastIndexOf("/") + 1).replace(/(?<=.)\.[^.]*$/, "");

export const moduleOf = (path: string, language = "typescript"): ModuleNode => ({
  id: moduleId(path),
  path,
  language,
  name: nameOf(path),
  namespace: null,
  doc: null,
  symbolIds: [],
  exports: [],
  lineCount: 1,
});

export function symbol(
  path: string,
  kind: SymbolKind,
  qualifiedName: string,
  rest: Partial<SymbolNode> & { order?: number } = {},
): SymbolNode {
  const { order = 0, ...own } = rest;
  const dot = qualifiedName.lastIndexOf(".");
  return {
    id: symbolId(path, qualifiedName, 0),
    moduleId: moduleId(path),
    parentId: dot < 0 ? null : symbolId(path, qualifiedName.slice(0, dot), 0),
    kind,
    name: qualifiedName.slice(dot + 1),
    qualifiedName,
    language: "typescript",
    visibility: "public",
    exported: true,
    modifiers: [],
    decorators: [],
    signature: qualifiedName.slice(dot + 1),
    typeParameters: [],
    callable: null,
    valueType: null,
    doc: null,
    span: span(order),
    nameSpan: span(order),
    bodyHash: "b".repeat(64),
    ...own,
  };
}

export const relation = (
  kind: RelationKind,
  from: string,
  to: string | string[],
  confidence: Confidence = Array.isArray(to) ? "ambiguous" : "exact",
): Relation => ({
  kind,
  from,
  targets: [to]
    .flat()
    .map((id) => (id.startsWith("m:") ? { kind: "module", id } : { kind: "symbol", id })),
  confidence,
  at: at("a.ts"),
});

/** Un import entre rutas. Con varias de destino, es `ambiguous`. */
export const imports = (from: string, to: string | string[], confidence?: Confidence): Relation =>
  relation("imports", m(from), Array.isArray(to) ? to.map(m) : m(to), confidence);

export const importsPackage = (from: string, packageName: string): Relation => ({
  kind: "imports",
  from: m(from),
  targets: [{ kind: "external", name: packageName, packageName }],
  confidence: "exact",
  at: at(from),
});

export interface Spec {
  modules?: (string | ModuleNode)[];
  symbols?: SymbolNode[];
  relations?: Relation[];
  /** Archivos que no son módulos, como los manifiestos. */
  manifests?: string[];
  endpoints?: Pick<Endpoint, "at">[];
  tables?: string[];
  services?: string[];
  name?: string;
}

export function project(spec: Spec): ProjectModel {
  const modules = (spec.modules ?? []).map((one) =>
    typeof one === "string" ? moduleOf(one) : one,
  );
  const file = (path: string, role: "source" | "manifest") => ({
    path,
    size: 1,
    hash: "a".repeat(64),
    role,
    language: role === "source" ? "typescript" : null,
    isTest: isTestPath(path),
    status: { kind: "analyzed" as const },
  });
  return {
    modelVersion: MODEL_VERSION,
    name: spec.name ?? "demo",
    origin: { kind: "sample" },
    files: [
      ...modules.map(({ path }) => file(path, "source")),
      ...(spec.manifests ?? []).map((path) => file(path, "manifest")),
    ],
    modules,
    symbols: spec.symbols ?? [],
    relations: spec.relations ?? [],
    endpoints: (spec.endpoints ?? []).map((endpoint) => ({
      method: "GET",
      path: "/",
      rawPath: "/",
      framework: "express",
      handlerId: null,
      confidence: "exact",
      ...endpoint,
    })),
    entities: (spec.tables ?? []).map((path, i) => ({
      name: `T${i}`,
      source: "prisma",
      fields: [],
      relations: [],
      at: at(path),
    })),
    facts: {
      ...NO_FACTS,
      docker:
        spec.services === undefined
          ? NO_FACTS.docker
          : {
              status: "found",
              items: spec.services.map((name) => ({
                value: { kind: "service", name },
                sources: [at("compose.yaml")],
                conflict: false,
              })),
            },
    },
    coverage: { documented: 0, total: 0, byModule: [], missing: [] },
    diagnostics: [],
  };
}

export const dependencies = (
  model: ProjectModel,
  rest: Partial<Extract<DiagramRequest, { kind: "dependencies" }>> = {},
) =>
  buildDiagram(model, {
    kind: "dependencies",
    external: false,
    folder: null,
    tests: false,
    groups: new Map(),
    ...rest,
  });

export const classes = (
  model: ProjectModel,
  rest: Partial<Extract<DiagramRequest, { kind: "classes" }>> = {},
) =>
  buildDiagram(model, {
    kind: "classes",
    related: false,
    folder: null,
    tests: false,
    groups: new Map(),
    ...rest,
  });

export const calls = (
  model: ProjectModel,
  from: string,
  rest: Partial<Extract<DiagramRequest, { kind: "calls" }>> = {},
) =>
  buildDiagram(model, {
    kind: "calls",
    from,
    depth: 1,
    direction: "callees",
    possible: true,
    tests: false,
    groups: new Map(),
    ...rest,
  });

export const architecture = (model: ProjectModel, tests = false) =>
  buildDiagram(model, { kind: "architecture", tests });

export const nodeIds = (graph: DiagramGraph) => graph.nodes.map(({ id }) => id);

/** `origen -> destino` y, solo si no es lo normal, tipo, certeza, ciclo y peso. */
export const edgeLines = (graph: DiagramGraph) =>
  graph.edges.map(({ from, to, kind, confidence, inCycle, weight }) =>
    [
      `${from} -> ${to}`,
      ...(kind === "imports" ? [] : [kind]),
      ...(confidence === "exact" ? [] : [confidence]),
      ...(inCycle ? ["ciclo"] : []),
      ...(weight === 1 ? [] : [`x${weight}`]),
    ].join(" "),
  );

export const groupLines = (graph: DiagramGraph) =>
  graph.groups.map(({ id, collapsed }) => (collapsed ? `${id} cerrado` : id));

/** Las cajas como `id (peso) en grupo`. */
export const nodeLines = (graph: DiagramGraph) =>
  graph.nodes.map(({ id, weight, groupId }) =>
    [id, ...(weight === 1 ? [] : [`x${weight}`]), ...(groupId ? [`en ${groupId}`] : [])].join(" "),
  );
