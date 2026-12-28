/**
 * Textos de la referencia y del buscador.
 * Se importa desde sus pantallas y no se junta con `es` (ver `es.ts`).
 */
import type { Modifier, SymbolKind, Visibility } from "@glosa/engine";

/** Las clases de símbolo cuyo nombre es masculino: lo que se dice de ellas concuerda. */
const MASCULINE: ReadonlySet<SymbolKind> = new Set([
  "record",
  "enum-member",
  "type-alias",
  "method",
  "constructor",
  "field",
  "delegate",
  "event",
  "namespace",
]);
const IN_MASCULINE: Record<string, string> = {
  exportada: "exportado",
  pública: "público",
  protegida: "protegido",
  interna: "interno",
  privada: "privado",
  estática: "estático",
  abstracta: "abstracto",
  asíncrona: "asíncrono",
  generadora: "generador",
  "sustituye a la heredada": "sustituye al heredado",
  sellada: "sellado",
};
export const agreeing = (kind: SymbolKind, word: string) =>
  MASCULINE.has(kind) ? (IN_MASCULINE[word] ?? word) : word;

export const referenceTexts = {
  title: "Referencia",
  metaTitle: "Referencia · Glosa",
  moduleMetaTitle: "Módulo · Glosa",
  symbolMetaTitle: "Símbolo · Glosa",
  loading: "Preparando la referencia…",
  loadingLabel: "Referencia",
  failed: "No se ha podido preparar la referencia. Comprueba la conexión y reintenta.",
  retry: "Reintentar",
  broken: "Ese enlace no lleva a nada",
  brokenBody:
    "No existe en este proyecto. Puede venir de otro análisis, de otro proyecto o estar cortado.",
  brokenHome: "Ir al índice de la referencia",
  home: "Inicio de la referencia",
  breadcrumb: "Dónde estás",
  more: (left: string) => `Ver más (quedan ${left})`,
  endpoints: "Endpoints",
  noEndpoints: "No se ha encontrado ningún endpoint.",
  inferred: "La ruta puede estar incompleta",
  ambiguous: "hay varios candidatos",
  framework: (name: string) => `Marco: ${name}`,
  handler: "Lo atiende",
  noHandler: "No se sabe qué función lo atiende",
  modules: "Módulos",
  noModules: "No hay ningún módulo que enseñar.",
  root: "Carpeta principal",
  symbolCount: (count: number, shown: string) => `${shown} ${count === 1 ? "símbolo" : "símbolos"}`,
  failedModule: (reason: string) => `No se ha podido analizar: ${reason}.`,
  failedDetail: (reason: string) => `falló: ${reason}`,
  syntaxErrors: "Este archivo tiene errores de sintaxis. Se muestra lo que se ha podido leer.",
  imports: "Importa",
  importedBy: "Lo importan",
  // El modelo no dice qué importa un archivo fuera de esto: no se afirma que no importe nada.
  noImports:
    "No se ha visto que importe otro módulo del proyecto ni un paquete externo. Aquí no salen los JSON, las hojas de estilo ni lo que no se ha leído o localizado.",
  noImporters: "Ningún módulo del proyecto lo importa.",
  external: "de fuera del proyecto",
  externalPackage: "de fuera, paquete",
  symbols: "Símbolos",
  noSymbols: "Este módulo no declara ningún símbolo.",
  code: "Código",
  codeLabel: (name: string) => `Código de ${name}`,
  codeStretch: (name: string, start: number, end: number) =>
    `Código de ${name}, líneas ${start} a ${end}`,
  noSource: "El código de este archivo no está disponible.",
  /** La etiqueta va aparte: no se traduce. */
  inheritedDoc: ["Hereda la documentación (", ")."],
  inheritTag: (xml: boolean) => (xml ? "<inheritdoc/>" : "@inheritDoc"),
  githubLines: (start: number, end: number) =>
    start === end ? `, línea ${start}` : `, líneas ${start} a ${end}`,
  seeInCode: (start: number, end: number) =>
    start === end ? `Línea ${start}` : `Líneas ${start} a ${end}`,
  lineCount: (count: number, shown: string) => `${shown} ${count === 1 ? "línea" : "líneas"}`,
  github: "Ver en GitHub",
  githubNote: "Se abre github.com en otra pestaña.",
  signature: "Firma",
  description: "Descripción",
  undocumented: "Sin documentar",
  deprecated: "Obsoleto",
  parameters: "Parámetros",
  noParameters: "No recibe parámetros.",
  noType: "Tipo no escrito",
  optional: "opcional",
  rest: "resto",
  defaultValue: "Por defecto:",
  returns: "Devuelve",
  throws: "Errores que lanza",
  unknownError: "Un error sin tipo escrito",
  examples: "Ejemplos",
  complexity: "Complejidad",
  complexityNote: "Caminos distintos que puede seguir.",
  lines: "Líneas",
  where: "Dónde está",
  modifiersLabel: "Cómo es",
  exported: "exportada",
  notExported: "sin exportar",
  calls: "A quién llama",
  calledBy: (kind: SymbolKind) => (MASCULINE.has(kind) ? "Quién lo llama" : "Quién la llama"),
  certain: "Seguras",
  callDiagram: "Ver sus llamadas en un diagrama",
  possible: "Posibles",
  possibleLink: "posible",
  confidenceNote:
    "Segura: lo escrito en el código identifica el destino. Posible: se ha deducido por el nombre y puede ser otro.",
  noCalls: "No llama a nada que se haya podido reconocer.",
  noCallers: "No se ha visto ninguna llamada en este proyecto.",
  noCallersNote: "Solo se ven las llamadas directas, no los usos como valor.",
  instantiatedBy: "Quién instancia la clase",
  members: "Miembros",
  inherits: "Hereda de",
  inheritedBy: "Heredan de aquí",
  notesLabel:
    "Las notas señalan la primera llamada a cada parte del proyecto y dónde lanza errores.",
  notesCut: (count: number) =>
    `Solo se anotan ${count} sitios: hay más llamadas o errores sin nota.`,
  noteCalls: "Llama a",
  noteMayCall: "Puede llamar a",
  noteThrows: "Lanza",
  noteError: "un error",
  kinds: {
    class: "Clase",
    interface: "Interfaz",
    struct: "Estructura",
    record: "Registro",
    enum: "Enumeración",
    "enum-member": "Valor de enumeración",
    "type-alias": "Tipo",
    function: "Función",
    method: "Método",
    constructor: "Constructor",
    property: "Propiedad",
    field: "Campo",
    constant: "Constante",
    delegate: "Delegado",
    event: "Evento",
    namespace: "Espacio de nombres",
    variable: "Variable",
  } satisfies Record<SymbolKind, string>,
  visibility: {
    public: "pública",
    protected: "protegida",
    internal: "interna",
    private: "privada",
  } satisfies Record<Visibility, string>,
  modifiers: {
    static: "estática",
    abstract: "abstracta",
    async: "asíncrona",
    readonly: "de solo lectura",
    generator: "generadora",
    override: "sustituye a la heredada",
    sealed: "sellada",
    virtual: "virtual",
    partial: "parcial",
  } satisfies Record<Modifier, string>,
} as const;

