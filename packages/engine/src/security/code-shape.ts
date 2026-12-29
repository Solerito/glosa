// Lo que está escrito como código y no como una clave: una llamada, un tipo o una referencia a otra
// cosa. Se mira el texto entero, sin retroceder, y solo de tamaños de un valor.
import { looksLikeKey } from "./judge";
import { endsAsKey } from "./names";

const MAX_CODE = 200;
const MAX_NAME = 60;
/** Las partes de un nombre, como `get`, `OAuth`, `2` y `Token` en `getOAuth2Token`. */
const PART = /[A-Z]{2,}(?![a-z])|[A-Z][a-z]*|[a-z]+|\d+|[$_]+/g;

/** Un nombre hecho de palabras. `Xk9qLm2v` no lo es: lleva letras sueltas entre cifras. */
function isWordy(name: string): boolean {
  if (name.length <= 2) return true;
  if (name.length > MAX_NAME) return false;
  return (name.match(PART) ?? []).every((part) => {
    if (/^\d/.test(part)) return part.length <= 4;
    return !/^[a-z]/.test(part) || part.length >= 2;
  });
}

const TOKEN = /[A-Za-z_$][\w$]*|\d+|\?\.|[\s\S]/g;
const OPENS: ReadonlyMap<string, string> = new Map([
  [")", "("],
  ["]", "["],
  [">", "<"],
  ["}", "{"],
]);
/** Lo que puede ir justo delante de un nombre. */
const BEFORE_NAME = /^(?:|\.|\?\.|[([<{|,:&])$/;
/** Los lados de una unión sin paréntesis, como `str|None`. */
const UNION_PART =
  /^(?:str|string|String|int|bytes|bool|None|null|undefined|number|Secret|SecretStr)$/;

/** `hash(x)`, `z.string().min(8)`, `List<String>`, `str|None` o `config.passwords[0]`. */
export function isCodeShaped(value: string): boolean {
  if (value.length > MAX_CODE) return false;
  const tokens = value.match(TOKEN) ?? [];
  if (!/^[A-Za-z_$]/.test(tokens[0] ?? "")) return false;
  const open: string[] = [];
  let previous = "";
  let isUnion = false;
  for (const [at, token] of tokens.entries()) {
    const closes = OPENS.get(token);
    if (/^[A-Za-z_$]/.test(token)) {
      if (!isWordy(token) || !BEFORE_NAME.test(previous)) return false;
    } else if (/^\d/.test(token)) {
      if (open.length === 0 || token.length > 4) return false;
    } else if (closes !== undefined) {
      if (open.pop() !== closes) return false;
    } else if (/^[([<{]$/.test(token)) open.push(token);
    else if (token === "|") isUnion ||= open.length === 0;
    else if (/^[,:&]$/.test(token)) {
      if (open.length === 0) return false;
    } else if (token === ";") {
      if (at !== tokens.length - 1) return false;
    } else if (!/^(?:\.|\?\.|\?|!)$/.test(token)) return false;
    previous = token;
  }
  if (open.length > 0) return false;
  return !isUnion || value.split("|").every((part) => UNION_PART.test(part));
}

const STRING = /"[^"\\\n]{0,40}"|'[^'\\\n]{0,40}'/g;

/** Lo que distingue el nombre de una función de una palabra: `readPassword`, `env.get` o `a_b`. */
const FUNCTION_NAME = /^[a-z][^!]*?[._A-Z]/;

/**
 * Una llamada, como `readPassword()` o `req.headers.get("x")`, sin claves escritas dentro. `Summer(2024)`
 * y `hunter2!()` no lo son: se piden un nombre de función y nada de cifras entre los paréntesis.
 */
export function isCodeCall(value: string): boolean {
  if (value.length > MAX_CODE || !/\)[;!?]?$/.test(value)) return false;
  const name = value.slice(0, Math.max(0, value.indexOf("(")));
  if (name.includes("!") || !FUNCTION_NAME.test(name)) return false;
  let hasKey = false;
  const bare = value.replace(STRING, (written) => {
    hasKey ||= looksLikeKey(written.slice(1, -1));
    return "x";
  });
  if (hasKey || /\d/.test(bare.slice(name.length))) return false;
  return isCodeShaped(bare.replace(/,[ \t]{1,4}/g, ","));
}

const MEMBER = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/;
const HOLDER =
  /^(?:settings|config|conf|env|self|this|os|process|options|opts|args|params|secrets|credentials)\./;

/**
 * `config?.password` o `process.env.DB_PASSWORD!`: una referencia con signos (fallo 100 de la 3.9).
 * Solo de algo que guarda ajustes, o hasta un nombre de clave. En una línea `.env` o de
 * configuración un `!` suelto es de la clave, como en `conf.MyP4ss!`: ahí tiene que acabar en un
 * nombre de clave y, además, guardar ajustes o llevar el signo en medio.
 */
export function isSignedReference(value: string, isSetting = false): boolean {
  // Sin ninguno de los dos signos no hay nada que quitar, y casi ningún valor los lleva.
  if (!value.includes("?") && !value.includes("!")) return false;
  const plain = value.replace(/\?\./g, ".").replace(/!(?=\.|$)/g, "");
  if (plain === value || !MEMBER.test(plain)) return false;
  const isKey = endsAsKey(plain.slice(plain.lastIndexOf(".") + 1));
  if (isSetting) return isKey && (HOLDER.test(plain) || /[?!]\./.test(value));
  return isKey || HOLDER.test(plain);
}
