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

/** Lo que va con un adaptador sin cambiar el contrato. */
export interface ExtendedSecrets {
  /** En sus archivos se buscan además las formas de clave de C# (`security/`). */
  extendedSecrets?: boolean;
}

/**
 * Cambiar el código antes de analizarlo, para lo que su gramática no sabe leer. Mide lo mismo y no
 * mueve las líneas; `extract` recibe el original.
 */
export interface PreparesSource {
  prepare?: (source: string) => string;
}

/**
 * Un lenguaje que decide qué se exporta por la visibilidad: se le vuelve a preguntar cuando el
 * enlazador la cambia, por lo que dicen otras partes del mismo tipo.
 */
export interface HasParts {
  republish?: (extraction: FileExtraction) => FileExtraction;
}

/** Un lenguaje con privados que además ven las clases que heredan de la suya. */
export interface HasHeirs {
  isSeenByHeirs?: (symbol: ExtractedSymbol) => boolean;
}

/** Un lenguaje cuyos archivos se agrupan en proyectos que comparten lo que abren. */
export interface HasUnits {
  unitOf?: (path: FilePath, index: ProjectIndex) => ProjectUnit;
}

export interface ProjectUnit {
  /** La carpeta del proyecto; vacía si es la raíz o ninguno. */
  folder: string;
  /** Lo que se abre en todos sus archivos sin estar escrito en ninguno. */
  opens: readonly OpenName[];
}

export interface OpenName {
  name: string;
  alias: string | null;
  /** Abre los miembros estáticos de un tipo. */
  isStatic: boolean;
}

export interface ScopedOpen extends OpenName {
  /** Vale para todos los archivos de su proyecto. */
  isGlobal: boolean;
  /** El espacio de nombres dentro del que se ha escrito; vacío, fuera de todos. */
  within: string;
}

/** El nombre de un tipo tal como está escrito, quizá con puntos, y sus argumentos genéricos. */
export interface TypeRef {
  name: string;
  arity: number;
}

export interface TypeUse extends TypeRef {
  from: ModuleId | SymbolId;
  span: Span;
  /** `a.b.c`: algún principio puede ser un tipo, si `a` no es un miembro. */
  isChain?: boolean;
  /** De un atributo: puede llamarse con `Attribute` detrás. */
  isAttribute?: boolean;
}

/**
 * Para los lenguajes en los que un nombre se ve por el espacio de nombres donde está y no por el
 * archivo que lo trae. El enlazador busca en ellos con sus propias reglas.
 */
export interface ScopedModule {
  /** Lo que va delante de un nombre escrito completo, desde el espacio global. */
  root?: string;
  /** Todos los que declara, tengan o no tipos. */
  declared: string[];
  /** El de cada símbolo de primer nivel. `isLocal`: el tipo solo se ve en su archivo. */
  spaces: { symbol: SymbolId; space: string; isLocal?: boolean }[];
  opens: ScopedOpen[];
  /** Los tipos que se nombran: de ellos salen las relaciones entre archivos. */
  types: TypeUse[];
  /** El tipo escrito de cada campo y propiedad. */
  members: { symbol: SymbolId; type: TypeRef }[];
  /** Los parámetros del constructor principal de un `partial`, que se ven desde sus otras partes. */
  captured: { symbol: SymbolId; name: string; type: TypeRef | null }[];
  /** Los métodos que se llaman como si fueran de su primer parámetro. */
  extensions: SymbolId[];
  routes: ScopedRoutes;
}

/** Un trozo de una ruta: texto ya normalizado o el nombre de una constante. */
export type PathPiece = { text: string } | { ref: string; code: string };

export interface RouteTemplate {
  pieces: PathPiece[];
  raw: string;
}

/** Lo que dice de sí misma una clase que puede atender rutas. */
export interface ScopedController {
  symbol: SymbolId;
  /** Un atributo la marca como controlador. */
  isMarked: boolean;
  /** Hereda, por su nombre, de la clase controlador del marco. */
  hasFrameworkBase: boolean;
  /** Un atributo dice que no lo es, también para las que hereden. */
  isExcluded: boolean;
  routes: RouteTemplate[];
  area: string | null;
  /** Lo que sustituye al marcador del controlador en sus rutas. */
  name: string;
  /**
   * Lo que da por hecho que es del marco: si algo del proyecto se llama así, no vale. Atributos,
   * salvo `base`, que son clases.
   */
  guards: { marker: string[]; base: string[]; routes: string[]; area: string[] };
  /** Algo del marco se ha escrito con su espacio de nombres entero. */
  isQualified: boolean;
}

