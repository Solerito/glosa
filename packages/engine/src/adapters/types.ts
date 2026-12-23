// El contrato de un adaptador de lenguaje y lo que entrega, aún sin enlazar.
import type { DocDraft, DocInsertion } from "../model/output";
import type {
  Diagnostic,
  Endpoint,
  FilePath,
  GrammarId,
  LanguageId,
  ModuleId,
  ModuleNode,
  Span,
  SymbolId,
  SymbolNode,
} from "../model/project";
import type { CancelSignal, SyntaxTree } from "../parsing/code-parser";

export interface LanguageAdapter {
  id: LanguageId;
  label: string;
  extensions: readonly string[];
  grammarFor(path: FilePath): GrammarId;
  /** Solo sintaxis de un archivo. No mira otros y no lanza por errores de sintaxis. */
  extract(input: ExtractInput): FileExtraction;
  /** El enlazador le pregunta a qué archivo apunta un import. */
  resolveImport(specifier: string, from: FilePath, index: ProjectIndex): ImportResolution;
  /** Comentario en el formato del lenguaje y punto exacto donde va. */
  renderDoc(symbol: SymbolNode, draft: DocDraft, source: string): DocInsertion;
}

export interface ExtractInput {
  path: FilePath;
  source: string;
  tree: SyntaxTree;
  signal: CancelSignal;
}

export interface FileExtraction {
  module: ModuleNode;
  symbols: ExtractedSymbol[];
  imports: RawImport[];
  /** Llamadas y herencia, aún sin resolver. */
  references: RawReference[];
  endpoints: ExtractedEndpoint[];
  mounts: RawMount[];
  diagnostics: Diagnostic[];
}

/**
 * `bodyHash` se calcula después, porque `extract` es síncrono. `hashText` es el texto que hay que
 * resumir, sin comentarios de documentación: así añadir uno no caduca las explicaciones.
 */
export type ExtractedSymbol = Omit<SymbolNode, "bodyHash"> & { hashText: string };

export type ExtractedEndpoint = Endpoint & {
  /** El objeto donde se declara, para aplicarle después su prefijo. */
  router: string | null;
  /** Quien lo atiende, si tiene nombre. El enlazador rellena `handlerId`. */
  handler: { name: string; receiver: RawReference["receiver"] } | null;
};

/**
 * `app.use("/api", router)`: suele estar en otro archivo que las rutas. `router: null`: se monta en
 * la aplicación misma o en algo sin nombre.
 */
export interface RawMount {
  router: string | null;
  child: string;
  prefix: string;
  span: Span;
}

export interface RawImport {
  specifier: string;
  kind: "static" | "dynamic" | "reexport";
  typeOnly: boolean;
  /** `*` y `default` incluidos. */
  names: { imported: string; local: string }[];
  span: Span;
}

export interface RawReference {
  kind: "extends" | "implements" | "calls" | "instantiates";
  from: ModuleId | SymbolId;
  name: string;
  span: Span;
  receiver: { kind: "none" | "self" | "super" | "expression" } | { kind: "name"; name: string };
  /**
   * Se llama como un método de los tipos integrados del lenguaje, como `map`: sin saber de quién es,
   * el nombre no dice nada.
   */
  builtinName: boolean;
}

export interface ProjectIndex {
  /** Si el archivo está en el proyecto. */
  has(path: FilePath): boolean;
  /** Si además se analiza: lo compilado puede estar y no analizarse. */
  isAnalyzed(path: FilePath): boolean;
  /** Los que admite `readConfig`. */
  configPaths(): readonly FilePath[];
  /** Manifiestos y configuración. */
  readConfig(path: FilePath): string | null;
  modulesIn(namespace: string): readonly ModuleId[];
}

export type ImportResolution =
  | { kind: "modules"; ids: ModuleId[] }
  | { kind: "external"; packageName: string | null }
  | { kind: "unresolved" }
  /** Se agotó el tope de trabajo antes de saberlo. */
  | { kind: "exhausted" };
