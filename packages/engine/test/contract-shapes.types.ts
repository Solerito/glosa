// R1: los tipos que no pasan por ningún esquema, campo por campo, copiados de la especificación
// 1.1 y de PLAN.md 4.3, con lo que les añaden las posteriores. No se ejecuta: basta con `typecheck`.
import type {
  BinarySource,
  CancelSignal,
  Confidence,
  Diagnostic,
  DiagramGraph,
  DiagramLayout,
  DocDraft,
  DocInsertion,
  Endpoint,
  EngineErrorCode,
  EngineEvent,
  EngineRequest,
  EngineResult,
  ExportOptions,
  ExtractedEndpoint,
  ExtractedSymbol,
  ExtractInput,
  FailReason,
  FileExtraction,
  FilePath,
  FileRole,
  GrammarHost,
  GrammarId,
  HighlightHost,
  ImportResolution,
  Inventory,
  InventoryFile,
  LanguageAdapter,
  LanguageId,
  ModuleId,
  ModuleNode,
  OmittedFolder,
  ProjectIndex,
  ProjectInput,
  ProjectOrigin,
  RawImport,
  RawMount,
  RawReference,
  RawRouter,
  ScopedModule,
  SkipReason,
  SourceStore,
  Span,
  StoredProject,
  SymbolId,
  SymbolKind,
  SymbolNode,
  SyntaxTree,
} from "../src";

// `Same` del esquema no sirve aquí: al aplanar convierte las funciones en `{}`.
type Flat<T> = T extends Uint8Array
  ? T
  : T extends (...args: infer A) => infer R
    ? (...args: Flat<A>) => Flat<R>
    : T extends Promise<infer V>
      ? Promise<Flat<V>>
      : T extends object
        ? { [K in keyof T]: Flat<T[K]> }
        : T;
type Same<A, B> =
  (<G>() => G extends Flat<A> ? 1 : 2) extends <G>() => G extends Flat<B> ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

interface SpecBinarySource {
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}
type SpecProjectInput =
  | { kind: "zip"; origin: ProjectOrigin; data: SpecBinarySource }
  | {
      kind: "files";
      origin: ProjectOrigin;
      files: { path: string; data: SpecBinarySource }[];
      omittedFolders: SpecOmittedFolder[];
    };
interface SpecOmittedFolder {
  path: FilePath;
  reason: SkipReason;
}
interface SpecInventoryFile {
  path: FilePath;
  size: number;
  role: FileRole;
  language: LanguageId | null;
  isTest: boolean;
  decision: { kind: "include" } | { kind: "skip"; reason: SkipReason; locked: boolean };
}
interface SpecInventory {
  name: string;
  origin: ProjectOrigin;
  files: SpecInventoryFile[];
  omittedFolders: SpecOmittedFolder[];
  diagnostics: Diagnostic[];
}
// De la 1.5: `passes` y la forma `export` del receptor los añadió el implementador.
interface SpecRawMount extends SpecRawPrefix {
  router: string | null;
  child:
    | { kind: "name"; name: string }
    | { kind: "module"; specifier: string; member: string | null }
    | { kind: "framework"; framework: string };
  // De la 3.2: con `own`, `replaces`, `submodule`, `isDoubtful`, `bringsNoVerbs`, `isClass`,
  // `methodsFromHandler`, `open`, `verbs` y el `name` de lo externo, opcionales para no tocar lo que
  // da TypeScript.
  replaces?: boolean;
  passes: boolean;
  span: Span;
}
interface SpecRawPrefix {
  prefix: string;
  prefixFrom: string | null;
  isExact: boolean;
}
interface SpecRawRouter {
  name: string;
  framework: string;
  isRoot: boolean;
  own?: SpecRawPrefix;
}
interface SpecRawConstant {
  name: string;
  value: string;
}
interface SpecRawImport {
  specifier: string;
  kind: "static" | "dynamic" | "reexport";
  typeOnly: boolean;
  names: { imported: string; local: string; submodule?: string }[];
  span: Span;
}
type SpecExtractedEndpoint = Omit<Endpoint, "framework"> & {
  framework: string | null;
  router: string | null;
  handler: {
    name: string;
    receiver: SpecRawReference["receiver"] | { kind: "export" };
    isClass?: boolean;
  } | null;
  methodsFromHandler?: boolean;
  // De la 3.7.
  requiredFramework?: string;
};
interface SpecRawReference {
  kind: "extends" | "implements" | "calls" | "instantiates";
  from: ModuleId | SymbolId;
  name: string;
  span: Span;
  receiver:
    | { kind: "none" | "self" | "super" | "expression" }
    | { kind: "name"; name: string }
    | { kind: "type"; name: string };
  builtinName: boolean;
  isDoubtful?: boolean;
  bringsNoVerbs?: boolean;
  // De la 3.4: solo los pone C#.
  arity?: number;
  args?: number;
  through?: string[];
  receiverArity?: number;
}
interface SpecProjectIndex {
  has(path: FilePath): boolean;
  paths(): readonly FilePath[];
  isAnalyzed(path: FilePath): boolean;
  configPaths(): readonly FilePath[];
  readConfig(path: FilePath): string | null;
  modulesIn(namespace: string): readonly ModuleId[];
}
type SpecImportResolution =
  | { kind: "modules"; ids: ModuleId[] }
  | { kind: "external"; packageName: string | null; name?: string }
  | { kind: "unresolved" }
  | { kind: "exhausted" };