export const searchTexts = {
  open: "Buscar",
  title: "Buscar en el proyecto",
  label: "Nombre, ruta o resumen",
  close: "Cerrar",
  preparing: "Preparando el buscador…",
  failed: "No se ha podido cargar el buscador. Comprueba la conexión y vuelve a pulsar «Buscar».",
  hint: "Busca funciones, clases, módulos y endpoints. Flechas para moverte, Intro para abrir.",
  results: (count: number, shown: string) => `${shown} ${count === 1 ? "resultado" : "resultados"}`,
  showing: (shown: string, total: string) => `Se ven ${shown} de ${total}.`,
  none: "Nada coincide. Prueba con menos letras o con parte del nombre.",
  more: (left: string) => `Ver más (quedan ${left})`,
  module: "Módulo",
  endpoint: "Endpoint",
  list: "Resultados",
} as const;

export const codeTexts = {
  cut: (left: number) =>
    ` … línea cortada: ${left === 1 ? "falta 1 carácter" : `faltan ${left} caracteres`}`,
} as const;

export const annotatedTexts = {
  line: (line: number) => `Línea ${line}`,
  lines: (start: number, end: number) => `Líneas ${start} a ${end}`,
} as const;

export const copyTexts = {
  button: "Copiar en Markdown",
  done: "Copiado en Markdown.",
  failed: "El navegador no ha dejado copiar. Copia este texto a mano.",
} as const;
