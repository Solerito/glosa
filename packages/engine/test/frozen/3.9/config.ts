// Las claves de un archivo de configuración (R8 de la 3.8): listas y bloques de YAML en varias
// líneas, elementos y atributos de XML, y cadenas de conexión separadas por blancos. Cada línea se
// lee una vez y todo lo que se repite en una expresión lleva tope.
import { type Finding, isDone, isPlaceholder, newGroup } from "./finding";
import { accepts, isNamedKey, isWritten } from "./judge";
import { endsAsKey, namesPassword } from "./names";
import { isKeyShapedPath } from "./paths";
import { zonesOf } from "./zones";

/**
 * `nombre:` sin nada detrás, o con `|` o `>`, y delante, si las lleva, su etiqueta y su ancla. Los
 * grupos: sangría, guion, comilla, nombre y bloque.
 */
const KEY_LINE =
  /^\uFEFF?([ \t]{0,40})((?:-[ \t]{1,4})?)(["']?)([\w.-]{1,60})\3[ \t]{0,4}:(?:[ \t]{1,20}(?:![^\s|>]{0,60}|&[\w.-]{1,60})){0,3}(?:[ \t]{1,20}([|>](?:[1-9]?[+-]?|[+-][1-9])))?[ \t]{0,20}(?:#[^\n]{0,200})?\r?$/gm;
/** Un bloque de una sola línea con una ruta dentro. */
const PATH_ONLY = /^(?:\.{0,2}\/|~\/)[\w.-]+(?:\/[\w.-]+){1,20}\/?$/;
/** Una regla de validación en una lista, como `min:8`. */
const RULE =
  /^(?:min|max|size|between|digits|min_digits|max_digits|length|min_length|max_length|minlength|maxlength|regex|same|different|in|not_in):[\w,]{1,30}(?:\|[\w:,|]{0,60})?$/;
const INDENT = /[ \t]*/y;
const ITEM = /^[ \t]*-(?:[ \t]+|$)/;
/** Un elemento de una lista que es otro objeto: `- name: x`. */
const MAPPING = /^(?:"[^"\n]{0,80}"|'[^'\n]{0,80}'|[^\s:"'][^:\n]{0,80}):(?:[ \t]|$)/;
const ANCHOR = /^&[\w.-]{1,60}[ \t]{1,8}/;
const QUOTED = /^(?:"((?:\\.|[^"\\])*)"|'((?:''|[^'])*)')/;
/** El nombre de un recurso, como los de `secrets:` en un `compose.yaml`. */
const RESOURCE = /^[A-Za-z0-9_.-]+$/;
/** Y uno de varias palabras, como `server-cert` o `default-token-x7k2p`. */
const RESOURCE_NAME = /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/;

/** El contenido de un elemento, sin etiquetas dentro. */
const ELEMENT =
  /<([A-Za-z_][\w.:-]{0,60})(?:[ \t\r\n][^<>]{0,200})?>(?:[ \t\r\n]{0,80}<!\[CDATA\[([\s\S]{1,400}?)\]\]>[ \t\r\n]{0,80}|([^<]{1,400}))<\/\1[ \t]{0,4}>/dg;
