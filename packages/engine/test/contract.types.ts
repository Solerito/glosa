// R1: el compilador comprueba que todo el contrato se exporta desde `@glosa/engine`.
// R2: ningún campo es opcional ni admite `undefined`. No se ejecuta: basta con `typecheck`.
import type {
  BinarySource,
  CallableInfo,
  CancelSignal,
  CodeParser,
  Confidence,
  CoverageReason,
  CoverageReport,
  DataEntity,
  Diagnostic,
  DiagramGraph,
  DiagramLayout,
  DocComment,
  DocDraft,
  DocInsertion,
  Endpoint,
  EngineErrorCode,
  EngineEvent,
  EngineRequest,
  EngineResult,
  EntityField,
  EntityRelation,
  ExportEntry,
  ExportOptions,
  ExtractedEndpoint,
  ExtractedSymbol,
  ExtractInput,
  Fact,
  FactList,
  FailReason,
  FileExtraction,
  FilePath,
  FileRecord,
  FileRole,
  GrammarHost,
  GrammarId,
  HighlightHost,
  ImportResolution,
  Inventory,
  InventoryFile,
  LanguageAdapter,
  LanguageId,
  MODEL_VERSION,
  Modifier,
  ModuleId,
  ModuleNode,
  moduleId,
  OmittedFolder,
  Parameter,
  ProjectFacts,
  ProjectIndex,
  ProjectInput,
  ProjectModel,
  ProjectOrigin,
  RawConstant,
  RawImport,
  RawMount,
  RawReference,
  RawRouter,
  Relation,
  RelationKind,
  RelationTarget,
  readStoredProject,
  SkipReason,
  SourceRef,
  SourceStore,
  Span,
  StoredProject,
  StoredProjectResult,
  SymbolId,
  SymbolKind,
  SymbolNode,
  SyntaxTree,
  symbolId,
  ThrownError,
  TypeText,
  Visibility,
} from "../src";
import type { Same } from "../src/model/schema";

/** Todo lo que se exporta, usado: si falta un nombre, esto no compila. */
export type Contract = [
  BinarySource,
  CallableInfo,
  CancelSignal,
  CodeParser,
  Confidence,
  CoverageReason,
  CoverageReport,
  DataEntity,
  Diagnostic,
  DiagramGraph,
  DiagramLayout,
  DocComment,
  DocDraft,
  DocInsertion,
  Endpoint,
  EngineErrorCode,
  EngineEvent,
  EngineRequest,
  EngineResult,
  EntityField,
  EntityRelation,
  ExportEntry,
  ExportOptions,
  ExtractedEndpoint,
  ExtractedSymbol,
  ExtractInput,
  Fact<string>,
  FactList<string>,
  FailReason,
  FileExtraction,
  FilePath,
  FileRecord,
  FileRole,
  GrammarHost,
  GrammarId,
  HighlightHost,
  ImportResolution,
  Inventory,
  InventoryFile,
  LanguageAdapter,
  LanguageId,
  Modifier,
  ModuleId,
  ModuleNode,
  OmittedFolder,
  Parameter,
  ProjectFacts,
  ProjectIndex,
  ProjectInput,
  ProjectModel,
  ProjectOrigin,
  RawConstant,
  RawImport,
  RawMount,
  RawReference,
  RawRouter,
  Relation,
  RelationKind,
  RelationTarget,
  SkipReason,
  SourceRef,
  SourceStore,
  Span,
  StoredProject,
  StoredProjectResult,
  SymbolId,
  SymbolKind,
  SymbolNode,
  SyntaxTree,
  ThrownError,
  TypeText,
  Visibility,
  typeof MODEL_VERSION,
  typeof moduleId,
  typeof readStoredProject,
  typeof symbolId,
];

/**
 * Los campos opcionales o que admiten `undefined`, por su nombre. De los de `Allowed` no se avisa,
 * pero sí se mira lo que llevan dentro.
 */
