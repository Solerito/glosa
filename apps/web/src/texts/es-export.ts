/**
 * Textos de «Exportar».
 * Se importa desde sus pantallas y no se junta con `es` (ver `es.ts`).
 */

export const exportTexts = {
  metaTitle: "Exportar · Glosa",
  title: "Exportar",
  lead: "La documentación del proyecto en Markdown, dentro de un .zip. Se prepara en tu navegador.",
  contents: "Lo que lleva el zip",
  indexPage: "La lista de módulos",
  coveragePage: "Cuánto está documentado y qué falta",
  endpointsPage: "Los endpoints encontrados",
  modulePages: (count: number, shown: string) =>
    count === 1 ? "1 página, la de tu único módulo" : `${shown} páginas, una por módulo`,
  noModulePages: "No hay ningún módulo: el zip lleva solo lo de arriba.",
  secrets:
    "En lo que Glosa saca de tu código, las claves que reconoce salen tapadas. Las que estén en el nombre de un archivo o de una carpeta, no: revísalo antes de compartirlo.",
  ownSecrets:
    "Lo que hayas escrito tú en el README, en tu archivo o en el editor, va tal cual, sin tapar nada.",
  secret:
    "El README que va en el zip lleva algo que parece una clave. Revísalo antes de compartirlo.",
  draft: {
    damaged:
      "El borrador guardado no se entiende: el zip lleva el README como sale de primeras, sin tus cambios.",
    unreadable:
      "No se ha podido leer el borrador guardado: el zip lleva el README como sale de primeras, sin tus cambios.",
  },
  readmePage: {
    merge: "El README: el tuyo unido con lo de Glosa",
    new: "El README nuevo",
  },
  includeReadme: {
    merge: "Incluir el README, unido con el tuyo",
    new: "Incluir un README nuevo",
  },
  changeReadme: "Cambiarlo en la sección README",
  emptyReadme: "El README está vacío y no va en el zip.",
  readmeLoading: "Preparando el README…",
  readmeFailed: "No se ha podido preparar el README: el zip se descargará sin él.",
  large:
    "Es un proyecto grande: preparar el zip puede tardar unos segundos y ocupar bastante memoria.",
  counting: "Contando los módulos…",
  countingLabel: "Contenido del zip",
  countFailed: "No se ha podido saber qué lleva. Comprueba la conexión y reintenta.",
  download: "Descargar el .zip",
  cancel: "Cancelar",
  retry: "Reintentar",
  progressLabel: "Preparación del zip",
  preparing: "Preparando las páginas…",
  count: (done: string, total: string) =>
    `${done} de ${total} ${total === "1" ? "archivo" : "archivos"}.`,
  done: "Descargado:",
  failed:
    "No se ha podido preparar el zip; puede haber faltado memoria. El proyecto sigue abierto. Reintenta y, si vuelve a fallar, copia los módulos que necesites desde la referencia.",
} as const;
