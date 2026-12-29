// La clave tras una etiqueta, en un comentario o un texto suelto (R1 y R2 de la 3.10): `Database
// password: x`, `**Admin token**: x` o `user: a, password: x`. No se usa con el código. De cada
// nombre se mira solo lo que lo rodea, con tope.
import { isReference, NOT_A_VALUE, settingValue } from "./assignments";
import { isCodeShaped, isSignedReference } from "./code-shape";
import { trimmed } from "./commands";
import { type Finding, MASK } from "./finding";
import { isCompound, isSecret, isTechnical, looksLikeKey } from "./judge";
import { endsAsKey, KEY_NAME, namesPassword } from "./names";

const NAMES = new RegExp(`(?:${KEY_NAME})(?:s?[_-]?\\d{1,4}|s)?`, "gi");
/** Lo que puede cerrar una etiqueta, y el signo: énfasis, `(admin)`, `</b>` o `](url)`. */
const TAIL =
  /[*_`~]{0,6}["']?(?:[ \t]{0,3}\([^()\n]{0,40}\))?[*_`~]{0,4}(?:<\/[A-Za-z]{1,12}>|\]\([^()\s]{0,200}\))?[ \t]{0,4}[*_]{0,3}(?::=|:(?![:=])|=(?![=>]))[*_]{0,3}[ \t]{0,8}(?:<br[ \t]{0,2}\/?>[ \t]{0,4})?/y;