const TAG =
  /<([A-Za-z_][\w.:-]{0,60})((?:[ \t\r\n]{1,20}[\w.:-]{1,60}[ \t]{0,4}=[ \t]{0,4}(?:"[^"<]{0,300}"|'[^'<]{0,300}')){1,12})/dg;
const ATTRIBUTE = /([\w.:-]{1,60})[ \t]{0,4}=[ \t]{0,4}(?:"([^"<]{0,300})"|'([^'<]{0,300})')/dg;
/** Las etiquetas en las que `name` nombra un ajuste, como `key`. En un `<input>`, no. */
const SETTING = /^(?:add|property|setting|param|entry|parameter|variable|env|appSetting)$/i;
/** `$(Variable)` y `#{expresión}`: lo que se rellena al desplegar. */
const FILLED = /^(?:\$\(|#\{)/;

/** Un par `clave=valor` de una cadena de conexión separada por blancos. */
const PAIR = /(?<![^\s"'`(])([A-Za-z_]{1,30})=('(?:\\.|[^'\\\n]){0,200}'|[^\s"'`]{0,300})/g;
/** Con comas o punto y coma entre los pares, el valor acaba antes del primer signo. */
const SEPARATED = /[,;]$/;
const SEPARATOR = /[,;()]/;
const BETWEEN = /^[ \t]{1,8}$/;
/** Lo que dice que los pares son los de una conexión. */
const CONNECTION = /^(?:host|hostaddr|dbname|user|port|server|sslmode|service)$/i;
const PASSWORD_PAIR = /^(?:password|passwd|pwd)$/i;
const VARIABLE = /^\$/;

interface Line {
  start: number;
  /** Sin el salto. */
  text: string;
  indent: number;
}

/** Las líneas que siguen a la de `from`. */
function* linesAfter(text: string, from: number): Generator<Line> {
  let start = text.indexOf("\n", from) + 1;
  while (start > 0 && start < text.length) {
    const newline = text.indexOf("\n", start);
    let end = newline < 0 ? text.length : newline;
    if (text.charAt(end - 1) === "\r") end -= 1;
    INDENT.lastIndex = start;
    INDENT.exec(text);
    const indent = INDENT.lastIndex - start;
    yield { start, text: text.slice(start, end), indent };
    start = newline + 1;
  }
}

/** Lo de un bloque `|` o `>`: todas las líneas con más sangría que su nombre, como una sola clave. */
function block(text: string, from: number, column: number, found: Finding[]): number {
  const group = newGroup();
  const lines: Finding[] = [];
  let last = from;
  for (const line of linesAfter(text, from)) {
    const content = line.text.slice(line.indent).trimEnd();
    if (content === "") continue;
    if (line.indent <= column) break;
    last = line.start + line.text.length;
    // Las marcas de una clave PEM se conservan, y un hueco no es una clave.
    if (isDone(content) || isPlaceholder(content) || content.startsWith("-----")) continue;
    const start = line.start + line.indent;
    lines.push({ start, end: start + content.length, group });
  }
  const [only] = lines;
  const path = only && lines.length === 1 ? text.slice(only.start, only.end) : "";
  if (PATH_ONLY.test(path) && !isKeyShapedPath(path)) return last;
  for (const line of lines) found.push(line);
  return last;
}

/** Si un elemento de la lista que sigue a `name` es una clave. */
function isItem(name: string, value: string): boolean {
  if (FILLED.test(value) || RULE.test(value)) return false;
  // En `secrets:` suele haber nombres de secretos, no los secretos.
  if (/secrets$/i.test(name)) {
    if (RESOURCE_NAME.test(value) || !isWritten(value, true)) return false;
    return !RESOURCE.test(value) || accepts(value, "call");
  }
  if (/tokens$/i.test(name)) return accepts(value, "token");
  return isNamedKey(name, value);
}

/** Los `- …` que siguen a `name:`. */
function list(text: string, from: number, column: number, name: string, found: Finding[]): number {
  let last = from;
  let itemIndent = -1;
  for (const line of linesAfter(text, from)) {
    const content = line.text.slice(line.indent);
    if (content === "" || content.startsWith("#")) continue;
    const marker = ITEM.exec(line.text)?.[0];
    if (marker === undefined || line.indent < column) break;
    if (itemIndent < 0) itemIndent = line.indent;
    else if (line.indent !== itemIndent) break;
    let at = marker.length;
    at += ANCHOR.exec(line.text.slice(at))?.[0].length ?? 0;
    const rest = line.text.slice(at);
    // Un objeto: sus claves las leen las reglas de asignación.
    if (MAPPING.test(rest)) break;
    last = line.start + line.text.length;
    if (/^[*![{|>]|^- /.test(rest)) continue;
    const quoted = QUOTED.exec(rest);
    const value = quoted
      ? (quoted[1] ?? quoted[2] ?? "")
      : rest.slice(0, rest.search(/[ \t]#|$/)).trimEnd();
    if (!isItem(name, value)) continue;
    const start = line.start + at + (quoted ? 1 : 0);
    found.push({ start, end: start + value.length, group: null });
  }
  return last;
}

function yaml(text: string, found: Finding[]): void {
  let consumed = 0;
  for (const match of text.matchAll(KEY_LINE)) {
    const [, indent = "", dash = "", , name = "", indicator] = match;
    if (match.index < consumed || !endsAsKey(name)) continue;
    const column = indent.length + dash.length;
    const bom = match[0].startsWith("\uFEFF") ? 1 : 0;
    const after = match.index + bom + column;
    consumed = indicator
      ? block(text, after, column, found)
      : list(text, after, column, name, found);
  }
}

/** Tapa el contenido de un elemento o el valor de un atributo, sin los blancos de los lados. */
function take(found: Finding[], name: string, written: string, at: number): void {
  const value = written.trim();
  if (FILLED.test(value) || !isNamedKey(name, value)) return;
  const start = at + written.indexOf(value);
  found.push({ start, end: start + value.length, group: null });
}

function xml(text: string, found: Finding[]): void {
  for (const match of text.matchAll(ELEMENT)) {
    const [, name = "", data, plain] = match;
    // `PublicKeyToken`, de un ensamblado de .NET, es público.
    if (!endsAsKey(name) || /public/i.test(name)) continue;
    const [at] = match.indices?.[data === undefined ? 3 : 2] ?? [0];
    take(found, name, data ?? plain ?? "", at);
  }
  for (const match of text.matchAll(TAG)) {
    const [, tag = "", attributes = ""] = match;
    const [from] = match.indices?.[2] ?? [0];
    let name = "";
    let value: { text: string; at: number } | null = null;
    for (const attribute of attributes.matchAll(ATTRIBUTE)) {
      const [, label = "", double, single] = attribute;
      const written = double ?? single ?? "";
      const [at] = attribute.indices?.[double === undefined ? 3 : 2] ?? [0];
      const lower = label.toLowerCase();
      if (lower === "key" || (lower === "name" && SETTING.test(tag))) name = written;
      else if (lower === "value") value = { text: written, at: from + at };
    }
    if (value && endsAsKey(name)) take(found, name, value.text, value.at);
  }
}

interface Pair {
  name: string;
  start: number;
  value: string;
  isQuoted: boolean;
}

/**
 * En una cadena separada por espacios, el valor llega hasta el blanco o la comilla, sin el
 * paréntesis que cierra lo que la rodea. Separada por comas, como los argumentos, hasta el signo.
 */
function pairValue(written: string, isSeparated: boolean): string {
  if (isSeparated) return written.split(SEPARATOR, 1)[0] ?? "";
  const open = written.split("(").length;
  let extra = written.split(")").length - open;
  let end = written.length;
  while (extra > 0 && written.charAt(end - 1) === ")") {
    end -= 1;
    extra -= 1;
  }
  return written.slice(0, end);
}

function connections(text: string, found: Finding[], isCode: boolean): void {
  const zone = zonesOf(text);
  let run: Pair[] = [];
  let end = -1;
  const close = () => {
    if (run.some(({ name }) => CONNECTION.test(name))) {
      // Separada por comas es la que las lleva tras todos los pares menos el último.
      const isSeparated = run.slice(0, -1).every(({ value }) => SEPARATED.test(value));
      for (const pair of run) {
        const { name, start } = pair;
        const value = pair.isQuoted ? pair.value : pairValue(pair.value, isSeparated);
        if (!PASSWORD_PAIR.test(name) || VARIABLE.test(value)) continue;
        if (!isWritten(value.replace(/\s/g, ""), namesPassword(name))) continue;
        // En el código, solo en una cadena o un comentario: `f(host=h password=p)` no es nada.
        if (!isCode || zone(start).isProse) {
          found.push({ start, end: start + value.length, group: null });
        }
      }
    }
    run = [];
  };
  for (const match of text.matchAll(PAIR)) {
    const [whole, name = "", written = ""] = match;
    if (end >= 0 && !BETWEEN.test(text.slice(end, Math.min(match.index, end + 9)))) close();
    end = match.index + whole.length;
    const isQuoted = written.startsWith("'") && written.length > 1;
    const value = isQuoted ? written.slice(1, -1) : written;
    const start = match.index + name.length + 1 + (isQuoted ? 1 : 0);
    run.push({ name, start, value, isQuoted });
  }
  close();
}

/** `ENV A=1 DB_PASSWORD=x` y `export DB_PASSWORD=x`, con o sin sangría. */
const ENV_LINE = /^[ \t]{0,40}(?:ENV|ARG|export)[ \t]{1,8}/gm;
const ENV_PAIR =
  /([A-Za-z_]\w{0,80})=("(?:\\.|[^"\\\n]){0,300}"|'[^'\n]{0,300}'|[^\s"'`;&|]{0,300})[ \t]{0,8}/y;
const MAX_PAIRS = 20;

/** Los valores sin comillas de esas líneas; lo que va entre comillas ya lo leen otras reglas. */
function environment(text: string, found: Finding[]): void {
  for (const match of text.matchAll(ENV_LINE)) {
    ENV_PAIR.lastIndex = match.index + match[0].length;
    for (let count = 0; count < MAX_PAIRS; count += 1) {
      const pair = ENV_PAIR.exec(text);
      if (!pair) break;
      const [, name = "", value = ""] = pair;
      if (!namesPassword(name) || /^["'$]/.test(value) || !isWritten(value, true)) continue;
      const start = pair.index + name.length + 1;
      found.push({ start, end: start + value.length, group: null });
    }
  }
}

const HAS_KEY = /pass|pwd|secret|token|api[_-]?key/i;
const HAS_PAIR = /(?:password|passwd|pwd)=/i;

interface Reading {
  isCode: boolean;
  /** Un texto suelto que puede no ser código: en él, un valor sin comillas puede ser una clave. */
  isLoose: boolean;
}

export function configKeys(text: string, found: Finding[], { isCode, isLoose }: Reading): void {
  if (!HAS_KEY.test(text)) return;
  if (isLoose && text.includes("=")) environment(text, found);
  if (text.includes(":")) yaml(text, found);
  if (text.includes("<")) xml(text, found);
  if (HAS_PAIR.test(text)) connections(text, found, isCode);
}
