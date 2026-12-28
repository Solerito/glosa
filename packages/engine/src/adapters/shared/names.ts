// Los topes de símbolos y de niveles, y el nombre cualificado (R21 y R23 de la 1.3).
import { EMPTY_HASH, extendHash, type HashState, hashHex } from "./hash";
import { withoutHalfPair } from "./source";

export const MAX_SYMBOLS = 10_000;
export const MAX_DEPTH = 32;
/** Los errores que se guardan de un método. */
export const MAX_THROWS = 100;
/** Nombres de nombres que se siguen: en círculo no llevan a nada. */
export const MAX_ALIASES = 16;
/** Cada cuántos nodos de un árbol se mira si se ha cancelado. */
export const CHECK_EVERY = 4096;
/** Cada símbolo repite los nombres de quien lo contiene: sin tope, el resultado crece al cuadrado. */
const MAX_QUALIFIED_NAME = 500;
/** Lo que queda del nombre cuando no cabe: detrás van `…` y 16 caracteres de resumen (R23). */
const QUALIFIED_HEAD = MAX_QUALIFIED_NAME - 17;

export interface Qualified {
  qualifiedName: string;
  /** El resumen del nombre entero, que un miembro sigue sin volver a leerlo. */
  nameHash: HashState;
  /** El principio del nombre, si no cabe: el mismo para todo lo que contiene. */
  nameHead: string | null;
  depth: number;
}

/** `false` si ya no cabe otro símbolo, y apunta por qué: se mira antes de leer nada de él. */
export function hasRoom(
  parent: Qualified | null,
  count: number,
  limits: { add: (limit: "symbols" | "depth") => unknown },
): boolean {
  if (parent && parent.depth >= MAX_DEPTH) limits.add("depth");
  else if (count >= MAX_SYMBOLS) limits.add("symbols");
  else return true;
  return false;
}

/** El nombre de algo que está dentro de `parent`. */
export function qualify(parent: Qualified | null, name: string): Qualified {
  const nameHash = extendHash(parent?.nameHash ?? EMPTY_HASH, parent ? `.${name}` : name);
  let nameHead = parent?.nameHead ?? null;
  let qualifiedName = "";
  if (nameHead === null) {
    const full = parent ? `${parent.qualifiedName}.${name}` : name;
    if (full.length <= MAX_QUALIFIED_NAME) qualifiedName = full;
    else nameHead = withoutHalfPair(full.slice(0, QUALIFIED_HEAD));
  }
  if (nameHead !== null) qualifiedName = `${nameHead}…${hashHex(nameHash)}`;
  return { qualifiedName, nameHash, nameHead, depth: parent ? parent.depth + 1 : 1 };
}
