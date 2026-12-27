// Cómo se llama una clave. Lo usan las asignaciones y las órdenes.

/** El nombre de una contraseña, un secreto, un token o una clave de API, en singular. */
export const KEY_NAME =
  "pass(?:word|wd|phrase)|pwd|secret[_-]?access[_-]?key|secret[_-]?key|secret|token|api[_-]?key";

/** Un nombre entero que acaba en uno de clave, como `DB_PASSWORD` o `x-api-key`. */
export const ENDS_AS_KEY = new RegExp(`(?:${KEY_NAME})s?$`, "i");
