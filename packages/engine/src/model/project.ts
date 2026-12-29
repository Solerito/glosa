// El modelo intermedio: JSON puro, con versión y sin código fuente dentro.
// Ningún campo es opcional: lo que falta es `null`.

export const MODEL_VERSION = 1;

/** Abiertos a propósito: un lenguaje nuevo no cambia el modelo. */
export type LanguageId = string;
export type GrammarId = string;
/** Relativa, con `/` y sin `..`. La regla completa está en `paths.ts`. */
export type FilePath = string;
export type ModuleId = string;
export type SymbolId = string;

/** Líneas desde 1, columnas desde 0; posiciones en unidades UTF-16 del texto original. */
export interface Span {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  startOffset: number;
  endOffset: number;
}
export interface SourceRef {
  path: FilePath;
  span: Span;
}

export interface ProjectModel {
  modelVersion: typeof MODEL_VERSION;
  name: string;
  origin: ProjectOrigin;
  files: FileRecord[];
  modules: ModuleNode[];
  /** Plano: la jerarquía va por `parentId`. */
  symbols: SymbolNode[];
  relations: Relation[];
  endpoints: Endpoint[];
  entities: DataEntity[];
  facts: ProjectFacts;
  coverage: CoverageReport;
  diagnostics: Diagnostic[];
}

export type ProjectOrigin =
  | { kind: "zip"; fileName: string }
  | { kind: "folder"; folderName: string }
  | { kind: "github"; owner: string; repo: string; ref: string }
  | { kind: "sample" };

export type FileRole = "source" | "manifest" | "schema" | "doc" | "config" | "other";
export type SkipReason =
  | "gitignore"
  | "dependency"
  | "generated"
  | "binary"
  | "too-large"
  | "unsupported"
  | "unsafe-path"
  | "secret-file"
  | "user-excluded"
  | "limit";
export type FailReason =
  "timeout" | "crashed" | "read-error" | "grammar-unavailable" | "adapter-failure";

export interface FileRecord {
  path: FilePath;
  size: number;
  /** SHA-256 del contenido. `null` si no se ha leído, como en los archivos saltados. */
  hash: string | null;
  role: FileRole;
  language: LanguageId | null;
  isTest: boolean;
  status:
    | { kind: "analyzed" }
    | { kind: "partial" }
    | { kind: "skipped"; reason: SkipReason }
    | { kind: "failed"; reason: FailReason };
}

export interface ModuleNode {
  id: ModuleId;
  path: FilePath;
  language: LanguageId;
  name: string;
  /** Paquete de Python, namespace de C#. */
  namespace: string | null;
  doc: DocComment | null;
  /** Solo los de primer nivel, en orden de aparición. */
  symbolIds: SymbolId[];
  exports: ExportEntry[];
  lineCount: number;
}
export interface ExportEntry {
  name: string;
  /** `null` si se reexporta algo externo. */
  symbolId: SymbolId | null;
  from: string | null;
}

export type SymbolKind =
  | "class"
  | "interface"
  | "struct"
  | "record"
  | "enum"
  | "enum-member"
  | "type-alias"
  | "function"
  | "method"
  | "constructor"
  | "property"
  | "field"
  | "constant"
  | "delegate"
  | "event"
  | "namespace"
  | "variable";
export type Visibility = "public" | "protected" | "internal" | "private";
export type Modifier =
  | "static"
  | "abstract"
  | "async"
  | "readonly"
  | "generator"
  | "override"
  | "sealed"
  | "virtual"
  | "partial";

export interface SymbolNode {
  id: SymbolId;
  moduleId: ModuleId;
  parentId: SymbolId | null;
  kind: SymbolKind;
  name: string;
  /** `Cart.addItem` */
  qualifiedName: string;
  language: LanguageId;
  visibility: Visibility;
  exported: boolean;
  modifiers: Modifier[];
  decorators: string[];
  /** Una línea, tal como está escrita y sin cuerpo. */
  signature: string;
  typeParameters: string[];
  /** `null` si no es función, método ni constructor. */
  callable: CallableInfo | null;
  /** Propiedades, campos, constantes y alias. */
  valueType: TypeText | null;
  doc: DocComment | null;
  /** Incluye los decoradores, no el comentario. */
  span: Span;
  nameSpan: Span;
  /** SHA-256 de firma y cuerpo; caduca las explicaciones. */
  bodyHash: string;
}

/** El tipo es texto del código: nunca se deduce. */
export interface TypeText {
  text: string;
}

export interface CallableInfo {
  parameters: Parameter[];
  /** `null` si no está escrito. */
  returnType: TypeText | null;
  throws: ThrownError[];
  /** Ciclomática. */
  complexity: number;
  lineCount: number;
}
export interface Parameter {
  name: string;
  type: TypeText | null;
  optional: boolean;
  rest: boolean;
  /** Ya sin secretos. */
  defaultValue: string | null;
}
export interface ThrownError {
  type: string | null;
  span: Span;
}

