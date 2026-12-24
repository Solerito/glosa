/**
 * Textos del editor de README y de su vista previa.
 * Se importa desde sus pantallas y no se junta con `es` (ver `es.ts`).
 */

export const readmeTexts = {
  title: "README",
  metaTitle: "README · Glosa",
  loading: "Redactando el README…",
  loadingLabel: "README",
  failed: "No se ha podido preparar el README. Comprueba la conexión y reintenta.",
  retry: "Reintentar",
  merge: {
    mode: "Qué README quieres",
    modes: {
      merge: {
        name: "Unir con el tuyo",
        what: "Parte del que ya tienes y le añade lo que falta.",
      },
      new: { name: "Hacer uno nuevo", what: "Solo lo de Glosa. El tuyo no cambia." },
    },
    found: (path: string) => `El proyecto ya tiene un README en ${path}.`,
    unreadable: (path: string, reason: string) =>
      `El proyecto tiene un README en ${path}, pero no se ha leído: ${reason}. Solo se puede hacer uno nuevo.`,
    conflict: (paths: string) =>
      `Hay varios README (${paths}) y no se sabe cuál es el tuyo. Solo se puede hacer uno nuevo.`,
    missing: "no está entre los archivos leídos",
    secret:
      "Tu README lleva algo que parece una clave. No se tapa, porque es tu archivo: revísalo antes de compartirlo.",
    badBytes:
      "Tu README tiene caracteres que no son UTF-8 y aparecen como \uFFFD. No saldrán como estaban: guárdalo en UTF-8 y vuelve a analizar.",
    dropped: (count: number) =>
      count === 1
        ? "Se ha descartado 1 elección guardada: el README o las secciones ya no son los mismos."
        : `Se han descartado ${count} elecciones guardadas: el README o las secciones ya no son los mismos.`,
    nothing: "No hay nada que añadir. El resultado es tu README tal cual.",
    summary: (added: number, replaced: number) => {
      const parts: string[] = [];
      if (added > 0) {
        parts.push(
          added === 1 ? "Se añade 1 sección de Glosa." : `Se añaden ${added} secciones de Glosa.`,
        );
      }
      if (replaced > 0) {
        parts.push(
          replaced === 1
            ? "Cambias 1 sección tuya por la generada."
            : `Cambias ${replaced} secciones tuyas por las generadas.`,
        );
      } else parts.push("Lo tuyo no cambia.");
      return parts.join(" ");
    },
    entries: "Secciones del resultado, en su orden",
    origin: { mine: "Solo tuya", both: "En los dos", generated: "Solo de Glosa" },
    kept: "Se queda como está.",
    preamble: "Principio de tu README",
    untitled: "Texto sin título",
    yourTitle: (title: string) => `En la tuya: «${title}»`,
    show: "Ver",
    hide: "Ocultar",
    choiceLabel: (name: string) => `Qué va en ${name}`,
    choices: { existing: "La mía", generated: "La generada", both: "Las dos" },
    adding: { generated: "Añadir", existing: "No añadir" },
    added: (name: string) => `${name} entra en el README.`,
    chosen: (name: string, choice: string) => `${name}: ${choice}.`,
    yours: "La tuya",
    theirs: "La generada",
    notAdded: "No se añade. Sería así:",
    noData: "Glosa no tiene datos para esta sección.",
    coveredBy: (title: string) => `Ya se trata en «${title}».`,
    goTo: (title: string) => `Ir a «${title}»`,
    coverGone: (title: string) => `Lo trataba «${title}», en una sección tuya que ya no entra.`,
    emptied: "La generada está vacía: se queda la tuya.",
    unused: (choice: string) =>
      `Has editado el texto de Glosa y no entra: está elegida «${choice}».`,
    moreTitles: (left: string) => `Ver más subtítulos (quedan ${left})`,
    addedBoth: (name: string) => `${name}: entra junto a la tuya.`,
    addedEmpty: (name: string) => `${name} está vacía: escríbela para que entre.`,
    long: "Es muy larga y no se dibuja sola.",
    draw: "Dibujarla",
    lose: (name: string) => `Antes de cambiar ${name}: se pierde el texto de tu sección.`,
    loseTitles: "Sus subtítulos:",
    loseTopics: "Temas que la tuya ya trataba y que Glosa no añade aparte:",
    loseTopic: (section: string, title: string) => `${section} (bajo «${title}»)`,
    keep: "Seguir con la mía",
    replace: "Sí, usar la generada",
    diff: "Ver diferencias",
    diffHide: "Ocultar diferencias",
    resultShow: "Ver el texto del resultado",
    resultHide: "Ocultar el texto del resultado",
    resultMore: "Ver más del resultado",
  },
  diff: {
    loading: "Comparando…",
    failed: "No se ha podido cargar la comparación. Comprueba la conexión y reintenta.",
    retry: "Reintentar la comparación",
    equal: "Son iguales.",
    spacing: "Dicen lo mismo: solo cambian los espacios finales o los saltos de línea.",
    tooBig:
      "Son demasiado largas o distintas para compararlas línea a línea. Van una debajo de la otra: primero la tuya.",
    sides: { mine: "tuya", generated: "generada", both: "las dos" },
    counts: (mine: number, generated: number) =>
      `Líneas solo en la tuya: ${mine}. Solo en la generada: ${generated}.`,
    fold: (count: number) => `Abrir ${count} líneas iguales`,
    cut: "… (línea cortada)",
    hidden: (left: string) =>
      `Aquí no se ven todas las líneas: faltan ${left}, que siguen en tu archivo y en la generada.`,
    more: (left: string) => `Ver más líneas (quedan ${left})`,
  },
  inSection: (name: string) => `en ${name}`,
  moreSections: (left: string) => `Ver más secciones (quedan ${left})`,
  template: "Plantilla",
  templates: {
    essential: { name: "Esencial", what: "Lo justo para instalar y usar el proyecto." },
    complete: { name: "Completa", what: "Todo lo que se ha encontrado, para trabajar en él." },
    portfolio: { name: "Portfolio", what: "Para enseñarlo, con demo y decisiones técnicas." },
  },
  copy: "Copiar",
  download: "Descargar README.md",
  pendingCount: (count: number) =>
    count === 1 ? "Queda 1 pendiente en el texto." : `Quedan ${count} pendientes en el texto.`,
  /** Como lo escribe el generador. */
  pendingMark: "> **Pendiente:**",
  edit: "Editar",
  view: "Ver",
  up: "Subir",
  down: "Bajar",
  remove: "Quitar",
  add: "Añadir",
  named: (action: string, name: string) => `${action} ${name}`,
  /** El título de la primera sección es el nombre del proyecto. */
  intro: "Título y descripción",
  field: (name: string) => `Markdown de ${name}`,
  emptyText: "Vacía: no sale en el README.",
  outside: "Secciones que no entran",
  noData: "sin datos",
  none: "Has quitado todas las secciones. Añade alguna para tener un README.",
  moved: (name: string, position: number, total: number) =>
    `${name}: posición ${position} de ${total}.`,
  added: (name: string, position: number, total: number) =>
    `${name} añadida en la posición ${position} de ${total}.`,
  removed: (name: string, left: number) =>
    `${name} quitada. ${left === 1 ? "Queda 1 sección" : `Quedan ${left} secciones`}.`,
  notes: (name: string) => `Notas de ${name}`,
  data: "De dónde sale",
  noSources: "Sin datos del proyecto.",
  edited: "Editada a mano. Los datos de partida eran estos:",
  editedPlain: "Editada a mano. No había datos de partida.",
  line: (path: string, line: number) => `${path}, línea ${line}`,
  lines: (path: string, start: number, end: number) => `${path}, líneas ${start} a ${end}`,
  conflict: "No coincide entre archivos.",
  missing: "Falta:",
  omitted: (count: number) =>
    count === 1 ? "1 elemento no cabe." : `${count} elementos no caben.`,
  more: (left: string) => `Ver más datos (quedan ${left})`,
  moreSources: (count: number) => (count === 1 ? "1 origen más" : `${count} orígenes más`),
  revert: "Volver a lo generado",
  revertQuestion: (name: string) =>
    `¿Cambiar tu texto de ${name} por el generado? Lo que escribiste se pierde.`,
  revertNo: "Seguir con mi texto",
  revertYes: "Sí, volver a lo generado",
  draft: {
    idle: "Los cambios se guardan solos en este navegador.",
    saving: "Guardando el borrador…",
    saved: "Borrador guardado.",
    waiting: "El borrador se guardará cuando termine de guardarse el proyecto.",
    noProject:
      "El proyecto no está guardado: tus cambios duran hasta que cierres o recargues la pestaña, o abras otro proyecto.",
    failed:
      "No se ha podido guardar el borrador. Sigue en esta pestaña hasta que la cierres o recargues: copia o descarga el README para no perderlo.",
    gone: "El proyecto guardado ya no está y no se guarda el borrador. Tus cambios duran hasta que cierres o recargues la pestaña, o abras otro proyecto.",
    "too-large":
      "No se guarda el borrador: pasa de un millón de caracteres. Sigue en esta pestaña hasta que la cierres o recargues; acórtalo para que se guarde.",
    near: {
      failed: "Esto no se está guardando. Copia o descarga el README para no perderlo.",
      gone: "Esto no se guarda: el proyecto guardado ya no está.",
      "too-large": "Esto no se guarda: el borrador pasa de un millón de caracteres.",
    },
    damaged: "El borrador guardado no se entiende. Se empieza de nuevo desde lo generado.",
    unreadable: "No se ha podido leer el borrador guardado. Se enseña lo generado.",
  },
} as const;

export const markdownTexts = {
  loading: "Preparando la vista previa…",
  failed: "No se ha podido cargar la vista previa. Comprueba la conexión y reintenta.",
  retry: "Reintentar la vista previa",
  image: (alt: string) => (alt ? `[Imagen: ${alt}]` : "[Imagen sin texto alternativo]"),
  noLink: "(no se puede seguir desde aquí)",
  newTab: "(se abre en otra pestaña)",
  table: "Tabla",
  code: "Bloque de código",
} as const;
