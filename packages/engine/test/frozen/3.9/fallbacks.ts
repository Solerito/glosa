// El respaldo de una lectura cuyo nombre es de clave, vaya donde vaya su resultado:
// `process.env.DB_PASSWORD || "…"`, `env("DB_PASSWORD") ?? "…"`, `x if "DB_PASSWORD" in os.environ
// else "…"` y `get(Keys.DbPassword, "…")`. El nombre lo dice él, no lo que se asigne.
import type { Finding } from "./finding";
import { isDisplayed, isNamedKey } from "./judge";
import { closingOf, nearest, skipBlank } from "./literals";
import { ENV_READER, isLookupName, isSelectorName, KEY_NAME, namesPassword } from "./names";
import { findKeys, type Key, type Source, sourceOf, ValueReader } from "./values";
import { zonesOf } from "./zones";

/** Lo que seguiría si el nombre no acabara ahí. */
const GOES_ON = /^(?:[A-Za-z0-9_$]|-[A-Za-z0-9])/;
/**
 * Lo que cierra la lectura: la comilla y el corchete del nombre, un respaldo vacío, `()`, `!`, un
 * recorte del texto y `as string`.
 */
const CLOSERS =
  /(?:[ \t]{0,4}(?:["'`]|\]|\(\)|\)|!(?!=)|\??\.(?:trim|strip|lower|upper|toString|ToString|Trim|toLowerCase)\(\)|,[ \t]{0,4}(?:default[ \t]{0,4}=[ \t]{0,4})?(?:""|''|"[^"\n]{0,80}"|'[^'\n]{0,80}'|None|null)(?=[ \t]{0,4}\))|as[ \t]{1,4}string(?![\w$]))){0,8}/y;
/** Con lo que sigue un respaldo o una rama. */
const OPERATOR =
  /[ \t]{0,20}(?:\r?\n[ \t]{0,40})?(\|\||\?\?|or(?![\w$])|if(?![\w$])|\?(?![?.:=]))(?!=)/y;
/** Una variable de entorno leída, hasta su nombre: `process.env.X`, `env["X` o `getenv("X`. */
const ENV_ACCESS =
  /(?:(?<![\w$])(?:process\.env|import\.meta\.env|os\.environ|env)(?:\?\.|\.|\[[ \t\r\n]{0,8}["'`])|(?:getenv|GetEnvironmentVariable|(?<![\w$])env(?:iron)?(?:\.(?:str|get|pop|setdefault))?)\([ \t\r\n]{0,40}["'`]?)[\w.$-]{0,80}$/i;
/** `get(sección, "nombre")`: lo único en que el segundo texto puede no ser el respaldo. */
const PLAIN_GET = /\.get\([ \t\r\n]{0,40}[\w.]{0,80}$/;
/** Un `or` detrás de un comentario solo cuenta si le sigue un texto: suelto, es una palabra. */
const OR_VALUE = /^or[ \t]{1,4}["']/;
/** Lo que, negado, dice que la primera rama es la de cuando falta: `!env.X ? "…" : …`. */
const NEGATED_READ =
  /!(?:process\.env|import\.meta\.env|os\.environ|env|config|settings)[.[]["']?[\w$]{0,60}$/;
/** Un nombre entre comillas que se le pide a algo: `env["…"]` o `get("…"`. */
const QUOTED_READ = /(?:[\w$)\]]\[|([\w$]{1,60})(?:<[\w.?]{1,40}>)?\()[ \t]{0,4}["'][\w.:-]{0,60}$/;
/** Las lecturas de C#: sin sus formas, no se entienden. */
const CSHARP_READ = /^(?:GetEnvironmentVariable|GetValue|GetConnectionString|GetSection)(?![\w$])/;
/** Con estas, el texto no se lee: se pregunta por él. */
const ASKS =
  /^(?:has|includes|startsWith|endsWith|indexOf|contains|Contains|test|match|equals|Equals|querySelector)$/;
/** `or` solo en el código: en «your password or …» no hay un respaldo. */
const BEFORE_OR =
  /(?:^|[\n=([{,:]|(?<![\w$])(?:return|if|and|not|or|elif|while|yield|await))[ \t]{0,8}$/;
const CHAIN = /[\w$.[\]"'()?!-]/;
/** El nombre de la clave como argumento de una lectura, sin comillas: `get(Keys.Db, …)`. */
const READ_CONSTANT =
  /(?:(?:[Gg]et[Ee]nv|\.get|\.pop|setdefault|\benv|env\.str|\bconfig|GetValue|GetEnvironmentVariable)(?:<[\w.?]{1,40}>)?\([ \t\r\n]{0,40}|\bgetattr\([\w.]{0,60},[ \t]{0,4})[\w.]{0,80}$/;
const SECOND =
  /[ \t]{0,4},[ \t\r\n]{0,40}(?:(?:default|fallback|defaultValue)[ \t]{0,4}[=:][ \t]{0,4})?/y;
/** Cuánto se mira alrededor. */
const BEHIND = 160;
const AHEAD = 200;

/** Lo que hay desde `from` en su línea, sin pasar de lo que se mira. */
const lineAfter = (text: string, from: number): string =>
  text.slice(from, from + AHEAD).split("\n", 1)[0] as string;

/** Dónde empieza `a.b["c"]`, con su `!`, sabiendo dónde está su última parte. */
function chainOf(text: string, index: number): number {
  let at = index;
  while (at > 0 && index - at < BEHIND && CHAIN.test(text.charAt(at - 1))) at -= 1;
  return at;
}

function isCodeBeforeOr(text: string, index: number): boolean {
  const at = chainOf(text, index);
  return BEFORE_OR.test(text.slice(Math.max(0, at - 16), at));
}

/**
 * El operador que sigue a la lectura acabada en `from`, desde dónde se lee y dónde sigue. Entre
 * medias puede haber líneas de comentario, pero no antes de un `if`, ni de un `or` sin un texto
 * detrás: en un texto son palabras sueltas.
 */
function operatorAfter(text: string, from: number) {
  let start = from;
  OPERATOR.lastIndex = from;
  let operator = OPERATOR.exec(text)?.[1];
  if (operator === undefined) {
    const at = skipBlank(text, from, {
      lines: true,
      stop: Math.min(text.length, from + AHEAD),
      commentEnd: nearest(text, "*/"),
      lineEnd: nearest(text, "\n"),
    });
    if (!/\/[/*]|#/.test(text.slice(from, at))) return null;
    // El lector no salta líneas antes de un operador: se le pone delante de él.
    start = at;
    OPERATOR.lastIndex = at;
    operator = OPERATOR.exec(text)?.[1];
    if (operator === undefined || operator === "if") return null;
    if (operator === "or" && !OR_VALUE.test(text.slice(at, at + 8))) return null;
  }
  return { operator, start, after: OPERATOR.lastIndex };
}

/** Lo que hay justo antes del nombre, con él. Se recorta solo si hace falta mirarlo. */
const behindOf = (text: string, index: number, end: number): string =>
  text.slice(Math.max(0, index - BEHIND), end);

export function fallbackKeys(text: string, found: Finding[], extended: boolean): void {
  const source = sourceOf(text, extended);
  const zone = zonesOf(text);
  const names = new RegExp(`(?:${KEY_NAME})(?:s?[_-]?\\d{1,4}|s)?`, "gi");
  for (const match of text.matchAll(names)) {
    const [name] = match;
    const end = match.index + name.length;
    if (GOES_ON.test(text.slice(end, end + 2))) continue;
    const read = afterRead(source, zone, match.index, end, extended);
    if (read) {
      // Tras `||` o `??`, el texto es el valor de lo leído: del entorno, sea cual sea; de lo demás,
      // solo un selector no lo es.
      const isEnv = ENV_ACCESS.test(behindOf(text, match.index, end));
      take(found, name, read, isEnv ? () => false : isSelectorName);
    } else {
      const constant = afterConstant(source, match.index, end, extended);
      const isLookup = constant?.isOption ? isLookupName : () => false;
      if (constant) take(found, name, constant.keys, isLookup);
    }
  }
}

/** El respaldo que sigue a la lectura de `name`; `null` si no lo hay. */
function afterRead(
  source: Source,
  zone: ReturnType<typeof zonesOf>,
  index: number,
  end: number,
  extended: boolean,
): Key[] | null {
  const { text } = source;
  CLOSERS.lastIndex = end;
  const closers = CLOSERS.exec(text)?.[0] ?? "";
  const next = operatorAfter(text, end + closers.length);
  if (!next) return null;
  const { operator, after } = next;
  // Cerrando una comilla, el nombre era un texto: solo cuenta si se le pide a algo.
  if (/^[ \t]{0,4}["'`]/.test(closers)) {
    const read = QUOTED_READ.exec(behindOf(text, index, end));
    const reader = read?.[1] ?? "";
    if (!read || ASKS.test(reader) || (!extended && CSHARP_READ.test(reader))) return null;
  }
  const name = text.slice(index, end);
  // `a if "X" in env else b` y `X ? X : b`: la condición o la rama nombran lo mismo que se lee.
  if (operator === "if") {
    const [condition = "", other] = lineAfter(text, after).split(/(?<![\w$])else(?![\w$])/, 2);
    if (other === undefined || !condition.includes(name)) return null;
  }
  if (operator === "?" && !NEGATED_READ.test(text.slice(chainOf(text, index), end))) {
    const branch = text.slice(after, after + AHEAD).split(":", 1)[0] as string;
    if (!branch.includes(name)) return null;
  }
  if (operator === "or" && !isCodeBeforeOr(text, index)) return null;
  // La cadena en la que está el nombre, si no se cierra antes.
  const { start } = next;
  const around = zone(index).quote;
  const enclosing = around && closingOf(text, index, around, false, start) < 0 ? around : null;
  return new ValueReader(source, start, enclosing).rest();
}

/**
 * El segundo argumento de `get(Keys.DbPassword, …)`, y si puede ser el nombre de una opción; `null`
 * si no es esa forma.
 */
function afterConstant(source: Source, index: number, end: number, extended: boolean) {
  SECOND.lastIndex = end;
  if (!SECOND.test(source.text)) return null;
  const read = READ_CONSTANT.exec(behindOf(source.text, index, end));
  if (!read || (!extended && CSHARP_READ.test(read[0]))) return null;
  const behind = behindOf(source.text, index, end);
  const reader = behind.slice(0, Math.max(0, behind.lastIndexOf("(")));
  const keys = new ValueReader(source, SECOND.lastIndex, null).argument();
  return { keys, isOption: PLAIN_GET.test(behind) && !ENV_READER.test(reader) };
}

/** `isLookup` dice qué textos nombran lo que se pide y no son su respaldo. */
function take(
  found: Finding[],
  name: string,
  keys: Key[],
  isLookup: (value: string) => boolean,
): void {
  const isExcluded = (value: string) =>
    isDisplayed(value) || isLookup(value) || !isNamedKey(name, value);
  findKeys(keys, found, undefined, isExcluded, namesPassword(name));
}