type Gaps<T, Allowed = never> = unknown extends T
  ? never
  : T extends ((...args: never[]) => unknown) | Uint8Array
    ? never
    : T extends readonly unknown[]
      ? Gaps<T[number], Allowed>
      : T extends object
        ? string extends keyof T
          ? Gaps<T[keyof T], Allowed>
          : {
              [K in keyof T]-?: Record<never, never> extends Pick<T, K>
                ? K extends Allowed
                  ? Gaps<Exclude<T[K], undefined>, Allowed>
                  : K
                : unknown extends T[K]
                  ? never
                  : undefined extends T[K]
                    ? K
                    : Gaps<T[K], Allowed>;
            }[keyof T]
        : never;

type Expect<T extends never> = T;

/** De la 3.2: solo los pone Python, y así lo que da TypeScript no cambia. */
type OnlyPython =
  // De la 3.9: `import paquete` deja ver sus submódulos.
  | "bindsSubmodules"
  | "bringsNoVerbs"
  | "isClass"
  | "isDoubtful"
  | "isUnknown"
  | "methodsFromHandler"
  | "open"
  | "own"
  | "replaces"
  | "requiredFramework"
  | "submodule"
  | "verbs";

/** De la 3.4: solo los pone C#. */
type OnlyCsharp =
  | "args"
  | "arity"
  | "isAttribute"
  | "isChain"
  // De la 3.9: tipos `file`, nombre de acción con constantes y lo que se monta sobre lo devuelto.
  | "isLocal"
  | "nameTemplate"
  | "result"
  | "isRenamed"
  | "receiverArity"
  | "root"
  | "scoped"
  | "signature"
  | "through"
  // De la 3.9: la tubería del arranque y el método que se pasa a una rama de `app.Map`.
  | "host"
  | "isBranch"
  // De la 3.9: las clases de arranque y los tipos a los que se pide arrancar.
  | "started"
  | "startups";

export type NoGaps = [
  // De la 3.9: `onDemand`, solo en los servicios de Compose que hay que pedir, y `sought`, solo en
  // los datos que faltan sin ningún archivo en el que mirar.
  Expect<Gaps<StoredProject, "onDemand" | "sought">>,
  Expect<Gaps<EngineRequest, "onDemand" | "sought">>,
  Expect<Gaps<EngineEvent, "onDemand" | "sought">>,
  Expect<Gaps<Inventory>>,
  Expect<Gaps<FileExtraction, OnlyPython | OnlyCsharp>>,
  Expect<Gaps<ExtractedSymbol>>,
  Expect<Gaps<DocDraft>>,
  Expect<Gaps<DocInsertion>>,
  // `name` es de la 3.2: solo lo pone Python.
  Expect<Gaps<ImportResolution, "name">>,
  Expect<Gaps<StoredProjectResult, "onDemand" | "sought">>,
];

// R12: la comparación nota cualquier diferencia, y `Gaps` también.
type Assert<T extends true> = T;
// biome-ignore lint/suspicious/noExplicitAny: es lo que hay que detectar
type Anything = any;
type Base = { a: string; b: { c: number }[] };
export type Checks = [
  Assert<Same<Base, Base>>,
  // @ts-expect-error: un campo opcional de más
  Assert<Same<Base, Base & { d?: string }>>,
  // @ts-expect-error: un campo que falta
  Assert<Same<Base, { a: string }>>,
  // @ts-expect-error: un tipo más ancho dentro de una lista
  Assert<Same<Base, { a: string; b: { c: number | null }[] }>>,
  // @ts-expect-error: un `any`
  Assert<Same<Base, { a: string; b: { c: Anything }[] }>>,
  // @ts-expect-error: un opcional lo ve `Gaps`
  Expect<Gaps<{ a?: string }>>,
  // @ts-expect-error: un `undefined` anidado también
  Expect<Gaps<{ a: { b: string | undefined }[] }>>,
];