const QUOTE = /["'`]/y;
/** Donde acaba un valor sin comillas. */
const BREAK = /[\s"'`]/g;
/** Sin una letra ni una cifra no hay clave. */
const HAS_CONTENT = /[A-Za-z0-9]/;
const MAX_VALUE = 512;
/** `a=1&password=…` o `a;password=…`: el valor acaba donde empieza el par siguiente. */
const NEXT_PAIR = /[;,&](?=[A-Za-z_][\w.-]{0,40}=)/;
/** Un parámetro de una dirección, que ya leen las órdenes. */
const QUERY = /[?&#](?:amp;)?[\w.-]{0,60}$/;
/** Detrás del valor solo lo que cierra la etiqueta: el final de su línea o el del comentario. */
const ALONE =
  /^[*_~]{0,3}[.)]{0,2}[ \t]{0,40}(?:\r?(?:\n|$)|"""|'''|\*\/|-->|<\/[A-Za-z][\w.-]{0,40}>)/;
/** Lo que abre un comentario o su etiqueta XML, delante de la etiqueta de la clave. */
const OPENER =
  /^[ \t]{0,40}(?:"""|'''|<!--|(?:(?:\/{2,3}|\*|#)[ \t]{0,4})?(?:<[A-Za-z]{1,20}>){1,3})/;
/** Lo que puede ir delante del nombre en una etiqueta: márgenes, marcas y palabras. */
const BEFORE = /^[\p{L}\p{N} \t*_~`#>+.:,'()[\]/|•·◦‣–—-]*$/u;
/** Con esto delante, es código: una llamada, un campo, un índice o una palabra del lenguaje. */
const CODE_BEFORE =
  /[\p{L}\p{N}_]\(|[\p{L}\p{N}_)\]]\.[\p{L}\p{N}_]*$|[\p{L}\p{N}_]\[|,(?![ \t])|^[ \t]*(?:for|with|async)[ \t]|(?<![\p{L}\p{N}_-])(?:if|elif|while|lambda|def|fn|func|function|class|interface|type|const|let|var|val|public|private|protected|internal|readonly|static|final|abstract|override|declare|export|case|return)(?![\p{L}\p{N}_-])/u;
/** `#password:` al principio de una línea: un comentario, no el parámetro de una dirección. */
const HASH_LINE = /^[ \t]{0,40}#{1,6}[\w.-]{0,60}$/;
/** Delante del nombre, solo margen, `{` o `(`: un campo, no una frase. */
const MARGIN = /^[ \t{(]*$/;
/** `userPassword1`: camelCase que empieza en minúscula y acaba como mucho en una cifra. */
const CAMEL = /^[a-z]+(?:\d?[A-Z][a-z]*)+\d?$/;
/** Una línea de comentario, o lo que va detrás de una marca suya. */
const COMMENTED = /^[ \t]*(?:#|\/\/|\/\*|\*|<!--|--|;)|[ \t](?:#|\/\/)[ \t]/;
/** Lo de antes de un comentario que va detrás del código, como en `x = 1  # password: y`. */
const TRAILING = /^.*[ \t](?=(?:#|\/\/)[ \t])/;
/** Lo que describe un campo en un comentario tras el código, no lo que vale. */
const DESCRIBES = /^(?:required|optional|string|empty|hidden|secret|hashed|encrypted|plaintext)$/i;
const BEHIND = 100;

/** `$X`, `${X}`, `$env:X` o `@param`: lo que se rellena al ejecutar. */
const FILLED = /^\$(?:[A-Za-z_{(]|env:)|\$[({]|^@[A-Za-z_]+\d{0,2}$/;
const CONSTANT = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const CONSTANT_KEY = /PASS|PWD|SECRET|TOKEN|KEY/;
/** `hashedPassword1` o `user_input2`: tras `=` con espacios, una variable. */
const VARIABLE_NAME = /^(?:[a-z]+(?:[A-Z][a-z]+)+|[a-z]+(?:_[a-z]+)+)\d{0,2}$|^[a-z]+Token\d{1,4}$/;

/**
 * Los términos técnicos que pueden seguir a un nombre de contraseña o de secreto sin ser una. Es una
 * lista cerrada: lo demás que parezca un tipo o un término, ante la duda, se tapa.
 */
const TERMS =
  /^(?:sha-?(?:1|256|384|512)|(?:hs|rs|es)(?:256|384|512)|aes-?(?:128|192|256)(?:-(?:gcm|cbc))?|argon2(?:id|i|d)?|pbkdf2|base(?:16|32|58|64)(?:url)?(?:-encoded)?|utf-?(?:8|16|32))$/i;
/** Un nombre de token: detrás sí van tipos y variables, como `oauth2Token`. */
const TOKEN = /tokens?(?:[_-]?\d{1,4})?$/i;
/** Detrás va el signo del código: es la anotación de un tipo o un campo de un objeto. */
const TYPED = /^[;,][ \t]{0,4}(?:\r?(?:\n|$)|[\w$]{1,40}[ \t]{0,4}:)/;
/** `oauth2Token` o `Base64String`: un tipo o una variable. `Summer2024Pass`, con un año, no. */
const TYPE_NAME = /^[A-Za-z]{1,40}\d{1,3}(?:[A-Z][a-z]{1,30}){1,6}$/;
/** El principio de una llamada, como `get_random_string(50` o `models.CharField(`. */
const CALLED = /^[A-Za-z_$][\w$.]{0,80}\((?!\d{1,6}\)$)/;
/** Tras el paréntesis que cierra sigue una letra, como en `Xk9q(Lm2v)Rt8w`: no es una llamada. */
const GLUED = /\)\w/;
const isCalled = (value: string): boolean => CALLED.test(value) && !GLUED.test(value);
/** Lo que se sabe del nombre que precede al valor. */
interface Named {
  isToken: boolean;
  /** Un campo al principio de su línea, fuera de un comentario. Se mira solo si hace falta. */
  isField: () => boolean;
  isCommented: () => boolean;
}

/**
 * El valor va en la posición de un tipo, y no tiene las cifras de una clave. Tras una contraseña o
 * un secreto, además, en un campo y con forma de variable, o de tipo si cierra un `;`.
 */
function isTypePosition(value: string, rest: string, { isToken, isField }: Named): boolean {
  if (/\d{3}/.test(value) || !TYPED.test(rest)) return false;
  if (isToken) return true;
  const isShaped = CAMEL.test(value) || (rest.startsWith(";") && TYPE_NAME.test(value));
  return isShaped && isField();
}

/** `base64-encoded`: palabras unidas sin ningún número suelto, como `Verano-2024`. */
const isTerm = (value: string): boolean =>
  isCompound(value) && !value.split(/[-_./:]/).some((part) => /^\d+$/.test(part));

/** Un tipo, un término técnico o el principio de una llamada: no es lo que se ha escrito. */
function isNotWritten(value: string, rest: string, named: Named): boolean {
  if (value.includes(MASK) || NOT_A_VALUE.test(value) || TERMS.test(value)) return true;
  if (isCalled(value)) return true;
  if (named.isToken && (TYPE_NAME.test(value) || isTechnical(value) || isTerm(value))) return true;
  // `token: Interceptor1,` o `password: Base64String;`.
  return isTypePosition(value, rest, named) && isCodeShaped(value);
}

/** El valor es código o nombra otra cosa. */
function isNameOfSomething(value: string, sign: string, rest: string, named: Named): boolean {
  if (FILLED.test(value) || isReference(value) || isSignedReference(value, true)) return true;
  if (CONSTANT.test(value) && CONSTANT_KEY.test(value)) return true;
  // `x<y>{}` o `crear()`.
  if (/[\w>](?:\{\}|\(\))$/.test(value)) return true;
  // `userToken2`; tras una contraseña, solo en el código: `Password123` es una clave.
  if (/^[A-Za-z_]+\d{1,4}$/.test(value) && endsAsKey(value)) {
    if (named.isToken || isTypePosition(value, rest.slice(value.length), named)) return true;
    // `password = old_password2`: tras `=`, en minúscula y con pocas cifras, una variable.
    const isAssigned = sign.includes("=") && /^[a-z]/.test(value) && !/\d{3}/.test(value);
    if (isAssigned && !named.isCommented()) return true;
  }
  if (/[ \t]=[ \t]$/.test(sign) && VARIABLE_NAME.test(value)) return true;
  if (!/[(){}[\]<>,;|]/.test(value)) return false;
  const close = rest.indexOf(")") + 1;
  const call = rest.slice(0, close).replace(/,[ \t]{1,4}/g, ",");
  return isCodeShaped(value) || (!/^\w/.test(rest.slice(close)) && isCodeShaped(call));
}

/** Sin la puntuación de la frase ni el énfasis que lo envuelve. */
function bare(written: string, before: string): { from: number; value: string } {
  // `<b>x</b>`: la etiqueta no es del valor.
  let from = /^<[A-Za-z]{1,12}>/.exec(written)?.[0].length ?? 0;
  let value = trimmed(written.slice(from));
  // `/* password: x*/`: lo que cierra el comentario no es del valor.
  if (before.includes("/*") && value.endsWith("*/")) value = value.slice(0, -2);
  for (const mark of ["**", "__", "*", "_"]) {
    if (value.length > 2 * mark.length && value.startsWith(mark) && value.endsWith(mark)) {
      from += mark.length;
      value = value.slice(mark.length, -mark.length);
      break;
    }
    // `**password: x**`.
    if ((mark === "**" || mark === "__") && value.endsWith(mark) && before.includes(mark)) {
      value = value.slice(0, -mark.length);
      break;
    }
  }
  return { from, value };
}

/** `isComment`: el texto es entero un comentario, ya sin sus marcas. */
export function labelKeys(text: string, found: Finding[], isComment = false): void {
  /** El primer corte tras el último mirado: se busca una vez, que un valor sin fin es caro. */
  let stop = -1;
  for (const match of text.matchAll(NAMES)) {
    const [name] = match;
    const end = match.index + name.length;
    TAIL.lastIndex = end;
    const tail = TAIL.exec(text)?.[0];
    if (tail === undefined) continue;
    let at = end + tail.length;
    QUOTE.lastIndex = at;
    const quote = QUOTE.exec(text)?.[0] ?? "";
    at += quote.length;
    if (stop < at) {
      BREAK.lastIndex = at;
      stop = BREAK.exec(text)?.index ?? text.length;
    }
    if (stop === at || stop - at > MAX_VALUE) continue;
    const term = text.slice(at, stop);
    if (term.startsWith(MASK) || !HAS_CONTENT.test(term)) continue;
    // Lo barato primero, que un texto enorme tiene miles de nombres: ni tiene forma de clave ni va
    // solo hasta el final de la línea.
    const rest = at + term.length + quote.length;
    if (!looksLikeKey(term) && !/\*\/|<\//.test(term) && !ALONE.test(text.slice(rest, rest + 60)))
      continue;
    const behind = text.slice(Math.max(0, match.index - BEHIND), match.index);
    const newline = behind.lastIndexOf("\n");
    const line = behind.slice(newline + 1);
    // `?token=x` es de las órdenes, y `{token:int}`, la plantilla de una ruta.
    // `PublicKeyToken`, de un ensamblado de .NET, es público.
    const isWholeLine = newline >= 0 || match.index <= BEHIND;
    if (QUERY.test(line) && !(isWholeLine && HASH_LINE.test(line))) continue;
    if (/public[\w-]{0,40}$/i.test(line)) continue;
    if (tail === ":" && text.charAt(match.index - 1) === "{") continue;
    const { from, value } = bare(term.split(NEXT_PAIR, 1)[0] as string, line);
    const start = at + from;
    const isPassword = namesPassword(name);
    const sign = tail.slice(tail.search(/[:=]/) - 1);
    const named: Named = {
      isToken: TOKEN.test(name),
      // Lo que va delante del identificador entero, como en `db_password`: con una marca de
      // comentario ya no es solo margen.
      isField: () => isWholeLine && !isComment && MARGIN.test(line.replace(/[\w.-]{0,60}$/, "")),
      isCommented: () => COMMENTED.test(line),
    };
    const around = text.slice(start, start + 200);
    if (value === "" || isNameOfSomething(value, sign, around, named)) continue;
    // `--set auth.existingSecret=x` y `secretref:x` nombran dónde está el secreto.
    const isNamed = /^secret/i.test(name) && /existing[_-]?$/i.test(line);
    if (isNamed || /^secretref:/i.test(value)) continue;
    const next = text.charAt(at + term.length);
    // Entre comillas, el valor es lo que hay hasta la que cierra; sin ellas, un corchete abierto
    // pegado a una comilla es el principio de una llamada.
    if (quote ? next !== quote : /["'`]/.test(next) && /[([{]/.test(value)) continue;
    const after = start + value.length + quote.length;
    const isShaped =
      looksLikeKey(value) &&
      isSecret(value, isPassword) &&
      !isNotWritten(value, text.slice(after, after + 50), named);
    if (!isShaped) {
      // R2: solo hasta el final de la línea, con las reglas de `password: valor`.
      // Lo que va delante del identificador entero: sin nada, ya lo leen las reglas de siempre.
      const isLabel = line.replace(/[\w.-]{0,60}$/, "").trim() !== "" || tail.trimEnd() !== ":";
      if (!isWholeLine || !isLabel || !tail.includes(":") || tail.includes("=")) continue;
      const trailed = line.replace(TRAILING, "");
      const isTrailing = line.slice(0, line.length - trailed.length).trim() !== "";
      if (isTrailing && DESCRIBES.test(value)) continue;
      const plain = trailed.replace(OPENER, "");
      if (/^[([{<]/.test(value) || !BEFORE.test(plain) || CODE_BEFORE.test(plain)) continue;
      if (value.includes(MASK) || isCalled(value)) continue;
      if (!ALONE.test(text.slice(after, after + 60))) continue;
      if (!settingValue(value, isPassword)) continue;
    }
    found.push({ start, end: start + value.length, group: null });
  }
}
