/** Textos de la pantalla de diagramas: se cargan con ella, no con la portada. */
import type { DiagramGraph } from "@glosa/engine";
import { supported } from "./es";

type NodeType = DiagramGraph["nodes"][number]["type"];
type Kind = DiagramGraph["kind"];

const counted = (count: number, one: string) =>
  `${count.toLocaleString("es")} ${one}${count === 1 ? "" : "s"}`;

export const diagramTexts = {
  metaTitle: "Diagramas · Glosa",
  title: "Diagramas",
  typeNav: "Tipo de diagrama",
  typeNames: {
    dependencies: "Dependencias",
    classes: "Clases",
    calls: "Llamadas",
    entities: "Entidades",
    architecture: "Arquitectura",
  } satisfies Record<Kind, string>,
  glosses: {
    dependencies: "Qué módulo importa a cuál.",
    classes: "Qué clase hereda o implementa a cuál, con sus miembros.",
    calls: "Qué llama una función y quién la llama.",
    entities: "Las tablas de Prisma y SQL, y cómo se relacionan.",
    architecture: "Las partes del proyecto y los servicios de Docker.",
  } satisfies Record<Kind, string>,
  labels: {
    dependencies: "Diagrama de dependencias",
    classes: "Diagrama de clases",
    calls: "Diagrama de llamadas",
    entities: "Diagrama de entidades",
    architecture: "Diagrama de arquitectura",
  } satisfies Record<Kind, string>,
  broken: "El enlace no se entiende: se enseña el diagrama por defecto.",
  ignored: {
    type: "El enlace pide un tipo de diagrama que no existe: se enseña el de dependencias.",
    folder: "La carpeta del enlace no está en este diagrama: se enseña todo el proyecto.",
    depth: "La profundidad del enlace no vale: se usa 2.",
    way: "El sentido del enlace no vale: se usan los dos.",
  },

  filters: "Filtros",
  filtersSet: (count: number) =>
    count === 0 ? "Filtros: ninguno puesto" : `Filtros: ${counted(count, "puesto")}`,
  folder: "Carpeta",
  wholeProject: "Todo el proyecto",
  tests: "Incluir archivos de prueba",
  external: "Enseñar paquetes externos",
  related: "Solo clases con relaciones",
  depth: "Profundidad",
  way: "Sentido",
  ways: {
    both: "Quién la llama y a quién llama",
    callees: "A quién llama",
    callers: "Quién la llama",
  },

  pickFunction: "Función de la que partir",
  pickOther: "Cambiar de función",
  preparingFunctions: "Preparando la lista de funciones…",
  noFunctions: "No hay funciones ni métodos que dibujar.",
  functionsFailed: "No se ha podido preparar la lista de funciones.",
  matches: (count: number, shown: string, most: number) =>
    count === 0
      ? "Ninguna función coincide."
      : `${shown} ${count === 1 ? "coincide" : "coinciden"}${count > most ? `; salen las ${most} primeras` : ""}.`,
  matchList: "Funciones que coinciden",
  noMatchSeen: "Ninguna función coincide, sin contar las pruebas.",
  testFunctions: "Las funciones y los métodos están en archivos de prueba, y ahora no salen.",
  static: "estático",
  proposed: "Las que más relaciones tienen",
  chosen: "Llamadas de",
  missingFunction: "La función de este enlace no está en el proyecto. Elige otra.",
  notAFunction: "El enlace no apunta a una función ni a un método. Elige uno.",
  testFunction: "La función está en un archivo de prueba, y ahora no salen.",

  summary: (nodes: number, edges: number) =>
    `${counted(nodes, "caja")} y ${counted(edges, "línea")}.`,
  nothingHidden: "Ninguna caja ni línea se oculta por tamaño.",
  hidden: (nodes: number, edges: number) => {
    const parts = [
      { count: nodes, one: "caja" },
      { count: edges, one: "línea" },
    ].filter(({ count }) => count > 0);
    const verb = parts.length === 1 && parts[0]?.count === 1 ? "Se oculta" : "Se ocultan";
    return `${verb} ${parts.map(({ count, one }) => counted(count, one)).join(" y ")}.`;
  },
  seeHidden: "Para verlo, abre un grupo o elige una carpeta.",
  seeHiddenCalls: "Para verlo, abre un grupo, baja la profundidad o elige un solo sentido.",
  seeHiddenArchitecture:
    "La arquitectura no se puede abrir: hay demasiadas partes para una sola vista.",
  updating: "Preparando el diagrama nuevo…",
  preparing: "Preparando el diagrama…",
  placing: "Colocando el diagrama…",
  placingLabel: "Colocación del diagrama",
  cancel: "Cancelar",
  again: "Colocar otra vez",
  cancelled: "Has parado la colocación. Abajo tienes las relaciones en una tabla.",
  timeout:
    "El dibujo ha tardado más de 5 segundos en colocarse y se ha parado. Abajo tienes las relaciones en una tabla.",
  failed: "No se ha podido colocar el dibujo. Abajo tienes las relaciones en una tabla.",
  unprepared: "No se ha podido preparar el diagrama.",
  retry: "Reintentar",
  empty: `No hay módulos que dibujar. Hace falta al menos un archivo de ${supported("disjunction")} que se haya podido leer y que no sea de pruebas.`,
  emptyFolder: "En esta carpeta no hay nada de este diagrama.",
  nothing: "No hay nada que dibujar con estos filtros.",
  onlyTestsInFolder: "En esta carpeta solo hay archivos de prueba, y ahora no salen.",
  testTables: (folder: boolean) =>
    `Las tablas ${folder ? "de esta carpeta" : "del proyecto"} están en archivos de prueba, y ahora no salen.`,
  testClasses: (folder: boolean) =>
    `Las clases, interfaces, registros, estructuras y enumeraciones ${folder ? "de esta carpeta" : "del proyecto"} están en archivos de prueba, y ahora no salen.`,
  testsNotSeen: "Las pruebas no se han mirado.",
  testsAndExamplesNotSeen: "Las carpetas de pruebas y de ejemplos no se han mirado.",
  noImports: "Ningún archivo importa otro.",
  noImportsInFolder: "Ningún archivo de esta carpeta importa otro de ella.",
  noClasses: "No hay clases, interfaces, registros, estructuras ni enumeraciones.",
  noClassesInFolder:
    "En esta carpeta no hay clases, interfaces, registros, estructuras ni enumeraciones.",
  noRelatedClasses: "Ninguna clase hereda ni implementa otra.",
  noRelatedInFolder: "Ninguna clase de esta carpeta hereda ni implementa otra de ella.",
  lonely: {
    both: "No se ha visto ninguna llamada directa entre ella y el resto del proyecto, con estos filtros.",
    callers: "No se ha visto ninguna llamada directa hacia ella, con estos filtros.",
    callees: "No se ha visto que llame directamente a nada del proyecto, con estos filtros.",
  },
  directOnly: "Pasar una función como valor no cuenta como llamada.",
  noSchema: "No hay Prisma ni SQL.",
  noTables:
    "No se ha sacado ninguna tabla de los archivos de Prisma o SQL. Si guardaste este proyecto con una versión anterior de Glosa, vuelve a analizarlo.",
  noArchitecture: "No hay código ni servicios de Docker que dibujar.",
  removeFolder: "Quitar la carpeta",
  includeTests: "Incluir archivos de prueba",
  showAllClasses: "Enseñar todas las clases",
  includePossible: "Incluir llamadas con varios destinos posibles",
  bothWays: "Ver las dos direcciones",
  asTable: "Ver como tabla",
  asDrawing: "Ver el dibujo",
  folders: (count: number) =>
    `Carpetas que se pueden abrir o cerrar: ${count.toLocaleString("es")}`,
  open: "Abrir",
  close: "Cerrar",
  regroup: "Volver al agrupado automático",

  cycles: "Ciclos de imports",
  noCycles: (tests: boolean) =>
    `${tests ? "Sin contar las pruebas, no" : "No"} hay ciclos: ningún módulo acaba importándose a sí mismo.`,
  noCyclesInFolder: (count: number, tests: boolean) =>
    `Ningún ciclo pasa por esta carpeta; en el proyecto hay ${count.toLocaleString("es")}${tests ? ", sin contar las pruebas" : ""}.`,
  possibleNotCounted: "Los imports posibles no cuentan para los ciclos.",
  /** Cuando además hay imports deducidos: van discontinuos y sí cuentan. */
  severalNotCounted:
    "Los imports con varios destinos posibles no cuentan para los ciclos; los deducidos, sí.",
  cyclesNote: (count: number, folder: boolean) =>
    `${counted(count, "ciclo")}${folder ? ` ${count === 1 ? "pasa" : "pasan"} por esta carpeta` : ""}, de mayor a menor. Elige uno para destacarlo en el dibujo.`,
  cycleOf: (count: number) => `Ciclo de ${counted(count, "módulo")}:`,
  andMore: (count: string) => `y ${count} más`,
  showAll: "Dejar de destacar",

  /** De las líneas discontinuas: las deducidas y las que tienen varios destinos posibles. */
  ambiguous: {
    dependencies:
      "Las líneas discontinuas son posibles, no seguras: el análisis ha deducido a qué archivo apunta el import, o hay más de uno posible.",
    classes:
      "Las líneas discontinuas son posibles, no seguras: el análisis ha deducido de qué tipo se hereda, o hay varios con ese nombre.",
    calls:
      "Las líneas discontinuas son llamadas posibles, no seguras: el análisis ha deducido a cuál van, o hay varias posibles, como en obj.save() cuando varias clases tienen save.",
    architecture:
      "Las líneas discontinuas son posibles, no seguras: el análisis ha deducido a qué archivo apunta el import, o hay más de uno posible.",
  } satisfies Record<Exclude<Kind, "entities">, string>,

  takeAway: "Llevarse el diagrama",
  imageTheme: "Tema de la imagen",
  themes: { light: "Claro", dark: "Oscuro" },
  downloadSvg: "Descargar SVG",
  downloadPng: "Descargar PNG",
  downloadMermaid: "Descargar Mermaid",
  copyMermaid: "Copiar Mermaid",
  copiedMermaid: "Mermaid copiado.",
  saved: (file: string) => `Descargado: ${file}.`,
  drawingPng: "Haciendo el PNG…",
  reduced: (scale: string, width: string, height: string) =>
    `A doble tamaño no cabe: se ha hecho a ${scale} veces, ${width} × ${height} píxeles.`,
  pngFailed: "El navegador no ha podido hacer el PNG. El SVG sale a cualquier tamaño.",
  svgFailed: "No se ha podido escribir el SVG.",
  mermaidFailed: "No se ha podido escribir el Mermaid.",

  zoomIn: "Ampliar",
  zoomOut: "Alejar",
  fit: "Ver entero",
  size: "Tamaño:",
  percent: (scale: number) => `${Math.round(scale * 100)} %`,
  /** Con ratón y teclado. */
  help: "Arrastra para moverlo y usa Ctrl con la rueda para ampliar. Con el teclado: flechas entre cajas, Mayús y flechas entre las unidas, Ctrl y flechas para mover, + y - para el tamaño, 0 para verlo entero.",
  /** Con el dedo. */
  touchHelp: (opens: boolean) =>
    `Con un dedo se desplaza la página y con dos se mueve el dibujo: pellizca para ampliar.${
      opens ? " Toca una caja para ver su documentación." : ""
    }`,
  legend: "Qué significan las líneas",

  /** En el orden en que se lee la caja: así el nombre contiene lo que se ve. */
  box: (name: string, group: string, into: number, out: number, inCycle: boolean) =>
    `${name}.${group && ` ${group}.`} ${into === 1 ? "Entra" : "Entran"} ${into}, ${out === 1 ? "sale" : "salen"} ${out}.${inCycle ? " En un ciclo." : ""}`,
  origin: "Función de partida.",
  whole: "Sin cortar:",
  originKey: "Doble borde: la función de partida.",
  folderName: (name: string) => `Carpeta ${name}`,
  inFolder: "En la carpeta",
  inOtherGroup: "En el grupo",

  from: "De",
  to: "Hacia",
  kind: "Tipo",
  certainty: "Certeza",
  cycle: "Ciclo",
  sure: "Segura",
  possible: "Posible",
  inCycle: "En un ciclo",
  notInCycle: "No",
  relations: "Relaciones",
  noRelations: "No hay relaciones entre estas cajas.",
  isolated: "Cajas sin relaciones",
  contents: "Lo que hay dentro de las cajas",
  times: (count: number) => `×${count}`,
  inside: (count: number) => `${count} dentro`,
  kinds: {
    imports: "Importa",
    extends: "Hereda",
    implements: "Implementa",
    calls: "Llama",
    instantiates: "Crea",
    "one-to-one": "Uno a uno",
    "one-to-many": "Uno a muchos",
    "many-to-many": "Muchos a muchos",
  } as Record<string, string>,
  types: {
    module: "Módulo",
    package: "Paquete",
    folder: "Carpeta",
    part: "Parte",
    service: "Servicio",
    entity: "Tabla",
    class: "Clase",
    interface: "Interfaz",
    struct: "Estructura",
    record: "Registro",
    enum: "Enumeración",
    "enum-member": "Valor de enumeración",
    "type-alias": "Alias de tipo",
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
  } satisfies Record<NodeType, string>,
};
