// Cómo se llama una clave y cómo se llama un campo. Lo usan todas las reglas.

/** El nombre de una contraseña, un secreto, un token o una clave de API, en singular. */
export const KEY_NAME =
  "pass(?:word|wd|phrase)|pwd|secret[_-]?access[_-]?key|secret[_-]?key|secret|token|api[_-]?key";

/** Un nombre entero que acaba en uno de clave, como `DB_PASSWORD` o `x-api-key`. */
export const ENDS_AS_KEY = new RegExp(`(?:${KEY_NAME})s?$`, "i");

/** El número que puede cerrar un nombre, como en `password2` o `API_KEY_1` (R4 de la 3.8). */
const NUMBERED = "s?[_-]?\\d{1,4}";

/** Los nombres de clave acabados en número. El primer grupo es el nombre sin él. */
export const numberedNames = (): RegExp => new RegExp(`(${KEY_NAME})${NUMBERED}`, "gi");

const ENDS_AS_ANY_KEY = new RegExp(`(?:${KEY_NAME})(?:s|${NUMBERED})?$`, "i");
/** Como `ENDS_AS_KEY`, contando también los que acaban en número. */
export const endsAsKey = (name: string): boolean => ENDS_AS_ANY_KEY.test(name);

/** De contraseña o de secreto, no de token ni de clave de API (R1 y R3 de la 3.8). */
const PASSWORD_NAME = new RegExp(
  `(?:pass(?:word|wd|phrase)|pwd|secret(?:[_-]?access)?(?:[_-]?key)?)(?:s|${NUMBERED})?$`,
  "i",
);
export const namesPassword = (name: string): boolean => PASSWORD_NAME.test(name);

/**
 * Las palabras de las que están hechos los nombres de campo (R2 de la 3.8). Lista cerrada: un texto
 * hecho solo de ellas, como `"confirm_password"`, nombra algo y no es una clave.
 */
const FIELD_WORDS = new Set(
  (
    "password passwords passwd pwd pass passphrase secret secrets token tokens key keys api apikey " +
    "access auth user username client new old current confirm confirmation repeat retype verify " +
    "verification forgot forgotten reset change update set create show hide toggle remember has " +
    "is require requires required invalid valid missing mismatch match check validate input field " +
    "fields form label type name names id value error errors hash hashed salt refresh csrf xsrf " +
    "session url uri path file header param policy strength length min max rule rules recovery " +
    "recover request generate page screen view modal route link button component text string email " +
    "phone role roles login logout signin signup register account profile code grant credential " +
    "credentials first last at by created updated deleted active enabled hidden visible number " +
    "boolean object array description placeholder title help message secreto secretos secreta " +
    "service provider controller module manager store handler factory jwt"
  ).split(" "),
);
/** Un nombre de campo más largo no existe. */
const MAX_NAME = 80;

/** Hecho solo de palabras de la lista, partidas por `_`, `-`, blancos y mayúsculas. */
export function isFieldName(value: string): boolean {
  if (value.length > MAX_NAME) return false;
  const words = value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[_\- ]+/)
    .filter(Boolean);
  return words.length > 0 && words.every((word) => FIELD_WORDS.has(word.toLowerCase()));
}