export interface DocComment {
  format: "jsdoc" | "docstring" | "xml" | "plain";
  summary: string;
  description: string;
  params: { name: string; text: string }[];
  returns: string | null;
  throws: { type: string; text: string }[];
  examples: string[];
  deprecated: string | null;
  tags: { name: string; text: string }[];
  span: Span;
}

export type RelationKind = "imports" | "extends" | "implements" | "calls" | "instantiates";
/** exact: declaración única e importada · inferred: única por nombre · ambiguous: varias posibles */
export type Confidence = "exact" | "inferred" | "ambiguous";
export type RelationTarget =
  | { kind: "symbol"; id: SymbolId }
  | { kind: "module"; id: ModuleId }
  | { kind: "external"; name: string; packageName: string | null };
export interface Relation {
  kind: RelationKind;
  from: ModuleId | SymbolId;
  /** Al menos uno, y más de uno solo si es `ambiguous`. */
  targets: RelationTarget[];
  confidence: Confidence;
  at: SourceRef;
}

export interface Endpoint {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS" | "WEBSOCKET" | "ANY";
  /** Normalizada: `/users/:id`. */
  path: string;
  rawPath: string;
  framework: string;
  handlerId: SymbolId | null;
  confidence: Confidence;
  at: SourceRef;
}

export interface DataEntity {
  name: string;
  source: "prisma" | "sql";
  fields: EntityField[];
  relations: EntityRelation[];
  at: SourceRef;
}
export interface EntityField {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  unique: boolean;
}
export interface EntityRelation {
  toEntity: string;
  fromFields: string[];
  toFields: string[];
  cardinality: "one-to-one" | "one-to-many" | "many-to-many";
}

/** Ningún dato sin origen. */
export type Fact<T> =
  | { status: "found"; value: T; sources: SourceRef[] }
  | { status: "conflict"; options: { value: T; source: SourceRef }[] }
  /** `sought`: `lookedIn` son los nombres que se buscan, no archivos en los que se haya mirado. */
  | { status: "missing"; lookedIn: string[]; sought?: true };

/** En una lista cada elemento lleva su origen: un montón aparte no diría de dónde sale cada uno. */
export type FactList<T> =
  /** Al menos un elemento. `conflict`: otro archivo de su carpeta dice otra cosa. */
  | { status: "found"; items: { value: T; sources: SourceRef[]; conflict: boolean }[] }
  | { status: "missing"; lookedIn: string[]; sought?: true };

export interface ProjectFacts {
  name: Fact<string>;
  description: Fact<string>;
  license: Fact<string>;
  existingReadme: Fact<FilePath>;
  stack: FactList<{
    name: string;
    version: string | null;
    kind: "language" | "framework" | "tool";
  }>;
  requirements: FactList<{ name: string; range: string }>;
  packageManager: FactList<{ name: string; version: string | null }>;
  /** Se ejecuta en la carpeta de su origen. */
  install: FactList<string>;
  scripts: FactList<{ name: string; command: string }>;
  /** Nombres, nunca valores. */
  environment: FactList<{ name: string; hasExample: boolean }>;
  /** `onDemand`: un servicio que `docker compose up` no arranca si no se pide. */
  docker: FactList<{ kind: "service" | "dockerfile"; name: string; onDemand?: true }>;
  tests: FactList<{ framework: string; script: string | null }>;
  structure: FactList<{ path: FilePath; fileCount: number }>;
}

/** Por qué importa documentar un símbolo. El texto en español lo pone la interfaz. */
export type CoverageReason = "exported" | "endpoint" | "called" | "complex";

export interface CoverageReport {
  documented: number;
  total: number;
  byModule: { moduleId: ModuleId; documented: number; total: number }[];
  /** De mayor a menor importancia. */
  missing: { symbolId: SymbolId; importance: number; reasons: CoverageReason[] }[];
}

export interface Diagnostic {
  severity: "info" | "warning" | "error";
  code:
    | "syntax-error"
    | "parse-timeout"
    | "file-too-large"
    | "limit-reached"
    | "unresolved-import"
    | "secret-redacted"
    | "adapter-failure"
    | "parse-crashed"
    | "grammar-unavailable"
    | "read-error"
    | "manifest-invalid"
    /** Algo de un esquema de base de datos que no se entiende. */
    | "schema-unsupported"
    /** La ruta rechazada no es segura: va en `params.path`, con `at: null`. */
    | "unsafe-path";
  /** La interfaz pone el texto en español. */
  params: Record<string, string | number>;
  at: { path: FilePath; span: Span | null } | null;
}
