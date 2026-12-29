// Si un texto escrito es una clave o no lo es (R22 de la 1.5 y R7 de la 3.6). Todas las expresiones
// van ancladas y no anidan repeticiones.
import { isPlaceholder } from "./finding";
import { isFieldName, namesPassword } from "./names";
import { isPath } from "./paths";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const GIT_HASH = /^[0-9a-f]{40}$/i;
/** La clave de un texto traducido, como `auth.errors.password`. */
const DOTTED = /^[a-z]+(?:\.[A-Za-z]+)+$/;
/** La versión de un paquete, como la de `jsonwebtoken` en un `package.json`. */
const VERSION =
  /^(?:[~^]|[<>]=?)?v?\d{1,6}(?:\.(?:\d{1,6}|[xX*])){1,3}(?:[-+][\w.+-]{0,40})?$|^[~^]\d{1,6}$|^(?:workspace|catalog|npm|link|file):/;
export const SECRET_WORD = /password|passwd|secret|token|apikey/;
/** Lo que no es una clave por su forma. */
const NOT_KEYS = [UUID, GIT_HASH, DOTTED, VERSION];

/** Una sola palabra con mayúscula inicial: lo que se enseña, como `Contraseña`. */
const CAPITAL_WORD = /^\p{Lu}\p{Ll}+$/u;
/** `Contraseña` es lo que se enseña; `Supersecret`, con la palabra dentro, es la clave. */
export const isDisplayed = (value: string): boolean =>
  CAPITAL_WORD.test(value) && !SECRET_WORD.test(value.toLowerCase());

/** `auth_token` o `x-api-key` dicen cómo se llama algo, no lo que vale. */
const isLabel = (value: string) =>
  !/\d/.test(value) &&
  /^[A-Za-z_-]+$/.test(value) &&
  SECRET_WORD.test(value.toLowerCase().replace(/[_-]/g, ""));

/** `PAYMENTS_WEBHOOK_SECRET`: el nombre de una variable de entorno. */
export const ENV_NAME = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
/** Las palabras con las que un texto de solo letras es una clave y no un nombre (R1 de la 3.8). */
const PASSWORD_WORD = /password|passwd|secret|token/;
const HEADER = /^(?:X|Content|Accept|Access-Control)(?:-[A-Za-z0-9]{1,20}){1,6}$/i;

/**
 * Tras un nombre de contraseña o de secreto, `"supersecret"`, `"dev-secret"` o `"DEV_SECRET"` son
 * la clave, salvo que nombren un campo o una cabecera (R1, R2 y R11 de la 3.8).
 */
const isPasswordLabel = (value: string) =>
  !PASSWORD_WORD.test(value.toLowerCase().replace(/[_-]/g, "")) ||
  isFieldName(value) ||
  HEADER.test(value);

/** `isPassword`: el texto sigue a un nombre de contraseña o de secreto. */
export function isSecret(value: string, isPassword = false): boolean {
  if (value.length < 4 || /\s/.test(value) || !/[A-Za-z0-9]/.test(value)) return false;
  // Una expresión regular que valida contraseñas.
  if (value.startsWith("^") || isPlaceholder(value, isPassword)) return false;
  if (isPath(value, isPassword) || NOT_KEYS.some((pattern) => pattern.test(value))) return false;
  return !isLabel(value) || (isPassword && !isPasswordLabel(value));
}

/** Sin nombre que lo diga, hace falta que tenga pinta: `"X-Api-Key"` es una cabecera. */
export const looksLikeKey = (value: string): boolean =>
  value.length >= 8 && /[A-Za-z]/.test(value) && /\d/.test(value);

/** Para las reglas de la 3.8: además de ser una clave, no nombra un campo. */
export const isWritten = (value: string, isPassword: boolean): boolean =>
  isSecret(value, isPassword) && !isFieldName(value);

const TOKEN_NAME = /tokens?(?:[_-]?\d{1,4})?$/i;
const LETTERS = /^[A-Za-z_-]+$/;
const NUMBER = /^\d+$/;

/**
 * Lo escrito junto al nombre `name`, comparado, como argumento o en un archivo de configuración. Con
 * un nombre de token, ni una palabra ni un número son una clave: es lo que compara un analizador de
 * texto, o cuántos se piden.
 */