interface SpecDocDraft {
  summary: string;
  params: { name: string; text: string }[];
  returns: string | null;
  throws: { type: string; text: string }[];
}
interface SpecDocInsertion {
  offset: number;
  text: string;
}
interface SpecDiagramGraph {
  kind: "dependencies" | "classes" | "calls" | "entities" | "architecture";
  nodes: {
    id: string;
    label: string;
    rows: string[];
    groupId: string | null;
    ref: ModuleId | SymbolId | null;
    weight: number;
    /** Desde la 2.5. */
    type: SymbolKind | "module" | "package" | "folder" | "part" | "service" | "entity";
    path: FilePath | null;
  }[];
  groups: { id: string; label: string; collapsed: boolean }[];
  edges: {
    id: string;
    from: string;
    to: string;
    kind: string;
    confidence: Confidence;
    inCycle: boolean;
    /** Desde la 2.5. */
    weight: number;
    /** Desde la 2.6. */
    label: string | null;
  }[];
  omitted: { nodes: number; edges: number };
}
interface SpecDiagramLayout {
  width: number;
  height: number;
  nodes: { id: string; x: number; y: number; width: number; height: number }[];
  groups: { id: string; x: number; y: number; width: number; height: number }[];
  edges: { id: string; points: { x: number; y: number }[] }[];
}
interface SpecExportOptions {
  format: "markdown" | "obsidian" | "static-site";
  include: { reference: boolean; diagrams: boolean };
  readme: string | null;
}
type SpecEngineErrorCode =
  | "input-unreadable"
  | "input-too-large"
  | "too-many-entries"
  | "too-many-files"
  | "no-supported-files"
  | "runtime-unavailable"
  | "stored-version"
  | "stored-invalid"
  | "no-project"
  | "layout-timeout"
  | "internal";
type SpecEngineRequest =
  | { type: "inventory"; jobId: string; input: SpecProjectInput }
  | { type: "open"; jobId: string; stored: unknown }
  | {
      type: "analyze";
      jobId: string;
      input: SpecProjectInput;
      overrides: { path: FilePath; include: boolean }[];
      avoid: { files: { path: FilePath; reason: FailReason }[]; grammars: GrammarId[] };
    }
  | { type: "highlight"; jobId: string; path: FilePath }
  | { type: "layout"; jobId: string; graph: SpecDiagramGraph }
  | { type: "patch"; jobId: string; drafts: { symbolId: SymbolId; doc: SpecDocDraft }[] }
  | { type: "export"; jobId: string; options: SpecExportOptions };
type SpecEngineResult =
  | { kind: "inventory"; inventory: SpecInventory }
  | { kind: "project"; project: StoredProject }
  | { kind: "highlight"; path: FilePath; tokens: { start: number; end: number; name: string }[] }
  | { kind: "layout"; layout: SpecDiagramLayout }
  | { kind: "patch"; text: string; rejected: SymbolId[] }
  | { kind: "export"; fileName: string; mimeType: string; bytes: Uint8Array };