export interface ScopedAction {
  symbol: SymbolId;
  /** Lo que sustituye a `[action]`. */
  name: string;
  /** El escrito con constantes, que solo sabe leer el enlazador; `name` queda de repuesto. */
  nameTemplate?: RouteTemplate;
  /** El nombre está escrito en un atributo: lo hereda quien sustituya al método. */
  isRenamed?: boolean;
  /**
   * El tipo de cada parámetro, escrito siempre igual, para saber qué método sustituye a cuál; `null`
   * si depende de un parámetro de tipo.
   */
  signature?: (string | null)[];
  verbs: { method: Endpoint["method"]; template: RouteTemplate | null; isUnknown: boolean }[];
  routes: RouteTemplate[];
  isExcluded: boolean;
  guards: string[];
  isQualified: boolean;
  span: Span;
}

/** Una ruta declarada con una llamada, en un enrutador de este archivo. */
export interface ScopedRoute {
  /** `null`: la aplicación misma. */
  router: string | null;
  method: Endpoint["method"];
  template: RouteTemplate;
  handler: RawReference | null;
  isExact: boolean;
  /** Desde dónde se leen los nombres de la ruta. */
  from: ModuleId | SymbolId;
  /** Tipos que da por hechos que son del marco. */
  guards: string[];
  span: Span;
}

export interface ScopedMount {
  /** Dónde se monta. `null`: en la aplicación. */
  router: string | null;
  /** Un enrutador de este archivo, o el del método al que se le entrega. */
  child: { kind: "router"; name: string } | { kind: "call"; reference: RawReference };
  template: RouteTemplate | null;
  from: ModuleId | SymbolId;
  /** Se le ha asignado otro sitio: el prefijo ya no es seguro. */
  isDoubtful?: boolean;
  /** El enrutador `child` es lo que devuelve esta llamada hecha sobre `router`. */
  result?: RawReference;
  /** El método `child` se pasa a una rama que no se entiende, o se llama desde ella. */
  isBranch?: boolean;
  /**
   * `child` es la tubería del `Configure` de ese método. Es la aplicación solo si su clase es de
   * arranque y nadie en el proyecto llama al método ni lo pasa a otro sitio.
   */
  host?: SymbolId;
}

/** Un paso desde lo que se recibe: un prefijo escrito, o una llamada que devuelve con los suyos. */
export type ScopedStep = { template: RouteTemplate } | { call: RawReference };

/**
 * Lo que devuelve un método que recibe un sitio de rutas: ese mismo, tras los pasos que le haya
 * dado, en orden. `isDoubtful`: no se sabe seguro que sea eso.
 */
export interface ScopedReturn {
  symbol: SymbolId;
  steps: ScopedStep[];
  isDoubtful: boolean;
}

/** Lo que el enlazador tiene que saber del marco web, y no lo nombra él. */
export interface ScopedFramework {
  name: string;
  /** El espacio de nombres sin el que sus atributos y clases base no se sabe que lo sean. */
  space: string;
  /** Con lo que acaba el nombre de una clase de atributo. */
  attributeSuffix: string;
  /** Los marcadores de una plantilla, en minúsculas. */
  slots: { controller: string; action: string; area: string };
}

export interface ScopedRoutes {
  framework: ScopedFramework;
  /** Las constantes de texto, que pueden ser una ruta. */
  constants: { symbol: SymbolId; pieces: PathPiece[] }[];
  controllers: ScopedController[];
  actions: ScopedAction[];
  routes: ScopedRoute[];
  mounts: ScopedMount[];
  returns: ScopedReturn[];
  /**
   * Las clases que dicen ser de arranque. `base`: lo dicen por heredar de ese tipo, que no vale si el
   * proyecto tiene uno con ese nombre; `null`: no hay esa duda.
   */
  startups?: { symbol: SymbolId; base: string | null }[];
  /** Los tipos a los que se les pide que arranquen la aplicación. */
  started?: { type: TypeRef; from: ModuleId | SymbolId }[];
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
    /** De un paquete traído entero se llega a sus submódulos por sus nombres: `a.b.f()`. */
    bindsSubmodules?: boolean;
  };
  /** Los verbos que contesta un símbolo cuando atiende como vista. */
  verbs?: RawVerbs[];
  scoped?: ScopedModule;
}

export interface RawVerbs {
  symbol: SymbolId;
  methods: Endpoint["method"][];
  /** La lista está escrita de forma que no se lee: puede ser cualquiera. */
  isUnknown?: boolean;
}

/** Lo que unos verbos dicen además, sin cambiar el contrato. */
export type HintedVerbs = RawVerbs & {
  /**
   * Es la lista que escribe la clase, y solo cuenta en las rutas de ese marco: en ellas sustituye a
   * los nombres de sus métodos, y en las demás no se mira.
   */
  onlyFor?: string;
};

