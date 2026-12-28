/**
 * Textos de la página de privacidad. Su enlace está en `es`.
 * Se importa desde sus pantallas y no se junta con `es` (ver `es.ts`).
 */

export const privacyTexts = {
  title: "Privacidad",
  metaTitle: "Privacidad · Glosa",
  lead: "Glosa lee el código en tu navegador y no lo ejecuta. Esto es lo que se queda, lo que sale y quién lo ve.",
  back: "Volver al proyecto",
  stays: {
    title: "Lo que se queda en tu navegador",
    note: "No sale de este equipo, salvo el historial si tu navegador lo sincroniza.",
    body: [
      "El código, el análisis y lo que exportas o copias.",
      "Cada proyecto que analizas se guarda automáticamente, con su código y lo que cambies en su README, en este navegador, y aparece en la portada. En un equipo compartido, bórralo al terminar.",
      "Lo que va detrás de # en la dirección, como el archivo o la función que estás viendo: el navegador no lo envía al servidor.",
      "Las direcciones que visitas, con los nombres de archivos y funciones que llevan, quedan también en el historial del navegador. «Borrar todo» no las quita: se borran desde el navegador. Si el navegador sincroniza el historial, viajan con él a tu cuenta.",
    ],
  },
  leaves: {
    title: "Lo que sale",
    note: "Va al servidor de Glosa, a GitHub o adonde lleve un enlace que pulses.",
    body: [
      "Al abrir un repositorio de GitHub, el dueño, el nombre y la rama van al servidor de Glosa y de ahí a GitHub. El código del repositorio vuelve en un .zip que pasa por el servidor, sin guardarse.",
      "Un enlace que pulses te lleva a su destino: a GitHub o, dentro de un README que estés viendo, a cualquier sitio o dirección de correo que ponga el texto.",
      "La página pide a Glosa sus propios archivos, entre ellos el analizador de cada lenguaje de tu proyecto: el servidor puede saber qué lenguajes has abierto. No pide nada a otros dominios.",
      "La explicación con IA todavía no existe. Cuando exista, pedirá un código de acceso y avisará antes de enviar nada.",
    ],
  },
  server: {
    title: "Lo que guarda el servidor de Glosa",
    note: "Ni archivos ni proyectos.",
    body: [
      "Al descargar un repositorio, tiene en memoria tu dirección IP para limitar las descargas: cuenta las de los últimos 10\u00a0minutos. Pasado ese tiempo la borra cuando llegan otras descargas, o se pierde al reiniciarse.",
      "De cada descarga registra un código con el resultado y lo que ha tardado. Nada de lo que pediste.",
    ],
  },
  hosting: {
    title: "El alojamiento",
    note: "Fuera del control de Glosa.",
    body: [
      "La web se aloja en Vercel, que como cualquier alojamiento registra las peticiones que recibe, con datos como tu dirección IP y la página pedida.",
      "Su panel puede enseñar la dirección que Glosa pide a GitHub, y esa dirección lleva el dueño, el nombre y la rama del repositorio.",
    ],
  },
  erase: {
    title: "Borrar lo guardado",
    counting: "Contando lo guardado…",
    count: (count: number, shown: string) =>
      count === 1
        ? "Hay 1 proyecto guardado en este navegador."
        : `Hay ${shown} proyectos guardados en este navegador.`,
    none: "No hay ningún proyecto guardado en este navegador, así que no hay nada que borrar.",
    button: "Borrar todo",
    open: "Un proyecto recién analizado seguirá a la vista hasta que cierres o recargues la pestaña; uno recuperado de lo guardado se cierra.",
  },
} as const;
