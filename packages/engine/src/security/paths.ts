// Si un texto es una ruta o una dirección, y no una clave que se le parece (R22 de la 1.5). Las hay
// que empiezan por `/`, como las de AWS, que son base64, o que llevan `://` dentro.

/** Una dirección con su protocolo, `//host`, una unidad de Windows o lo que se rellena: `{x}://`. */
const URL = /(?<![A-Za-z0-9+.-])(?:[a-z][a-z0-9+.-]{0,20}|HTTPS?|[}%]s?):\/\/|^:?\/\/|^[A-Za-z]:\\/;
const PATH_START = /^(?:\.{0,2}\/|~\/)/;
/** El final de un archivo, y lo que solo lleva una ruta: consultas, huecos y dos puntos. */
const NOT_A_KEY = /\.[A-Za-z0-9]{1,8}$|[?&{}<>:*^\s]/;
const UUIDS = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi;
const GIT_HASH = /(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/gi;
/** Un tramo de ruta que es una palabra, como `api`, `users` o `v2`. */
const WORD = /^(?:[a-z]{3,}(?:[-_][a-z]+)*|v\d{1,3})$/;
const MIN_LENGTH = 16;
const MAX_LENGTH = 512;
const MIN_CHANGES = 0.28;

const classOf = (char: string): number => {
  if (char >= "a" && char <= "z") return 0;
  if (char >= "A" && char <= "Z") return 1;
  return char >= "0" && char <= "9" ? 2 : -1;
};

/** Cifras y letras mezcladas como al azar: cambia de clase a menudo (como en `random.ts`). */
function isMixed(value: string): boolean {
  let pairs = 0;
  let changes = 0;
  for (let at = 1; at < value.length; at += 1) {
    const previous = classOf(value.charAt(at - 1));
    const current = classOf(value.charAt(at));
    if (previous < 0 || current < 0) continue;
    pairs += 1;
    if (previous !== current && !(previous === 1 && current === 0)) changes += 1;
  }
  return pairs > 0 && changes / pairs >= MIN_CHANGES;
}

/** Empieza como una ruta, pero es una clave: sin palabras y con letras y cifras al azar. */
export function isKeyShapedPath(value: string): boolean {
  if (value.length < MIN_LENGTH || value.length > MAX_LENGTH) return false;
  const start = PATH_START.exec(value)?.[0];
  if (start === undefined) return false;
  const rest = value.slice(start.length);
  if (NOT_A_KEY.test(rest)) return false;
  const bare = rest.replace(UUIDS, "").replace(GIT_HASH, "");
  if (bare.split("/").some((part) => WORD.test(part))) return false;
  const letters = /[a-z]/.test(bare) && /[A-Z]/.test(bare);
  return letters && (bare.match(/\d+/g)?.length ?? 0) >= 2 && isMixed(bare);
}

/** Un tramo que se lee, como `run`, `Projects`, `db_password` o `cdn.a.test`. */
const NAMED_PART =
  /^\.?(?:[a-z]{3,}|[A-Z][a-z]{2,})(?:[A-Z][a-z]{2,})*(?:[-_.](?:[a-z]+|[A-Z][a-z]+|\d{1,4}))*\d{0,3}$/;
/** Más corto, lo que empieza por `/` no se toma por una clave. */
const MIN_HELD = 8;

/** Empieza como una ruta, pero nada dice que lo sea: ni un tramo que se lea ni un archivo. */
function isUnmarkedPath(value: string): boolean {
  if (value.length < MIN_HELD || value.length > MAX_LENGTH) return false;
  const start = PATH_START.exec(value)?.[0];
  if (start === undefined) return false;
  const rest = value.slice(start.length);
  return !NOT_A_KEY.test(rest) && !rest.split("/").some((part) => NAMED_PART.test(part));
}

/**
 * `isHeld`: va tras un nombre de contraseña o de secreto. Ahí una ruta tiene que verse que lo es,
 * porque las claves de AWS también empiezan por `/` (fallo 50 de la 3.9).
 */
export const isPath = (value: string, isHeld = false): boolean => {
  if (isHeld && isUnmarkedPath(value)) return false;
  return URL.test(value) || (PATH_START.test(value) && !isKeyShapedPath(value));
};
