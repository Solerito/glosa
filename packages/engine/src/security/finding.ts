/** Los trozos de una misma clave partida. Dos grupos que resultan ser la misma clave se unen. */
export interface Group {
  into: Group | null;
}

export const newGroup = (): Group => ({ into: null });

/** El grupo en el que ha acabado, acortando el camino para la próxima vez. */
export function rootOf(group: Group): Group {
  let root = group;
  while (root.into) root = root.into;
  let at = group;
  while (at.into && at.into !== root) {
    const next = at.into;
    at.into = root;
    at = next;
  }
  return root;
}

/** Un trozo del texto que hay que tapar. */
export interface Finding {
  start: number;
  end: number;
  /** Los de un mismo secreto partido en varios trozos se cuentan una vez. `null`: es él solo. */
  group: Group | null;
  /** Lo que solo tapa una regla de la 3.8: se une al final, sin tocar lo que ya se tapaba. */
  added?: boolean;
}

/** Lo que se escribe en su lugar. Sin palabras: el motor no lleva textos en español. */
export const MASK = "***";

/**
 * Las letras que ocupan el sitio de una clave en el código que se va a analizar. Son letras para que
 * lo que era un identificador lo siga siendo, y de las que casi nadie escribe. De cada pareja, la
 * primera marca una clave y la segunda, los demás trozos de una clave partida, que no se cuentan
 * otra vez.
 */
const MARKS = ["\ua66e\ua66d", "\ua66b\ua669", "\ua66a\ua668"] as const;
export const DEFAULT_MARKS: string = MARKS[0];

/** La pareja que no está en el código, para no confundir lo que ya se escribió con una clave. */
export const marksFor = (source: string): string =>
  MARKS.find(([mark = "", part = ""]) => !source.includes(mark) && !source.includes(part)) ??
  DEFAULT_MARKS;

/** Lo ya tapado, que las formas que admiten cualquier signo volverían a encontrar. */
export const isDone = (value: string): boolean =>
  value === MASK || /^[\ua668-\ua66b\ua66d\ua66e\\\r\n]*$/.test(value);

/** Lo que se pone donde iría la clave, en un ejemplo o en una plantilla. */
const PLACEHOLDER = [
  /^[*•xX._?-]+$/,
  // Lo que se rellena luego: `%s`, `%(clave)s` y `:clave`.
  /^%[a-z]$|^%\(\w+\)[a-z]$|^:\w+$/,
  /^<.*>$|^\[.*\]$|^\{.*\}$|^%.*%$/,
  // Lo mismo dentro de una dirección web: `%5BREDACTED%5D` es `[REDACTED]`.
  /^%5B.{0,200}%5D$|^%3C.{0,200}%3E$|^%7B.{0,200}%7D$/i,
  /^\$(?:[{(]|[A-Za-z_]\w*$|\d+$)/,
  /^(?:change[-_]?me|dummy|example|placeholder|redacted|todo|none|null|undefined|true|false)$/i,
  /^your[-_]/i,
  /[-_]here$/i,
];

/** Con lo que se abre y se cierra un hueco. */
const HOLES: readonly (readonly [string, string])[] = [
  ["${", "}"],
  ["{{", "}}"],
];
/** Un hueco entero, `${…}` o `{{…}}`: unas llaves sueltas pueden ser parte de la clave. */
const hasHole = (value: string): boolean =>
  // Sin una llave no puede haber ninguno de los dos, y casi ningún valor la lleva.
  value.includes("{") &&
  HOLES.some(([open, close]) => {
    const at = value.indexOf(open);
    return at >= 0 && value.indexOf(close, at + open.length) >= 0;
  });

/** `mysecret`, lo que se pone en un ejemplo. */
const MINE = /^my[-_]?(?:password|secret|token|key)/i;

/**
 * `isPassword`: tras un nombre de contraseña o de secreto, lo que empieza por `my` y lleva cifras no
 * es un ejemplo (R5 de la 3.10).
 */
export const isPlaceholder = (value: string, isPassword = false): boolean =>
  hasHole(value) ||
  PLACEHOLDER.some((pattern) => pattern.test(value)) ||
  (MINE.test(value) && !(isPassword && /\d/.test(value)));
