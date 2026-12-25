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
 * Qué más hay en el proyecto. Va con la entrada sin cambiar el contrato: solo lo mira quien
 * saca el paquete de un archivo de sus vecinos.
 */
export interface ProjectFiles {
  has?: (path: FilePath) => boolean;
}

/**
 * Lo que va con un adaptador sin cambiar el contrato: cambiar el código antes de analizarlo, para lo
 * que su gramática no sabe leer. Mide lo mismo y no mueve las líneas; `extract` recibe el original.
 */
export interface ExtendedSecrets {
  /** En sus archivos se buscan además las formas de clave de C# (`security/`). */
  extendedSecrets?: boolean;
}

export interface PreparesSource {
  prepare?: (source: string) => string;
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
  /**
   * Un módulo abierto: lo que no exporta también se puede importar por su nombre, y la relación es
   * segura.
   */
  open?: {
    /**
     * No dice qué exporta, así que quien se lleva todo lo suyo se lleva también lo que él se ha
     * llevado entero de otros.
     */
    passesStars: boolean;
    /** Desde `self`, un tipo o el nombre de la clase se ven los miembros `static` y los demás. */
    seesStatic: boolean;
    /** Llamar a una clase la crea: si el destino lo es, la relación es `instantiates`. */
    mayConstruct: boolean;
  };
  /** Los verbos que contesta un símbolo cuando atiende como vista. */
  verbs?: RawVerbs[];
}

export interface RawVerbs {
  symbol: SymbolId;
  methods: Endpoint["method"][];
  /** La lista está escrita de forma que no se lee: puede ser cualquiera. */
  isUnknown?: boolean;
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
  /** Su propio prefijo: se suma al de donde se monte, salvo que el montaje lo sustituya. */
  own?: RawPrefix;
}

/** Un prefijo escrito, quizá con un nombre de otro archivo que hay que buscar. */
export interface RawPrefix {
  prefix: string;
  /**
   * Un nombre de otro archivo que puede ser el prefijo. Si es una constante de ruta, se pone en
   * lugar de `prefix`; si se puede llamar o es de un paquete y `prefix` es `/`, no lo era.
   */
  prefixFrom: string | null;
  /** El prefijo se conoce entero. */
  isExact: boolean;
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
  handler: {
    name: string;
    receiver: HandlerReceiver;
    /** Puede ser una clase, y no solo algo que se llama. */
    isClass?: boolean;
  } | null;
  /**
   * El método lo dice quien atiende, con sus `verbs`: sale uno por cada verbo, y si no tiene, el
   * escrito. Sin saber quién es, el endpoint es `inferred`.
   */
  methodsFromHandler?: boolean;
};

/** `export`: lo que el propio módulo exporta con ese nombre, como `export { GET } from "./x"`. */
export type HandlerReceiver = RawReference["receiver"] | { kind: "export" };

/**
 * `app.use("/api", router)`: suele estar en otro archivo que las rutas. `router: null`: se monta en
 * la aplicación misma o en algo sin nombre.
 */
export interface RawMount extends RawPrefix {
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
  /** El prefijo sustituye al propio del hijo en vez de sumarse delante. */
  replaces?: boolean;
  /** El hijo recibe el enrutador: lo que declara sin saber su marco es del marco del padre. */
  passes: boolean;
  span: Span;
}

export interface RawImport {
  specifier: string;
  kind: "static" | "dynamic" | "reexport";
  typeOnly: boolean;
  /**
   * `*` y `default` incluidos. Con `local: "*"` se abre todo lo que exporta el destino. Con
   * `submodule`, si el destino no declara `imported`, el import es del módulo de ese especificador.
   */
  names: { imported: string; local: string; submodule?: string }[];
  span: Span;
}

export interface RawReference {
  kind: "extends" | "implements" | "calls" | "instantiates";
  from: ModuleId | SymbolId;
  name: string;
  span: Span;
  receiver:
    | { kind: "none" | "self" | "super" | "expression" }
    | { kind: "name"; name: string }
    /** El tipo escrito de lo que se llama: el método se busca en él. */
    | { kind: "type"; name: string };
  /**
   * Se llama como un método de los tipos integrados del lenguaje, como `map`: sin saber de quién es,
   * el nombre no dice nada.
   */
  builtinName: boolean;
  /** El nombre puede no ser lo que parece: la relación no pasa de deducida. */
  isDoubtful?: boolean;
  /** De una base de fuera: no trae verbos a una vista. */
  bringsNoVerbs?: boolean;
}

export interface ProjectIndex {
  /** Si el archivo está en el proyecto. */
  has(path: FilePath): boolean;
  /** Todas las rutas del inventario. */
  paths(): readonly FilePath[];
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
  /** `name`: cómo llamar a lo que no tiene paquete, si no es con lo que se ha escrito. */
  | { kind: "external"; packageName: string | null; name?: string }
  | { kind: "unresolved" }
  /** Se agotó el tope de trabajo antes de saberlo. */
  | { kind: "exhausted" };