/** Lo que un adaptador puede decirle además al enlazador, sin cambiar el contrato. */
export interface LinkHints {
  /** Lo que guarda una función sin ser una, como un campo con una flecha: puede atender una ruta. */
  callables?: SymbolId[];
  /**
   * Otros nombres del módulo para un enrutador, como `const api = router`, o para algo importado, del
   * que el adaptador no sabe si lo es.
   */
  aliases?: RawAlias[];
  /** Lo que es lo que da una llamada, como `const a = crear()`: su enrutador es el que devuelva. */
  made?: RawMade[];
  /**
   * Las funciones de las que se ve qué enrutador devuelven, o que devuelven lo que reciben: eso es
   * lo que da llamarlas.
   */
  returned?: string[];
  /**
   * Nombres cuyo valor no es seguro: funciones que además pueden devolver otra cosa, y otros nombres
   * a los que se les dan dos. Lo que llegue por ellos es probable.
   */
  unsure?: string[];
  /**
   * El único enrutador de una función que recibe algo y no se ve que lo devuelva: no lleva su nombre,
   * y lo que dé llamarla puede ser él.
   */
  sole?: RawSole[];
  /** Las funciones que devuelven lo que da llamar a otra: su enrutador es el de esa. */
  forwards?: RawForward[];
  /** Nombres que son una función envuelta por un ayudante de plugins. */
  plugins?: RawPlugin[];
  /** Las clases con rutas propias o heredables. */
  classes?: RawClass[];
  /** Hay rutas escritas que no se han podido colocar. */
  unread?: boolean;
  /**
   * Partes de un tipo escrito en varias que no dicen su visibilidad: es la de las que la escriben.
   */
  unwritten?: SymbolId[];
}

export interface RawForward {
  /** La función que devuelve. */
  name: string;
  /** A quién llama, como se escribe. */
  maker: string;
  /** Puede devolver otra cosa: lo que dé no es seguro. */
  isUnsure?: boolean;
}

export interface RawPlugin {
  /** El nombre del enrutador o con el que sale del módulo. */
  name: string;
  /** La función que envuelve: montar `name` es montarla. */
  of: string;
  /** El prefijo de quien la registra le vale. Si no, se ignora. */
  keepsPrefix?: boolean;
  /** No se sabe si le vale. */
  isOpen?: boolean;
}

export interface RawClass {
  symbol: SymbolId;
  /** El enrutador de sus rutas, si es un controlador que hereda. */
  router: string | null;
  /** Sus prefijos, uno por cada ruta de la clase. */
  bases: { path: string; isExact: boolean }[];
  /** Sus rutas, sin prefijo. */
  routes: {
    member: SymbolId;
    method: Endpoint["method"];
    path: string;
    rawPath: string;
    isExact: boolean;
    span: Span;
  }[];
}

export interface RawSole {
  maker: string;
  name: string;
}

export interface RawMade {
  /** El enrutador que es, o el nombre con el que sale del módulo. */
  name: string;
  /** La función que se llama, como se escribe: `crear` o `C.crear`. */
  maker: string;
  /** Sale del módulo sin ser un símbolo, como `exports.x = crear()`. */
  isExport?: boolean;
  /** Lo que lo guarda recibe más de un valor: ninguna de sus rutas es segura. */
  isUnsure?: boolean;
}

/**
 * Nombres de nombres que se siguen: en círculo no llevan a nada. Está aquí porque es lo único que ven
 * a la vez los adaptadores y el enlazador.
 */
export const MAX_ALIASES = 16;

/** Lo que un montaje dice además, sin cambiar el contrato. */
export type HintedMount = RawMount & {
  /** Solo cuenta si nada dice qué prefijo se pone. */
  isGuess?: boolean;
  /** Lo que se monta es lo que da una llamada. */
  isResult?: boolean;
  /** `f(app)`: solo cuenta si `f` no dice ya qué recibe. */
  isHanded?: boolean;
  /** Va envuelto en otra cosa: solo cuenta si no está montado en otro sitio. */
  isWrapped?: boolean;
};

export interface RawAlias {
  name: string;
  /** A qué enrutador del módulo, o a qué importado, se refiere. */
  of: string;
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
  /** Solo es una ruta si el enrutador resulta ser de este marco: en los demás, eso no la declara. */
  requiredFramework?: string;
};

/** Lo que un endpoint dice además, sin cambiar el contrato. */
export type HintedEndpoint = ExtractedEndpoint & {
  /** Se declara en lo que recibe una función: sin saber de qué es, se avisa de que puede faltar. */
  isReceived?: boolean;
  /** Y el archivo no importa su marco: solo se avisa si el proyecto tiene alguna aplicación. */
  isBare?: boolean;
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
  /** Cuántos argumentos genéricos lleva el nombre. */
  arity?: number;
  /** Cuántos argumentos se le pasan: sirve para elegir entre varios del mismo nombre. */
  args?: number;
  /** Los miembros por los que se pasa desde el receptor hasta lo que se llama. */
  through?: string[];
  /** Los argumentos genéricos del tipo del receptor, si tiene. */
  receiverArity?: number;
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
