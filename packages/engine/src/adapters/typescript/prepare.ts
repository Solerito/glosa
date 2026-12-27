// Las marcas de conflicto de Git. Con un `;` delante, la gramática de TypeScript toma `<<<<<<<` por
// unos parámetros de tipo y se traga el resto del archivo; y la función que va justo antes se
// pierde (R19 de la 1.3). Cada marca pasa a ser un `)` suelto, que sigue siendo un error de
// sintaxis pero no se lleva nada más.
const CONFLICT = /^<{7}(?:[ \t\r]|$)/m;
const MARK = /^(?:<{7}|\|{7}|={7}|>{7})(?=[ \t\r]|$)[^\r\n]*/gm;

/** Mide lo mismo y no mueve las líneas. */
export const prepare = (source: string): string =>
  source.includes("<<<<<<<") && CONFLICT.test(source)
    ? source.replace(MARK, (mark) => `)${" ".repeat(mark.length - 1)}`)
    : source;