export function isNamedKey(name: string, value: string): boolean {
  const isPassword = namesPassword(name);
  if (!isWritten(value, isPassword)) return false;
  return isPassword || !(TOKEN_NAME.test(name) && (LETTERS.test(value) || NUMBER.test(value)));
}

/** `"user:"` o `"_id"`: junto a una variable, el nombre de algo. */
const AFFIX = /^[A-Za-z]{0,40}[-_:./=]$|^[-_:./=][A-Za-z]{0,40}$/;
export const isFragment = (value: string): boolean => AFFIX.test(value);

/** `--port` o `-p`: la opción de una orden, no una clave. */
export const isOption = (value: string): boolean => /^--[A-Za-z]|^-[A-Za-z]{1,2}$/.test(value);

/** Un color o una medida de CSS, como los de un tema con `token: { … }`. */
const STYLE =
  /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$|^-?\d{0,6}\.?\d{1,6}(?:px|rem|em|%|vh|vw|ms|s)$/i;

/** Por dónde empieza el nombre de un algoritmo o de una codificación. */
const ALGORITHM =
  /^(?:aes|des|rsa|sha|md|hs|rs|es|ps|ec|ecdsa|hmac|pbkdf|argon|bcrypt|scrypt|ed|x|chacha|blake|utf|ucs|base|iso|latin|windows|cp|ascii|tls)\d{0,5}(?:id|d|i)?$/i;
/** Lo que puede seguir: `-256-gcm`, `_sha256` o `-sig`. */
const ALGORITHM_PART =
  /^(?:\d{1,5}|gcm|cbc|ctr|ecb|cfb|ofb|ccm|xts|oaep|pss|pkcs\d|poly\d{4}|sha\d{0,3}|md5|hmac\w{0,10}|with\w{0,20}|sig|url|le|be|hex|raw)$/i;

/** Un alfabeto: la mayoría de sus letras siguen a la anterior. */
export function isAlphabet(value: string): boolean {
  let next = 0;
  for (let at = 1; at < value.length; at += 1) {
    if (value.charCodeAt(at) === value.charCodeAt(at - 1) + 1) next += 1;
  }
  return next * 2 >= value.length;
}

const WORD_PART = /^(?:[A-Za-z]+\d{0,4}|\d{1,4})$/;

/**
 * `form.password1`, `border-red-500` o `accounts/v2/reset/`: palabras con pocas cifras, separadas.
 * Es como se escribe una clave de traducción, una clase, una columna o una ruta.
 */
export function isCompound(value: string): boolean {
  if (value.length > 200) return false;
  const parts = value.split(/[-_./:]/).filter(Boolean);
  return parts.length > 1 && parts.every((part) => WORD_PART.test(part));
}

/** Un algoritmo, una codificación o el nombre de una cabecera. */
export function isTechnical(value: string): boolean {
  if (value.length > 40) return false;
  if (HEADER.test(value)) return true;
  const [first = "", ...rest] = value.split(/[-_/]/);
  return ALGORITHM.test(first) && rest.every((part) => ALGORITHM_PART.test(part));
}

/**
 * Cómo se juzga un texto. `direct`: lo que vale el nombre. `item`: dentro de una colección. `word`:
 * además, una palabra suelta no es una clave (lo que devuelve un validador). `token`: tampoco lo
 * que es de un analizador de texto, como `"#pop"` o una expresión regular (`tokens`). `call`:
 * argumento de una función cualquiera, que solo se tapa si tiene pinta de clave.
 */
export type Mode = "direct" | "item" | "word" | "token" | "call";

const WORDS = /^(?:[A-Za-z_-]+|\d{1,7})$/;
/** Los signos de una gramática o de una expresión regular, y por lo que empieza un estado. */
const GRAMMAR = /[\\()[\]{}|^*<>]|^[#$@%&.:-]/;

export function accepts(value: string, mode: Mode, isPassword = false): boolean {
  if (!isSecret(value, isPassword)) return false;
  if (mode === "direct") return true;
  if (mode === "call") {
    const isOther =
      isTechnical(value) || isAlphabet(value) || isCompound(value) || STYLE.test(value);
    return looksLikeKey(value) && !isOther;
  }
  if (STYLE.test(value)) return false;
  if (mode === "item") return true;
  return !WORDS.test(value) && (mode === "word" || !GRAMMAR.test(value));
}
