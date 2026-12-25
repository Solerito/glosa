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

/**
 * Qué más hay en el proyecto. Va con la entrada sin cambiar el contrato: solo lo mira Python, que
 * saca el paquete de sus vecinos.
 */
export interface ProjectFiles {
  has?: (path: FilePath) => boolean;
}

export interface FileExtraction {
  module: ModuleNode;
  symbols: ExtractedSymbol[];
  imports: RawImport[];
  /** Llamadas y herencia, aún sin resolver. */
  references: RawReference[];
  endpoints: ExtractedEndpoint[];
  mounts: RawMount[];
  routers: RawRouter[];
  /** Las constantes del módulo que son una ruta: pueden ser el prefijo de un montaje de otro. */
  constants: RawConstant[];
  diagnostics: Diagnostic[];
}

export interface RawConstant {
  name: string;
  /** Ya normalizada: empieza por `/`. */
  value: string;
}

/** Algo del archivo en lo que se declaran rutas. */
export interface RawRouter {
  /**
   * Su nombre en el módulo, o el de la función que lo crea o lo recibe; `default` si no tiene. Con
   * una `/` es algo de dentro de una función, que no se busca desde otro archivo.
   */
  name: string;
  framework: string;
  /** Es la aplicación: si nadie la monta, sus rutas están completas. */
  isRoot: boolean;
}

/**
 * `bodyHash` se calcula después, porque `extract` es síncrono. `hashText` es el texto que hay que
 * resumir, sin comentarios de documentación: así añadir uno no caduca las explicaciones.
 */
export type ExtractedSymbol = Omit<SymbolNode, "bodyHash"> & { hashText: string };

export type ExtractedEndpoint = Omit<Endpoint, "framework"> & {
  /** `null`: lo sabe quien declara el enrutador, en otro archivo. Si no aparece, no es una ruta. */
  framework: string | null;
  /** El objeto donde se declara, para aplicarle después su prefijo. */
  router: string | null;
  /** Quien lo atiende, si tiene nombre. El enlazador rellena `handlerId`. */
  handler: { name: string; receiver: HandlerReceiver } | null;
};

/** `export`: lo que el propio módulo exporta con ese nombre, como `export { GET } from "./x"`. */
export type HandlerReceiver = RawReference["receiver"] | { kind: "export" };

/**
 * `app.use("/api", router)`: suele estar en otro archivo que las rutas. `router: null`: se monta en
 * la aplicación misma o en algo sin nombre.
 */
export interface RawMount {
  router: string | null;
  child:
    | { kind: "name"; name: string }
    /**
     * `require("./x")` o `import("./x")` en el sitio. `member`: lo que se toma de él, como en
     * `require("./x").router`; `null`, lo que exporta por defecto.
     */
    | { kind: "module"; specifier: string; member: string | null }
    /** Todos los de ese marco, estén donde estén. Si hay varios distintos, no se aplica ninguno. */
    | { kind: "framework"; framework: string };
  prefix: string;
  /**
   * Un nombre de otro archivo que puede ser el prefijo. Si es una constante de ruta, se pone en
   * lugar de `prefix`; si se puede llamar o es de un paquete y `prefix` es `/`, no lo era.
   */
  prefixFrom: string | null;
  /** El prefijo se conoce entero. */
  isExact: boolean;
  /** El hijo recibe el enrutador: lo que declara sin saber su marco es del marco del padre. */
  passes: boolean;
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
