/**
 * Textos de un proyecto abierto y de sus pantallas de análisis.
 * Se importa desde sus pantallas y no se junta con `es` (ver `es.ts`).
 */
import type { CoverageReason, Diagnostic, FailReason, LanguageId, SkipReason } from "@glosa/engine";
import { languageNames, listed, supported } from "./es";

export { languageNames };

export const projectTexts = {
  metaTitle: "Proyecto · Glosa",
  loading: "Cargando…",
  stuck:
    "Está tardando más de la cuenta. Si no cambia, recarga la página; si sigue igual, comprueba la conexión.",
  none: "No hay ningún proyecto abierto",
  noneBody: "Abre uno desde el inicio. Los guardados están allí.",
  home: "Volver al inicio",
  other: "Abrir otro proyecto",
} as const;

/** Guardar y abrir lo guardado, ya dentro del proyecto. La lista de la portada está en `es`. */
export const savedProjectTexts = {
  confirmThis: "¿Borrar este proyecto guardado y su código? No se puede deshacer.",
  saving: "Guardando en este navegador…",
  done: "Guardado en este navegador.",
  quota:
    "No se ha guardado: no queda sitio en el navegador. Puedes seguir usando el proyecto. Para hacer sitio, borra algún guardado desde el inicio.",
  blocked:
    "No se ha guardado: el navegador no lo permite (modo privado o almacenamiento bloqueado). Puedes seguir usando el proyecto.",
  tooLarge:
    "No se ha guardado: el proyecto es demasiado grande para guardarlo en el navegador. Puedes seguir usándolo.",
  opening: "Abriendo el proyecto guardado…",
  openingLabel: "Proyecto guardado",
  missing: "Este proyecto ya no está guardado",
  forgotten: "Este proyecto ya no está en memoria",
  forgottenBody: "Ábrelo desde el inicio.",
  removedElsewhere:
    "Este proyecto se ha borrado en otra pestaña y ya no está guardado. Lo que ves está solo en memoria: se pierde al cerrar o recargar, y puede perderse al abrir otro proyecto.",
  missingBody: "Se ha borrado, quizá desde otra pestaña, o no llegó a guardarse.",
  unreadable: "No se puede abrir este proyecto guardado",
  reasons: {
    "stored-version":
      "Es de otra versión de Glosa. Puede bastar con recargar la página. Si sigue igual, bórralo y vuelve a analizar el proyecto.",
    "stored-invalid": "Está dañado. Bórralo y vuelve a analizar el proyecto.",
    storage: "El navegador no deja leer lo guardado. Cierra otras pestañas de Glosa y recarga.",
    failed: "Ha fallado algo al comprobarlo. Recarga la página.",
  },
} as const;

export const reviewTexts = {
  metaTitle: "Revisión · Glosa",
  title: "Revisa qué se va a leer",
  included: (count: number, files: string, size: string) =>
    `${count === 1 ? "Se va" : "Se van"} a leer ${files}, ${size} en total.`,
  ignored: (count: number, files: string) =>
    `${count === 1 ? "Se ignora" : "Se ignoran"} ${files}.`,
  omitted: (count: number, folders: string) =>
    `Además, hay ${folders} que no se ${count === 1 ? "ha" : "han"} recorrido.`,
  analyze: "Analizar",
  reset: "Volver a lo propuesto",
  stale: "El resumen es de la selección anterior. Analiza otra vez para actualizarlo.",
  tooMany: (count: string, max: string) =>
    `Hay ${count} archivos incluidos y el máximo es ${max}. Excluye carpetas para seguir.`,
  nothing: `No hay código compatible. Se admiten ${supported()}: incluye algún archivo o abre otro proyecto.`,
  tree: "Carpetas y archivos",
  toggle: (path: string) => `Leer ${path}`,
  expand: (path: string) => `Carpeta ${path}`,
  folderCount: (included: string, total: string) => `${included} de ${total}`,
  notWalked: (reason: string) => `no se ha recorrido: ${reason}`,
  locked: "no se puede incluir",
  more: (left: string) => `Ver más (quedan ${left})`,
  empty: "No hay ningún archivo.",
  notices: "Avisos",
} as const;

