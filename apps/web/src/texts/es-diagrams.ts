/** Textos de la pantalla de diagramas: se cargan con ella, no con la portada. */
import type { DiagramGraph } from "@glosa/engine";

type NodeType = DiagramGraph["nodes"][number]["type"];

const counted = (count: number, one: string) =>
  `${count.toLocaleString("es")} ${one}${count === 1 ? "" : "s"}`;

export const diagramTexts = {
  metaTitle: "Diagramas · Glosa",
  title: "Diagramas",
  lead: "Qué módulo importa a cuál. No salen los archivos de prueba ni los paquetes externos.",
  label: "Diagrama de dependencias",
  summary: (nodes: number, edges: number) =>
    `${counted(nodes, "caja")} y ${counted(edges, "línea")}.`,
  nothingHidden: "Nada se oculta por tamaño.",
  hidden: (nodes: number, edges: number) =>
    `Se ocultan ${counted(nodes, "caja")} y ${counted(edges, "línea")}.`,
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
  empty:
    "No hay módulos que dibujar. Hace falta al menos un archivo de TypeScript o JavaScript que se haya podido leer y que no sea de pruebas.",
  asTable: "Ver como tabla",
  asDrawing: "Ver el dibujo",
  groupsLater: "Abrir y cerrar carpetas todavía no está disponible.",

  zoomIn: "Ampliar",
  zoomOut: "Alejar",
  fit: "Ver entero",
  size: "Tamaño:",
  percent: (scale: number) => `${Math.round(scale * 100)} %`,
  /** Con ratón y teclado. */
  help: "Arrastra para moverlo y usa Ctrl con la rueda para ampliar. Con el teclado: flechas entre cajas, Mayús y flechas entre las unidas, Ctrl y flechas para mover, + y - para el tamaño, 0 para verlo entero.",
  /** Con el dedo. */
  touchHelp:
    "Con un dedo se desplaza la página y con dos se mueve el dibujo: pellizca para ampliar. Toca una caja para ver su documentación.",
  legend: "Qué significan las líneas",

  /** En el orden en que se lee la caja: así el nombre contiene lo que se ve. */
  box: (name: string, group: string, into: number, out: number, inCycle: boolean) =>
    `${name}.${group && ` ${group}.`} Entran ${into}, salen ${out}.${inCycle ? " En un ciclo." : ""}`,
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
