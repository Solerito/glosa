// La clave escrita en una orden o una petición (R14 de la 3.6): `-e NOMBRE=…`, una cabecera dentro
// de una cadena, un parámetro de una dirección web, `Authorization: Basic …` y `curl -u`. En un
// archivo entero solo se miran las cadenas y los comentarios: en el código, `a ? token = b : c` no
// es una orden.
import { isReference, NUMBERED_WORD } from "./assignments";
import { isCodeShaped, isSignedReference } from "./code-shape";
import { isRoute } from "./context";
import { type Finding, isPlaceholder } from "./finding";
import { isSecret, isTechnical, looksLikeKey } from "./judge";
import { ENDS_AS_KEY, endsAsKey, KEY_NAME, namesPassword } from "./names";
import { zonesOf } from "./zones";

const ENV_FLAG =
  /(?<![\w-])(?:-e[ \t]{0,4}|--env(?:[ \t]{1,4}|=))([A-Za-z_][A-Za-z0-9_]{0,80})=([^\s"'`\\]{1,512})/dg;
/** Tras el valor puede ir `; v=1`. Un token de una cabecera puede ser muy largo. */
const HEADER = /["']([A-Za-z0-9_-]{2,60}):([ \t]{0,8})([^\s"'`\\;]{1,8192})(?=["'`\\;\r\n]|$)/dg;
const HEADER_FLAG = /(?:-H|--header)[ \t=]{0,4}\\?$/;
const PARAMETER = /[?&#](?:amp;)?([A-Za-z0-9_.-]{1,60})=([^&#?\s"'`<>\\]+)/dg;
const BASIC =
  /Authorization["']?\]?[ \t]{0,4}[:=,][ \t]{0,8}\\?["'`]?Basic[ \t]{1,8}([A-Za-z0-9+/=_-]{4,})(?![A-Za-z0-9+/=_(-])/dgi;
/** El de .NET, con el esquema y la credencial por separado. */
const BASIC_VALUE =
  /AuthenticationHeaderValue[ \t]{0,4}\([ \t\r\n]{0,40}"Basic"[ \t\r\n]{0,40},[ \t\r\n]{0,40}"([^"\\\r\n]{4,4096})"/dg;
/**
 * `curl`, su usuario o el final de una línea que no sigue en la siguiente. El usuario puede ir entre
 * comillas él solo, `"yo":"…"`, o junto con la contraseña, `"yo:…"`, y la contraseña, con las suyas.
 */
const CURL =
  /(?<![\w-])(curl)(?![\w-])|(?<![\w-])(?:--user(?:[ \t]{1,4}|=)|-[A-Za-z]{0,6}u[ \t]{0,4})(?:(\\?["'])([^"'`\\\r\n:]{1,200})(\\?["'])?|[^\s:"'`\\]{1,200}):(\\?["'])?|(?<!\\)(?<!\\\r)\n/g;
/** La contraseña, según la comilla que se haya abierto. */
export const PASSWORD: Record<string, RegExp> = {
  '"': /[^"\r\n\\]{1,300}/y,
  "'": /[^'\r\n\\]{1,300}/y,
  "": /[^\s"'`\\]{1,512}/y,
};
/**
 * La misma, con sus escapes, como en `Passw0rd\!x9` o `"pa\"ss"`. No vale si la comilla se abrió
 * escapada: ahí la barra es la que la cierra.
 */
export const FULL: Record<string, RegExp> = {
  '"': /(?:\\[^nrt\r\n]|[^"\r\n\\]){1,300}/y,
  "'": /[^'\r\n\\]{1,300}/y,
  "": /(?:\\[^\s"'`nrt]|[^\s"'`\\]){1,512}/y,
};
/** `?max_token=4096` es cuántos, no cuál. */
const COUNTED = /(?:max|min|num|count|limit|total)/i;
/** `NOMBRE=valor` en mayúsculas, delante de una orden (fallo 29 de la 3.9). */
const ASSIGNED = /(?<![\w.-])([A-Z][A-Z0-9_]{1,80})=([^\s"'`\\$;|&()<>]{1,512})/g;
/** Con lo que empieza la línea de una orden, y lo que puede ir entre eso y la asignación. */
const ORDER_LINE =
  /(?:^|["'`]|&&|[;|])[ \t]{0,8}(?:(?:\/\/|#|\*|--)[ \t]{1,4})?(?:[$>%][ \t]{1,4})?(?:(?:sudo|env|export|RUN|ENV|time|nohup|command|exec)[ \t]{1,4}){0,3}(?:[A-Z_][A-Z0-9_]{0,60}=[^\s"'`;|&]{0,100}[ \t]{1,4}){0,6}$/;
/** La orden que sigue. */
const ORDER_AFTER = /[ \t]{1,4}(?:\\\r?\n[ \t]{0,40})?[A-Za-z./~]/y;
/** Tras un aviso o un `export`, no hace falta que siga una orden. */
const PROMPTED = /(?:[$>%]|export)[ \t]{1,4}$/;
const ORDER_BEHIND = 200;
/**
 * Lo que pone una variable sin ser `NOMBRE=valor orden`: `set` (también `config set` y `config:set`),
 * `cross-env`, `--build-arg`, `--from-literal` y `-Dnombre=` (fallo 217 de la 3.9).
 */
// La condición de delante va detrás de cada palabra: así solo se mira donde aparece.
const SETTER =
  /(?:(?:set(?<![\w.-]set)|SET(?<![\w.-]SET)|cross-env(?:-shell)?)[ \t]{1,4}|--(?:build-arg|from-literal)(?:[ \t]{1,4}|=)|-D(?<![\w.-]-D)(?=[A-Za-z_]))/g;
/** Sus pares. El valor entre comillas se salta: ya lo leen otras reglas. */
const SET_PAIR =
  /(?:\\?["'])?([A-Za-z_/][\w./:@-]{0,120})=("(?:\\.|[^"\\\n]){0,300}"|'[^'\n]{0,300}'|[^\s"'`;&|<>\\]{0,512})/y;
const NEXT_PAIR = /[ \t]{1,8}(?:\\\r?\n[ \t]{0,40})?/y;
const MAX_PAIRS = 20;
/** `dotnet user-secrets set "Jwt:Secret" "…"`: aquí van separados por un blanco. */
const USER_SECRET =
  /user-secrets[ \t]{1,4}set[ \t]{1,4}(\\?["']?)([\w.:-]{1,120})\1[ \t]{1,4}(?:\\?["'])?([^\s"'`;&|<>\\]{1,512})/dg;
/** `$X`, `$(…)` y `${…}`: lo que se rellena al ejecutar. */
const RUN_FILLED = /^["'$]|\$[({]/;
/** `@Password` o `:password`: un parámetro de SQL. */
const PARAMETER_NAME = /^[@:]([A-Za-z_]\w{0,80})$/;
/** `@dminPass123` puede ser una clave; `@p0` y `@NewPassword2`, no. */
const isSqlParameter = (value: string, isSql: boolean): boolean => {
  const name = PARAMETER_NAME.exec(value)?.[1];
  return name !== undefined && (isSql || !looksLikeKey(name) || endsAsKey(name));
};
/** `process.env["X"]`, que llega cortado en la comilla, o `sys.argv[1]`. */
const INDEXED = /^[A-Za-z_]\w{0,80}(?:\.[A-Za-z_]\w{0,80}){0,8}\[(?:\d{0,4}\])?$/;
/** `sha2(?, 256)` llega a medias, `sha2(?`: la coma o el paréntesis que lo cierra van detrás. */
const OPEN_CALL = /^[A-Za-z_][\w.]{0,60}\([^()]{0,512}$/;
const CALL_REST = /[^()\n;&|]{0,120}\)/y;
/** Con lo que acaba una frase: lo de antes ya no es de ella. */
const SENTENCE_END = /[;&|:]|\.\s|\n[ \t]{0,40}\r?\n/;
/** Con `UPDATE` delante en la frase, un `set` es de SQL y lo que pone, una columna o una expresión. */
const UPDATE = /(?<![\w.-])update(?![\w-])/i;
/** `encrypted_password` o `password_hash` tras un `SET` en mayúsculas: el nombre de una columna. */
const COLUMN_NAME = new RegExp(
  `^(?=[a-z]{0,40}_)(?:[a-z]{1,40}_){0,6}(?:${KEY_NAME})s?(?:_[a-z]{1,40}){0,6}$`,
);
/** En un `set` de SQL solo se tapa lo que tiene forma clara de clave: ni un nombre ni una llamada. */
const isClearKey = (value: string): boolean =>
  looksLikeKey(value) && !NUMBERED_WORD.test(value) && !/^\w*_\w*$|\(/.test(value);
/** Con lo que sigue el valor: en `whsec_$(…)`, lo escrito es solo el prefijo. */
const FILLED = /[$`(\\]/;
const NUMBER = /^\d{1,7}$/;
/** En `"x-csrf-token: missing"` hay un mensaje. */
const PLAIN_WORD = /^[A-Za-z]?[a-z]+$/;

/** Lo que abre cada cierre. */
const OPENING_OF: Partial<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

/** Sin la puntuación que cierra la frase o el paréntesis que envuelve la orden. */
export function trimmed(value: string): string {
  let end = value.length;
  const count = (char: string) => value.split(char).length - 1;
  /** Cuántos cierres sobran de cada clase; se cuentan solo si al final hay uno. */
  const extra = new Map<string, number>();
  while (end > 0) {
    const last = value.charAt(end - 1);
    const open = OPENING_OF[last];
    const unmatched = open === undefined ? 0 : (extra.get(last) ?? count(last) - count(open));
    if (unmatched > 0) extra.set(last, unmatched - 1);
    else if (!".,;:".includes(last)) break;
    end -= 1;
  }
  const text = value.slice(0, end);
  // Lo que cierra una etiqueta de un comentario XML, entera: `</a` suelto es de la clave.
  const tag = text.search(/<\/[A-Za-z][\w.-]{0,40}>/);
  return tag < 0 ? text : text.slice(0, tag);
}

export function commandKeys(text: string, found: Finding[], isCode: boolean): void {
  /** En un archivo entero, lo que no está en una cadena o un comentario no se toca. */
  const prose = () => {
    const zone = zonesOf(text);
    return (at: number) => {
      if (!isCode) return { isText: true, openedAt: -1 };
      const { isProse, openedAt } = zone(at);
      return { isText: isProse, openedAt };
    };
  };
  const take = (start: number, value: string, added = false) =>
    found.push({ start, end: start + value.length, group: null, added });
  /** Si hay que tapar el valor de `name`; `added`, si solo lo dice una regla de la 3.8. */
  const judge = (name: string, value: string): { added: boolean } | null => {
    if (ENDS_AS_KEY.test(name) && isSecret(value)) return { added: false };
    return endsAsKey(name) && isSecret(value, namesPassword(name)) ? { added: true } : null;
  };

  let zone = prose();
  /** Si `written`, escrito en `start`, es una llamada entera o a medias, como `md5(password)`. */
  const isCall = (value: string, written: string, start: number) => {
    if (!value.includes("(")) return false;
    if (value.endsWith("(") || isCodeShaped(value)) return true;
    if (!OPEN_CALL.test(value)) return false;
    CALL_REST.lastIndex = start + written.length;
    return written.endsWith(",") || CALL_REST.test(text);
  };
  /** El valor que una orden pone a `name`, escrito en `start`. `order` es lo que lo pone. */
  const put = (name: string, written: string, start: number, order = "", isSql = false) => {
    if (!endsAsKey(name) || RUN_FILLED.test(written)) return;
    const value = trimmed(written);
    if (COUNTED.test(name) && NUMBER.test(value)) return;
    if (isCall(value, written, start)) return;
    if (isSqlParameter(value, isSql) || INDEXED.test(value)) return;
    if (isReference(value) || isSignedReference(value)) return;
    if (order.startsWith("SET") && COLUMN_NAME.test(value)) return;
    if (isSql && !isClearKey(value)) return;
    if (isSecret(value, namesPassword(name)) && zone(start).isText) take(start, value, true);
  };
  /** Si el `set` que empieza en `at` es el de una sentencia de SQL. */
  const isSqlSet = (order: string, at: number) =>
    /^set/i.test(order) &&
    UPDATE.test(
      text
        .slice(Math.max(0, at - ORDER_BEHIND), at)
        .split(SENTENCE_END)
        .at(-1) ?? "",
    );
  /** Hasta dónde se ha leído una tanda: lo de dentro no se vuelve a leer. */
  let read = 0;
  for (const match of text.matchAll(SETTER)) {
    if (match.index < read) continue;
    const [order] = match;
    let at = match.index + order.length;
    // Cada opción lleva su par; `set`, `cross-env` y `config:set`, varios.
    const pairs = order.startsWith("-") ? 1 : MAX_PAIRS;
    const isSql = isSqlSet(order, match.index);
    for (let count = 0; count < pairs; count += 1) {
      SET_PAIR.lastIndex = at;
      const pair = SET_PAIR.exec(text);
      if (!pair) break;
      const [, name = "", written = ""] = pair;
      put(name, written, SET_PAIR.lastIndex - written.length, order, isSql);
      if (pairs > 1) read = SET_PAIR.lastIndex;
      NEXT_PAIR.lastIndex = SET_PAIR.lastIndex;
      if (!NEXT_PAIR.test(text)) break;
      at = NEXT_PAIR.lastIndex;
    }
  }

  zone = prose();
  for (const match of text.matchAll(USER_SECRET)) {
    const [, , name = "", written = ""] = match;
    put(name, written, match.indices?.[3]?.[0] ?? 0);
  }

  zone = prose();
  for (const match of text.matchAll(ENV_FLAG)) {
    const [, name = "", written = ""] = match;
    const value = trimmed(written);
    const [start] = match.indices?.[2] ?? [0];
    const judged = judge(name, value);
    if (judged && zone(start).isText) take(start, value, judged.added);
  }

  zone = prose();
  for (const match of text.matchAll(ASSIGNED)) {
    const [whole, name = "", written = ""] = match;
    const value = trimmed(written);
    if (!endsAsKey(name) || !isSecret(value, namesPassword(name))) continue;
    const before = text.slice(Math.max(0, match.index - ORDER_BEHIND), match.index);
    const line = before.slice(before.lastIndexOf("\n") + 1);
    const next = text.charAt(match.index + whole.length);
    // Con un acento grave abierto delante en la línea, este lo cierra: no empieza una sustitución.
    const isClosing = next === "`" && line.split(/`+/).length % 2 === 0;
    if (!isClosing && FILLED.test(next)) continue;
    if (!ORDER_LINE.test(line)) continue;
    ORDER_AFTER.lastIndex = match.index + whole.length;
    if (!PROMPTED.test(line) && !ORDER_AFTER.test(text)) continue;
    const start = match.index + name.length + 1;
    if (zone(start).isText) take(start, value, true);
  }

  zone = prose();
  for (const match of text.matchAll(HEADER)) {
    const [, name = "", space = "", value = ""] = match;
    const judged = judge(name, value);
    if (!judged) continue;
    if (COUNTED.test(name) && NUMBER.test(value)) continue;
    const isFlag = HEADER_FLAG.test(text.slice(Math.max(0, match.index - 16), match.index));
    // Sin `-H`, «password: required» es un mensaje: hace falta un guion o una cifra, y que lo de
    // detrás no sea una palabra.
    const looksSent = space !== "" && (name.includes("-") || /\d/.test(value));
    if (!isFlag && !(looksSent && !PLAIN_WORD.test(value))) continue;
    const [start] = match.indices?.[3] ?? [0];
    if (zone(start).isText) take(start, value, judged.added);
  }

  zone = prose();
  for (const match of text.matchAll(PARAMETER)) {
    const [, name = "", written = ""] = match;
    const value = trimmed(written);
    const judged = judge(name, value);
    if (!judged) continue;
    if (COUNTED.test(name) && NUMBER.test(value)) continue;
    const [start] = match.indices?.[2] ?? [0];
    const { isText, openedAt } = zone(start);
    // La ruta de un endpoint y sus parámetros no cambian.
    if (isText && !(openedAt >= 0 && isRoute(text, openedAt))) take(start, value, judged.added);
  }

  zone = prose();
  for (const match of text.matchAll(BASIC)) {
    const [, value = ""] = match;
    // Una palabra, como en «Basic authentication», no es una credencial.
    if (/^[A-Z]?[a-z]+$/.test(value) || isPlaceholder(value) || isTechnical(value)) continue;
    const [start] = match.indices?.[1] ?? [0];
    if (zone(start).isText) take(start, value);
  }

  zone = prose();
  for (const match of text.matchAll(BASIC_VALUE)) {
    const [, value = ""] = match;
    const [start] = match.indices?.[1] ?? [0];
    if (isSecret(value) && zone(start).isText) take(start, value);
  }

  zone = prose();
  let isCurl = false;
  for (const match of text.matchAll(CURL)) {
    const [whole, command, opened, user, closed, quoted] = match;
    if (command) isCurl = true;
    else if (whole === "\n") isCurl = false;
    else if (isCurl) {
      const start = match.index + whole.length;
      // La comilla de la contraseña o, si no la tiene, la que abrió el usuario y sigue abierta. Una
      // barra suelta no abre nada.
      const wrapping = user !== undefined && closed === undefined ? opened : "";
      const escaped = (quoted ?? wrapping ?? "").startsWith("\\");
      const quote = (quoted ?? wrapping ?? "").replace("\\", "");
      const pattern = (escaped ? PASSWORD[quote] : FULL[quote]) as RegExp;
      pattern.lastIndex = start;
      const value = trimmed(pattern.exec(text)?.[0] ?? "");
      const joined = value.replace(/\s/g, "");
      // Lo de `-u` es siempre una contraseña (R1 de la 3.8).
      if (isSecret(joined, true) && zone(start).isText) take(start, value, !isSecret(joined));
    }
  }
}