export const analysisTexts = {
  title: "Analizando",
  phases: {
    start: "Preparando el análisis",
    read: "Leyendo",
    load: "Cargando el analizador",
    parse: "Analizando",
    link: "Uniendo los archivos",
    generate: "Preparando el resumen",
  },
  count: (done: string, total: string) =>
    `${done} de ${total} ${total === "1" ? "archivo" : "archivos"}.`,
  cancel: "Cancelar",
  label: "Progreso del análisis",
  announce: (phase: string, percent: number) => `${phase}, ${percent} %.`,
  avoided: "Se ha vuelto a empezar, saltando estos archivos:",
  culprits: "Estos archivos detenían el analizador:",
  failedTitle: "El análisis no ha terminado",
  retry: "Reintentar",
  back: "Volver a la revisión",
} as const;

export const summaryTexts = {
  metaTitle: "Resumen · Glosa",
  title: "Resumen",
  truncated:
    "Resultado parcial: el análisis se ha cortado al llegar al tiempo máximo. Excluye carpetas y analiza otra vez para verlo entero.",
  read: "Archivos leídos",
  others: "Configuración y documentos",
  found: "Lo que hay",
  symbols: "Símbolos",
  endpoints: "Endpoints",
  relations: "Relaciones",
  documentation: "Documentación",
  documented: (percent: number, documented: string, total: string) =>
    `${percent} % documentado: ${documented} de ${total} ${
      total === "1" ? "símbolo público" : "símbolos públicos"
    }.`,
  nothingPublic: "No hay nada público que documentar.",
  notices: "Avisos",
  noNotices: "Sin avisos.",
  files: (count: string) => `Ver los archivos (${count})`,
  more: (left: string) => `Ver más (quedan ${left})`,
} as const;

export const coverageTexts = {
  metaTitle: "Cobertura · Glosa",
  title: "Cobertura",
  total: (percent: number, documented: string, total: string) =>
    `${percent} % documentado: ${documented} de ${total}.`,
  of: (documented: string, total: string) => `${documented} de ${total}`,
  modules: "Por módulo",
  module: "Módulo",
  percent: "Hecho",
  count: "Cuenta",
  missing: "Por documentar",
  missingNote: "De más a menos importante: empieza por arriba.",
  complete: "Todo lo público está documentado",
  completeRead: "Todo lo público de lo que se ha leído está documentado",
  why: (reasons: string[]) =>
    reasons.length === 0 ? "" : `Importa porque ${new Intl.ListFormat("es").format(reasons)}.`,
  reasons: {
    exported: "se exporta",
    endpoint: "atiende un endpoint",
    called: "se llama desde otras partes",
    complex: "tiene muchos caminos",
  } satisfies Record<CoverageReason, string>,
} as const;

/** Con ellos, no encontrar algo no quiere decir que no esté. */
export const someUnread = (count: number) =>
  count === 1
    ? "1 archivo de código no se ha podido leer: lo que tenga dentro no está aquí."
    : `${count.toLocaleString("es")} archivos de código no se han podido leer: lo que tengan dentro no está aquí.`;

export const unitTexts = {
  file: (count: number, shown: string) => `${shown} ${count === 1 ? "archivo" : "archivos"}`,
  folder: (count: number, shown: string) => `${shown} ${count === 1 ? "carpeta" : "carpetas"}`,
} as const;

export const skipReasonTexts = {
  gitignore: "lo descarta .gitignore",
  dependency: "dependencias",
  generated: "archivos generados",
  binary: "binario",
  "too-large": "más de 1 MB",
  unsupported: "lenguaje no admitido todavía",
  "unsafe-path": "ruta no segura",
  "secret-file": "puede tener claves",
  "user-excluded": "lo has excluido",
  limit: "fuera del límite",
} satisfies Record<SkipReason, string>;

export const failReasonTexts = {
  timeout: "tardaba demasiado",
  crashed: "rompía el analizador",
  "read-error": "no se ha podido leer",
  "grammar-unavailable": "no se ha podido cargar el analizador de su lenguaje",
  "adapter-failure": "no se ha podido analizar",
} satisfies Record<FailReason, string>;

