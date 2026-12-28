// Lo que se le quita al texto antes de leerlo, sin cambiar su largo ni sus líneas.

/** Solo un archivo que abre un conflicto: `=======` suelto puede ser otra cosa. */
const CONFLICT = /^\uFEFF?<{7}(?:[ \t\r]|$)/m;

/** Los siete signos de la marca, sin lo que la sigue. */
const MARK = /^(\uFEFF?)(?:<{7}|\|{7}|={7}|>{7})(?=[ \t\r]|$)/gm;

/**
 * El árbol se recupera mal de una marca y se traga la declaración que le sigue (3.9, fallo 11). Solo
 * se cambian sus siete signos: el `)` sigue dando error donde había código, y el `//` convierte el
 * resto de la línea en comentario. Dentro de una plantilla, una cadena o un comentario no se quita
 * nada que los cierre, así que el código válido se lee igual.
 */
export const prepare = (source: string): string =>
  source.includes("<<<<<<<") && CONFLICT.test(source) ? source.replace(MARK, "$1)//    ") : source;