type SpecEngineEvent =
  | { type: "ready" }
  | { type: "crashed"; jobId: string; path: FilePath | null }
  | {
      type: "progress";
      jobId: string;
      phase: "read" | "load" | "parse" | "link" | "generate";
      done: number;
      total: number;
      path: FilePath | null;
      grammar: GrammarId | null;
    }
  | { type: "result"; jobId: string; payload: SpecEngineResult }
  | {
      type: "failure";
      jobId: string;
      code: SpecEngineErrorCode;
      params: Record<string, string | number>;
    };
interface SpecExtractInput {
  path: FilePath;
  source: string;
  tree: SyntaxTree;
  signal: CancelSignal;
}
interface SpecFileExtraction {
  module: ModuleNode;
  symbols: (Omit<SymbolNode, "bodyHash"> & { hashText: string })[];
  imports: SpecRawImport[];
  references: SpecRawReference[];
  endpoints: SpecExtractedEndpoint[];
  mounts: SpecRawMount[];
  routers: SpecRawRouter[];
  constants: SpecRawConstant[];
  diagnostics: Diagnostic[];
  open?: {
    passesStars: boolean;
    seesStatic: boolean;
    mayConstruct: boolean;
    /** De la 3.9. */
    bindsSubmodules?: boolean;
  };
  verbs?: { symbol: SymbolId; methods: Endpoint["method"][]; isUnknown?: boolean }[];
  /** De la 3.4: lo de los lenguajes que ven los tipos por su espacio de nombres. */
  scoped?: ScopedModule;
}
interface SpecLanguageAdapter {
  id: LanguageId;
  label: string;
  extensions: readonly string[];
  grammarFor(path: FilePath): GrammarId;
  extract(input: SpecExtractInput): SpecFileExtraction;
  resolveImport(specifier: string, from: FilePath, index: SpecProjectIndex): SpecImportResolution;
  renderDoc(symbol: SymbolNode, draft: SpecDocDraft, source: string): SpecDocInsertion;
}

export type SpecShapes = [
  Assert<Same<BinarySource, SpecBinarySource>>,
  Assert<Same<ProjectInput, SpecProjectInput>>,
  Assert<Same<OmittedFolder, SpecOmittedFolder>>,
  Assert<Same<Inventory, SpecInventory>>,
  Assert<Same<InventoryFile, SpecInventoryFile>>,
  Assert<Same<ExtractedSymbol, Omit<SymbolNode, "bodyHash"> & { hashText: string }>>,
  Assert<Same<ExtractedEndpoint, SpecExtractedEndpoint>>,
  Assert<Same<SourceStore, ReadonlyMap<FilePath, string>>>,
  Assert<Same<RawMount, SpecRawMount>>,
  Assert<Same<RawRouter, SpecRawRouter>>,
  Assert<Same<RawImport, SpecRawImport>>,
  Assert<Same<RawReference, SpecRawReference>>,
  Assert<Same<ProjectIndex, SpecProjectIndex>>,
  Assert<Same<ImportResolution, SpecImportResolution>>,
  Assert<Same<ExtractInput, SpecExtractInput>>,
  Assert<Same<FileExtraction, SpecFileExtraction>>,
  Assert<Same<LanguageAdapter, SpecLanguageAdapter>>,
  Assert<
    Same<
      GrammarHost,
      {
        loadGrammar(id: GrammarId): Promise<Uint8Array>;
        loadRuntime(): Promise<Uint8Array>;
      }
    >
  >,
  Assert<Same<HighlightHost, { loadHighlights(id: GrammarId): Promise<string> }>>,
  Assert<Same<DocDraft, SpecDocDraft>>,
  Assert<Same<DocInsertion, SpecDocInsertion>>,
  Assert<Same<DiagramGraph, SpecDiagramGraph>>,
  Assert<Same<DiagramLayout, SpecDiagramLayout>>,
  Assert<Same<ExportOptions, SpecExportOptions>>,
  Assert<Same<EngineErrorCode, SpecEngineErrorCode>>,
  Assert<Same<EngineRequest, SpecEngineRequest>>,
  Assert<Same<EngineEvent, SpecEngineEvent>>,
  Assert<Same<EngineResult, SpecEngineResult>>,
  // La comparación nota un cambio en la firma de un método, que es lo que `Flat` podía esconder.
  // @ts-expect-error: otro tipo de vuelta
  Assert<Same<HighlightHost, { loadHighlights(id: GrammarId): Promise<number> }>>,
  // @ts-expect-error: otro parámetro
  Assert<Same<HighlightHost, { loadHighlights(id: number): Promise<string> }>>,
];
