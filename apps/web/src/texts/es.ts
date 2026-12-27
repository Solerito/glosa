/**
 * Textos de la portada y de la navegación: esto viaja con la primera carga, así que aquí no entra
 * nada más. Cada pantalla que se carga tarde tiene su archivo, `es-<pantalla>.ts`, que importa ella
 * misma y que no se vuelve a juntar aquí. Las páginas de error tienen lo suyo en `es-shell.ts`.
 * Para una pantalla nueva: archivo nuevo, y su marca en `e2e/bundle.spec.ts`.
 */
import type { LanguageId } from "@glosa/engine";
import type { InputErrorCode } from "../input/sources";
import type { ClientErrorCode } from "../worker/supervisor";

/** Los lenguajes admitidos, escritos una vez: los demás textos los nombran desde aquí. */
export const languageNames = {
  typescript: "TypeScript",
  javascript: "JavaScript",
  python: "Python",
  csharp: "C#",
} satisfies Record<LanguageId, string>;

/** «A, B y C», o con «o». */
export const listed = (names: string[], type: "conjunction" | "disjunction" = "conjunction") =>
  new Intl.ListFormat("es", { type }).format(names);

export const supported = (type?: "conjunction" | "disjunction") =>
  listed(Object.values(languageNames), type);

export const es = {
  meta: {
    title: "Glosa",
    description: "Lee un proyecto de código en tu navegador y prepara su documentación.",
  },
  home: {
    title: "La documentación, al margen de tu código",
    lead: `Glosa lee un proyecto de ${supported("disjunction")} y te dice qué tiene: funciones y clases, endpoints, relaciones y lo que falta por documentar.`,
    privacy:
      "El código se analiza en tu navegador y no se ejecuta. Lo que abres desde tu equipo no se envía a ningún sitio.",
    noScript: "Glosa necesita JavaScript para leer tu proyecto.",
    dropLabel: "Abrir un proyecto",
    drop: "Suelta aquí un .zip o una carpeta",
    dropActive: "Suelta para abrirlo",
    chooseZip: "Elegir un .zip",
    chooseFolder: "Elegir una carpeta",
    sampleLead: "¿No tienes ninguno a mano?",
    sample: "Abrir el ejemplo",
    cancel: "Cancelar",
    retry: "Reintentar",
    repo: {
      address: "O pega un repositorio público de GitHub",
      addressExample: "github.com/usuario/proyecto…",
      ref: "Rama, etiqueta o commit (opcional)",
      refExample: "main…",
      submit: "Abrir repositorio",
      notice: "El servidor de Glosa descarga el repositorio y te lo pasa. No lo guarda.",
      badAddress:
        "No es una dirección de un repositorio de GitHub. Escribe, por ejemplo, github.com/usuario/proyecto.",
      badRef: "No es un nombre de rama válido. Bórralo para usar la rama por defecto.",
      downloaded: (size: string) => `Descargando el repositorio: ${size}.`,
      arrived: "El repositorio ya está abierto.",
      seeProject: "Ver el proyecto",
    },
    opening: {
      zip: "Leyendo el zip…",
      folder: "Leyendo la carpeta…",
      sample: "Descargando el ejemplo…",
      github: "Descargando el repositorio…",
    },
    openingLabel: "Apertura del proyecto",
  },
  header: {
    skip: "Saltar al contenido",
    sections: "Secciones del proyecto",
    index: "Índice",
    close: "Cerrar",
  },
  /** Los nombres de las secciones de un proyecto, en la barra. */
  sections: {
    referencia: "Referencia",
    readme: "README",
    diagramas: "Diagramas",
    cobertura: "Cobertura",
    exportar: "Exportar",
    resumen: "Resumen",
    revision: "Revisión",
  },
  privacy: {
    section: "Privacidad",
  },
  saved: {
    title: "Guardados en este navegador",
    note: "Lo que analizas se guarda solo, sin salir de este equipo. Aquí puedes abrirlo o borrarlo.",
    none: "Todavía no hay ninguno.",
    unavailable: "Este navegador no deja ver ni guardar proyectos ahora mismo.",
    open: "Abrir",
    openNamed: (name: string) => `Abrir ${name}`,
    remove: "Borrar",
    removeNamed: (name: string) => `Borrar ${name}`,
    removeAll: "Borrar todos",
    confirm: (name: string) => `¿Borrar ${name} y su código? No se puede deshacer.`,
    confirmAll: "¿Borrar todos los proyectos guardados y su código? No se puede deshacer.",
    yes: "Sí, borrar",
    no: "No borrar",
    removed: "Borrado.",
    removeFailed: "No se ha podido borrar. Cierra las otras pestañas de Glosa y reintenta.",
    damaged: "Guardado dañado",
    origins: {
      zip: (name: string) => `zip ${name}`,
      folder: (name: string) => `carpeta ${name}`,
      github: (name: string) => `GitHub ${name}`,
      sample: () => "ejemplo",
    },
  },
  errors: {
    "input-unreadable":
      "No se puede leer el zip: está dañado o tiene contraseña. Vuelve a comprimir la carpeta, sin contraseña.",
    "file-unreadable":
      "No se ha podido leer el archivo. Comprueba que sigue en su sitio y vuelve a elegirlo.",
    "input-too-large":
      "Pasa del límite: 50 MB el zip y 300 MB descomprimido. Comprime o elige solo la carpeta que quieras documentar.",
    "too-many-entries":
      "Tiene más de 20.000 archivos y carpetas. Comprime o elige solo la carpeta con el código.",
    "too-many-files": "Hay más de 5.000 archivos incluidos. Excluye carpetas y analiza otra vez.",
    "no-supported-files": `No hay código compatible. Se admiten ${supported()}.`,
    "runtime-unavailable":
      "No se ha podido cargar el analizador. Comprueba la conexión y reintenta.",
    "stored-version": "El proyecto guardado es de otra versión. Ábrelo otra vez.",
    "stored-invalid": "El proyecto guardado está dañado. Ábrelo otra vez.",
    "no-project": "No hay ningún proyecto abierto. Ábrelo otra vez.",
    "layout-timeout": "Colocar el diagrama ha tardado demasiado.",
    internal: "Ha fallado algo dentro del analizador. Reintenta.",
    "worker-start": "No se ha podido arrancar el proceso de análisis. Recarga la página.",
    "load-timeout": "El analizador ha tardado demasiado en cargar. Reintenta.",
    "too-many-restarts":
      "El analizador se ha parado demasiadas veces. Reintenta o excluye carpetas en la revisión.",
    "unsupported-drop": "Suelta un solo .zip o una sola carpeta.",
    "folder-unreadable":
      "No se ha podido leer la carpeta. Comprueba los permisos y vuelve a elegirla.",
    "sample-failed": "No se ha podido descargar el ejemplo. Comprueba la conexión.",
    "engine-unavailable":
      "No se ha podido descargar el analizador. Comprueba la conexión y reintenta.",
    "repo-rejected": "Glosa no ha aceptado la petición. Recarga la página y vuelve a intentarlo.",
    "repo-not-found":
      "No se encuentra el repositorio: o no existe o es privado, y GitHub no dice cuál. Revisa la dirección.",
    "repo-ref-not-found":
      "No se encuentra: puede faltar el repositorio, ser privado o no existir la rama. Revisa la dirección y la rama.",
    "repo-too-large":
      "El repositorio pasa de 40\u00a0MB comprimido. Clónalo y elige solo la carpeta que quieras documentar.",
    "repo-timeout":
      "La descarga ha tardado más de 55\u00a0segundos. Reintenta, o clónalo y ábrelo desde tu equipo.",
    "repo-unavailable": "GitHub no ha respondido bien. Espera un momento y reintenta.",
    "repo-rate-limited": "Demasiadas descargas seguidas. Espera unos minutos y reintenta.",
    "repo-offline": "No hay conexión con Glosa. Comprueba la red y reintenta.",
  } satisfies Record<ClientErrorCode | InputErrorCode, string>,
} as const;
