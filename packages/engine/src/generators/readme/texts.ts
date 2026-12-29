// Los textos en español del README. Lo que viene del proyecto no pasa por aquí.
import type { ReadmeSectionId } from "./types";

export const TITLES: Record<Exclude<ReadmeSectionId, "intro">, string> = {
  demo: "Demo",
  stack: "Tecnologías",
  decisions: "Decisiones técnicas",
  requirements: "Requisitos",
  install: "Instalación",
  environment: "Variables de entorno",
  usage: "Uso",
  docker: "Docker",
  tests: "Pruebas",
  endpoints: "Endpoints",
  structure: "Estructura",
  license: "Licencia",
};

/** Los nombres de los requisitos que se saben leer. */
export const REQUIREMENT_NAMES: ReadonlyMap<string, string> = new Map([
  ["node", "Node.js"],
  ["python", "Python"],
  ["dotnet", ".NET"],
]);

const UNREAD = (count: number) =>
  count === 1
    ? "1 archivo de código no se ha podido leer."
    : `${count} archivos de código no se han podido leer.`;

const ELEMENTS = (count: number) =>
  count === 1
    ? "Y 1 elemento más que no cabe aquí."
    : `Y ${count} elementos más que no caben aquí.`;

export const README_TEXTS = {
  pending: "Pendiente",
  lookedIn: "Se ha mirado en",
  anywhere: "los archivos del proyecto",
  notRead: "No se ha leído",
  soughtIn: "Ese dato se busca en",
  cutByTime: "El análisis se cortó por tiempo y falta parte del proyecto.",
  unreadHere: (count: number) => `${UNREAD(count)} Lo que tengan dentro puede faltar aquí.`,
  and: "y",
  /** Delante de un sonido «i». */
  andBeforeI: "e",
  unreadableFolder: "una carpeta sin nombre legible",
  more: (count: number) => `${count} más`,
  omitted: ELEMENTS,
  accordingTo: "según",
  in: "en",
  inRoot: "en la raíz",
  theRoot: "la raíz",
  rootHeading: "En la raíz",
  folderHeading: "En",

  noName: "No se sabe el nombre del proyecto: el título es el nombre con el que se abrió.",
  names: "Nombres encontrados",
  manyNames:
    "Hay nombres distintos: hay que elegir uno. Mientras tanto, el título es el nombre " +
    "con el que se abrió el proyecto.",
  noDescription: "Falta la descripción del proyecto.",
  descriptions: "Descripciones encontradas",
  manyDescriptions: "Hay descripciones distintas: hay que elegir una.",

  noDemo:
    "Falta el enlace a una demo o una captura. Esto no sale del código: hay que escribirlo a mano.",
  noDecisions:
    "Falta contar qué se decidió y por qué. Esto no sale del código: hay que escribirlo a mano.",

  kinds: { language: "Lenguajes", framework: "Frameworks", tool: "Herramientas" },
  noStack: "No se han reconocido lenguajes, frameworks ni herramientas.",
  stackConflict: [
    "Hay versiones distintas de ",
    " en archivos de la misma carpeta: hay que elegir.",
  ] as const,

  versions: "Versiones",
  packageManager: "Gestor de paquetes",
  noRequirements: "No se sabe qué versiones pide el proyecto.",
  requirementConflict: [
    "Hay versiones distintas de ",
    " en la misma carpeta: hay que elegir.",
  ] as const,
  managerConflict: "Hay más de un gestor de paquetes en la misma carpeta: hay que elegir uno.",

  noInstall: "No se sabe cómo se instala el proyecto.",
  installConflict: "Hay más de una forma de instalar en la misma carpeta: hay que elegir una.",
  noManagerIn: [
    "No se sabe con qué gestor de paquetes se instala lo de ",
    ": hay scripts, pero ningún gestor de Node allí ni por encima.",
  ] as const,
  severalInstalls: [
    "Hay varios comandos de instalación en ",
    ": falta decir cuáles hacen falta.",
  ] as const,

  command: "Comando",
  script: "Script",
  runs: "Qué ejecuta",
  noScripts: "No se han encontrado scripts para usar el proyecto.",
  noScriptsManifest:
    "No se han encontrado scripts para usar el proyecto: no hay ningún manifiesto del que se " +
    "sepan leer.",
  // Las frases con nombres en medio van en dos trozos.
  scriptsWithManagers: [
    "Hay más de un gestor de paquetes para los scripts de ",
    ": salen solo con su nombre hasta que se elija uno.",
  ] as const,
  scriptConflict: "Hay scripts con el mismo nombre que hacen cosas distintas: hay que elegir.",

  variable: "Variable",
  example: "Archivo de ejemplo",
  noExample: "Sin ejemplo",
  askedBy: "la pide",
  noVariables: "No se han encontrado variables de entorno.",
  withoutExample: (count: number) =>
    count === 1
      ? "Hay 1 variable que no está en ningún archivo de ejemplo."
      : `Hay ${count} variables que no están en ningún archivo de ejemplo.`,

  service: "Servicio",
  file: "Archivo",
  dockerfiles: "Dockerfiles",
  notLifted: "Servicios que `docker compose up` no levanta",
  onDemand: "Servicios que solo arrancan si se piden",
  otherFiles: "Servicios de otros archivos",
  includeNotFollowed: [
    "El `include` de ",
    " no se ha seguido: puede haber servicios y variables que no salen aquí.",
  ] as const,
  noDocker: "No se han encontrado servicios de Docker ni Dockerfiles.",
  noCompose: [
    "No se sabe cómo levantar los servicios de ",
    ": docker compose up no encuentra por sí solo ninguno de sus archivos.",
  ] as const,

  framework: "Framework",
  howToRun: "Cómo se lanza",
  unknown: "No se sabe",
  scriptNamed: "script",
  noTests: "No se han encontrado pruebas.",
  unknownTests:
    "No se ha reconocido ningún framework de pruebas. Hay un script test o archivos con nombre " +
    "de prueba: hay que decir cómo se lanzan.",
  testsWithoutCommand: ["No se sabe con qué comando se lanzan las pruebas de ", "."] as const,

  method: "Método",
  path: "Ruta",
  noEndpoints: "No se han encontrado endpoints en el código analizado.",
  noEndpointsRead:
    "No se ha podido leer ningún archivo de código, así que no se sabe qué endpoints hay.",
  unread: UNREAD,
  mayMissEndpoints: (count: number) => `Puede faltar alguno: ${UNREAD(count)}`,
  onlyHiddenEndpoints: "No queda ningún endpoint que enseñar.",
  hiddenEndpoints: (count: number) =>
    count === 1
      ? "No sale 1 endpoint de una carpeta de ejemplos, de plantillas, oculta o de datos de prueba."
      : `No salen ${count} endpoints de carpetas de ejemplos, de plantillas, ocultas o de datos de prueba.`,

  files: (count: number) => (count === 1 ? "1 archivo" : `${count} archivos`),
  noStructure: "No se han encontrado carpetas que enseñar.",

  license: "Licencia",
  fullText: "El texto completo está en",
  licenses: "Licencias encontradas",
  noLicense: "No se sabe la licencia.",
  manyLicenses: "Hay licencias distintas: hay que elegir una.",
};