const namesOf = (languages: readonly LanguageId[]) =>
  listed(
    languages.map((language) => (languageNames as Record<string, string>)[language] ?? language),
  );

/** El motivo de un archivo concreto: si falta una gramática, se dice de qué lenguaje. */
export const failReasonText = (reason: FailReason, language: LanguageId | null) =>
  reason === "grammar-unavailable" && language
    ? `no se ha podido cargar el analizador de ${namesOf([language])}`
    : failReasonTexts[reason];

export const grammarNotice = (languages: readonly LanguageId[]) =>
  `No se ha podido cargar el analizador de ${namesOf(languages)}. Comprueba la conexión y analiza otra vez.`;

/** Cuando no se ha podido leer el código: sin cifras ni vacíos que parezcan un resultado. */
export const unreadNotice = (languages: readonly LanguageId[], testsRead = false) =>
  `No se ha podido analizar ningún archivo de código${testsRead ? ", sin contar las pruebas" : ""}, así que no se sabe qué hay dentro.${
    languages.length > 0 ? ` ${grammarNotice(languages)}` : ""
  }`;

export const diagnosticTexts = {
  "syntax-error": "Hay errores de sintaxis. Se ha recogido lo que se ha podido leer.",
  "parse-timeout": "Tardaban demasiado en analizarse y se han saltado.",
  "file-too-large": "Pasan de 1 MB y no se han leído.",
  "limit-reached": "Se ha llegado a un límite del análisis.",
  "unresolved-import": "Hay importaciones que no se han podido localizar.",
  "secret-redacted": "Se han tapado valores que parecen claves.",
  "adapter-failure": "No se han podido analizar.",
  "parse-crashed": "Rompían el analizador y se han saltado.",
  "grammar-unavailable":
    "No se ha podido cargar el analizador de su lenguaje. Comprueba la conexión y analiza otra vez.",
  "read-error": "No se han podido leer.",
  "unsafe-path": "Hay rutas rechazadas por seguridad: no se leen.",
  "manifest-invalid": "No se han podido interpretar: faltan sus datos del proyecto.",
  "schema-unsupported":
    "Hay partes de la base de datos que no se han podido interpretar: pueden faltar tablas, campos o relaciones.",
} satisfies Record<Diagnostic["code"], string>;

/** Los `read-error` que no son un fallo al leer. */
export const readTexts = {
  repeated: "Hay rutas repetidas: de cada una se ha leído la última copia.",
  binary: "Por dentro son binarios y no se han leído.",
} as const;

/** Los valores de `params.limit`. Una prueba busca en el motor que no falte ninguno. */
export const limitTexts = {
  gitignore: "Hay demasiadas reglas de .gitignore: algunas no se han aplicado.",
  "included-files": "Hay más de 5.000 archivos incluidos.",
  "total-time": "Se ha agotado el tiempo del análisis: faltan archivos.",
  symbols: "Demasiados símbolos en un archivo: faltan algunos.",
  depth: "Hay declaraciones demasiado anidadas: faltan las de más adentro.",
  references: "Demasiadas referencias en un archivo: faltan algunas.",
  endpoints: "Demasiadas rutas: faltan algunos endpoints.",
  "unread-routes": "Puede faltar algún endpoint: hay rutas que no se han podido leer.",
  entities: "Demasiadas tablas: faltan algunas.",
  "entity-fields": "Hay tablas con demasiados campos: faltan algunos.",
  relations: "Demasiadas relaciones: faltan algunas.",
  "unresolved-imports": "Hay más importaciones sin localizar de las que se apuntan.",
  "link-steps": "El proyecto es demasiado enrevesado para seguir todas sus relaciones.",
  "call-targets": "Hay llamadas con demasiados destinos posibles: no se lista ninguno.",
  manifests: "Demasiados manifiestos o demasiado grandes: faltan datos del proyecto.",
  "compose-include":
    "Un Compose trae otros archivos con «include», que no se ha seguido: pueden faltar servicios y variables.",
} as Record<string, string>;
