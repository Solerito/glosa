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
const TERM = /[^\s"'`]{1,513}/y;
const QUOTE = /["'`]/y;
const MAX_VALUE = 512;
/** `a=1&password=…` o `a;password=…`: el valor acaba donde empieza el par siguiente. */
const NEXT_PAIR = /[;,&](?=[A-Za-z_][\w.-]{0,40}=)/;
/** Un parámetro de una dirección, que ya leen las órdenes. */
const QUERY = /[?&#](?:amp;)?[\w.-]{0,60}$/;
/** Detrás del valor, hasta el final de su línea, solo lo que cierra la etiqueta. */
const ALONE = /^[*_~]{0,3}[.)]{0,2}[ \t]{0,40}\r?(?:\n|$)/;
/** Lo que puede ir delante del nombre en una etiqueta: márgenes, marcas y palabras. */
const BEFORE = /^[\p{L}\p{N} \t*_~`#>+.:,'()[\]/•·◦‣–—-]*$/u;
/** Con esto delante, es código: una llamada, un campo, un índice o una palabra del lenguaje. */
const CODE_BEFORE =
  /[\p{L}\p{N}_]\(|[\p{L}\p{N}_)\]]\.[\p{L}\p{N}_]*$|[\p{L}\p{N}_]\[|,(?![ \t])|^[ \t]*(?:for|with|async)[ \t]|(?<![\p{L}\p{N}_-])(?:if|elif|while|lambda|def|fn|func|function|class|interface|type|const|let|var|val|public|private|protected|internal|readonly|static|final|abstract|override|declare|export|case|return)(?![\p{L}\p{N}_-])/u;
const BEHIND = 100;

/** `$X`, `${X}`, `$env:X` o `@param`: lo que se rellena al ejecutar. */
const FILLED = /^\$(?:[A-Za-z_{(]|env:)|\$[({]|^@[A-Za-z_]\w*$/;
const CONSTANT = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const CONSTANT_KEY = /PASS|PWD|SECRET|TOKEN|KEY/;
/** `hashedPassword1` o `user_input2`: tras `=` con espacios, una variable. */
const VARIABLE_NAME = /^(?:[a-z]+(?:[A-Z][a-z]+)+|[a-z]+(?:_[a-z]+)+)\d{0,4}$|^[a-z]+Token\d{1,4}$/;

/** `oauth2Token` o `Base64String`: un tipo o una variable. `Summer2024Pass`, con un año, no. */
const TYPE_NAME = /^[A-Za-z]{1,40}\d{1,3}(?:[A-Z][a-z]{1,30}){1,6}$/;
/** El principio de una llamada, como `get_random_string(50` o `models.CharField(`. */
const CALLED = /^[A-Za-z_$][\w$.]{0,80}\((?!\d{1,6}\)$)/;

/** `base64-encoded`: palabras unidas sin ningún número suelto, como `Verano-2024`. */
const isTerm = (value: string): boolean =>
  isCompound(value) && !value.split(/[-_./:]/).some((part) => /^\d+$/.test(part));

/** Un tipo, un término técnico o el principio de una llamada: no es lo que se ha escrito. */
function isNotWritten(value: string, rest: string): boolean {
  if (value.includes(MASK) || NOT_A_VALUE.test(value) || TYPE_NAME.test(value)) return true;
  if (CALLED.test(value) || isTechnical(value) || isTerm(value)) return true;
  // `token: Interceptor1,` o `{ token: Dep2, optional: true }`: detrás va el signo del código.
  if (/\d{3}/.test(value) || !isCodeShaped(value)) return false;
  return /^[;,][ \t]{0,4}(?:\r?(?:\n|$)|[\w$]{1,40}[ \t]{0,4}:)/.test(rest);
}

/** El valor es código o nombra otra cosa. */
function isNameOfSomething(value: string, sign: string, rest: string): boolean {
  if (FILLED.test(value) || isReference(value) || isSignedReference(value, true)) return true;
  if (CONSTANT.test(value) && CONSTANT_KEY.test(value)) return true;
  // `x<y>{}` o `crear()`.
  if (/[\w>](?:\{\}|\(\))$/.test(value)) return true;
  if (/^[A-Za-z_]+\d{1,4}$/.test(value) && endsAsKey(value)) return true;
  if (/[ \t]=[ \t]$/.test(sign) && VARIABLE_NAME.test(value)) return true;
  if (!/[(){}[\]<>,;|]/.test(value)) return false;
  const call = rest.slice(0, rest.indexOf(")") + 1).replace(/,[ \t]{1,4}/g, ",");
  return isCodeShaped(value) || isCodeShaped(call);
}

/** Sin la puntuación de la frase ni el énfasis que lo envuelve. */
function bare(written: string, before: string): { from: number; value: string } {
  // `<b>x</b>`: la etiqueta no es del valor.
  let from = /^<[A-Za-z]{1,12}>/.exec(written)?.[0].length ?? 0;
  let value = trimmed(written.slice(from));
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

export function labelKeys(text: string, found: Finding[]): void {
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
    TERM.lastIndex = at;
    const term = TERM.exec(text)?.[0];
    if (term === undefined || term.length > MAX_VALUE || term.startsWith(MASK)) continue;
    // Lo barato primero, que un texto enorme tiene miles de nombres: ni tiene forma de clave ni va
    // solo hasta el final de la línea.
    const rest = at + term.length + quote.length;
    if (!looksLikeKey(term) && !ALONE.test(text.slice(rest, rest + 60))) continue;
    const behind = text.slice(Math.max(0, match.index - BEHIND), match.index);
    const newline = behind.lastIndexOf("\n");
    const line = behind.slice(newline + 1);
    // `?token=x` es de las órdenes, y `{token:int}`, la plantilla de una ruta.
    // `PublicKeyToken`, de un ensamblado de .NET, es público.
    if (QUERY.test(line) || /public[\w-]{0,40}$/i.test(line)) continue;
    if (tail === ":" && text.charAt(match.index - 1) === "{") continue;
    const { from, value } = bare(term.split(NEXT_PAIR, 1)[0] as string, line);
    const start = at + from;
    const isPassword = namesPassword(name);
    const sign = tail.slice(tail.search(/[:=]/) - 1);
    if (value === "" || isNameOfSomething(value, sign, text.slice(start, start + 200))) continue;
    const next = text.charAt(at + term.length);
    // Entre comillas, el valor es lo que hay hasta la que cierra; sin ellas, un corchete abierto
    // pegado a una comilla es el principio de una llamada.
    if (quote ? next !== quote : /["'`]/.test(next) && /[([{]/.test(value)) continue;
    const after = start + value.length + quote.length;
    const isShaped =
      looksLikeKey(value) &&
      isSecret(value, isPassword) &&
      !isNotWritten(value, text.slice(after, after + 50));
    if (!isShaped) {
      // R2: solo hasta el final de la línea, con las reglas de `password: valor`.
      const isWholeLine = newline >= 0 || match.index <= BEHIND;
      // Lo que va delante del identificador entero: sin nada, ya lo leen las reglas de siempre.
      const isLabel = line.replace(/[\w.-]{0,60}$/, "").trim() !== "" || tail.trimEnd() !== ":";
      if (!isWholeLine || !isLabel || !tail.includes(":") || tail.includes("=")) continue;
      if (/^[([{<]/.test(value) || !BEFORE.test(line) || CODE_BEFORE.test(line)) continue;
      if (value.includes(MASK) || CALLED.test(value)) continue;
      if (!ALONE.test(text.slice(after, after + 60))) continue;
      if (!settingValue(value, isPassword)) continue;
    }
    found.push({ start, end: start + value.length, group: null });
  }
}
