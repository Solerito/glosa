// La clave escrita como opción de una orden (R7 de la 3.8): `--password`, en cualquiera, y `-p`, en
// una lista cerrada de órdenes, escritas en una línea o como lista de argumentos. Como en
// `commands.ts`, en un archivo entero la orden en una línea solo se mira en cadenas y comentarios.
import { FULL, PASSWORD, trimmed } from "./commands";
import type { Finding } from "./finding";
import { isDisplayed, isWritten } from "./judge";
import { closingOf, stringAt } from "./literals";
import { zonesOf } from "./zones";

const PASSWORD_OPTION = /(?<![\w-])--password(=|[ \t]{1,4}(?:\\\r?\n[ \t]{0,40})?)/g;
/** La lista cerrada de las órdenes cuyo `-p` es una contraseña, con o sin su `.exe`. */
const COMMAND =
  /(?<![\w.-])(mysql|mysqldump|mariadb|sshpass|docker(?:\.exe)?[ \t]{1,4}login)(?:\.exe)?(?![\w.:-])/g;
/** Detrás de estas, `mysql` es un usuario y no una orden. */
const USER_BEFORE = /(?<![\w-])(?:-u|--user|--username)[ \t]{1,4}["']?$/;
/** Las opciones de `sshpass` que llevan un valor detrás. */
const SSHPASS_VALUED = /^-[fdP]$/;
/** La misma lista, escrita como argumentos sueltos: `["sshpass", "-p", "…"]`. */
const LISTED =
  /(["'`])(?:[\w./-]{0,60}\/)?(mysql|mysqldump|mariadb|sshpass|docker)(?:\.exe)?\1(?=[ \t\r\n]{0,40},)/g;
/** La misma, en una lista de YAML: cada argumento en su línea, tras un guion. */
const FIRST_ITEM =
  /^[ \t]{0,40}-[ \t]{1,4}(["']?)(--password|(?:[\w./-]{0,60}\/)?(mysql|mysqldump|mariadb|sshpass|docker)(?:\.exe)?)\1[ \t]{0,20}(?:#[^\n]{0,200})?\r?\n/gm;
const NEXT_ITEM =
  /(?:[ \t]{0,40}#[^\n]{0,200}\n){0,5}[ \t]{0,40}-[ \t]{1,4}(?:"([^"\n]{0,500})"|'([^'\n]{0,500})'|([^\n#"']{0,500}?))[ \t]{0,20}(?:#[^\n]{0,200})?\r?(?:\n|$)/dy;
/** `[app, --password, …]`, sin comillas. */
const FLOW_OPTION = /(?<=[[,][ \t]{0,4})--password[ \t]{0,4},[ \t]{0,4}(?=[^,[\]{}\s"'`])/g;
const LISTED_OPTION = /(["'`])--password\1[ \t\r\n]{0,40},[ \t\r\n]{0,40}/g;

/** `$PASS`, `$$PASS`, `$env:PASS`, `$(…)` y `%PASS%`: lo que se rellena al ejecutar. */
const VARIABLE = /^\$\$?(?:env:|[{(]|[A-Za-z_]\w*$)/;
/** `-p3306:3306`, los puertos de un contenedor. */
const PORTS = /^\d{1,5}:\d{1,5}(?:\/[a-z]{2,5})?$/;
/** Lo que sigue a la opción cuando se habla de ella en una frase o en una ayuda. */
export const PROSE =
  /^(?:[a-z]{3,}ly|before|after|above|below|switch|prompts?|options|flags|arguments|parameters|opciones|argumentos|parámetros|with|to|from|and|or|the|is|for|of|option|flag|argument|parameter|when|if|in|on|are|be|this|that|will|can|must|should|your|you|via|as|by|an|not|only|instead|also|which|has|have|its|use|used|set|value|here|then|than|but|into|over|para|con|que|la|el|los|las|una|uno|por|del|como|cuando|opción)$/i;

/** Antes de una opción en una columna de ayuda solo van el margen y su forma corta. */
// En un comentario el guion del margen ya no está: la forma corta puede llegar sin él.
const HELP_HEAD = /^[ \t]{0,40}(?:-?[A-Za-z],[ \t]{1,4})?$/;
/** El hueco de la columna y, tras la primera palabra de la descripción, otra en minúsculas. */
const COLUMN = /^(?:\t|[ \t]{2})/;
const DESCRIBED = /[ \t]{1,4}\p{Ll}+(?![\p{L}\p{N}_-])/uy;

/** `--password    Database password`: lo que sigue describe la opción (fallo 218 de la 3.9). */
function isHelp(text: string, at: number, sign: string, { start, value }: Written): boolean {
  if (!COLUMN.test(sign) || !isDisplayed(value)) return false;
  const line = text.slice(Math.max(0, at - 60), at);
  const newline = line.lastIndexOf("\n");
  if ((newline < 0 && at > 60) || !HELP_HEAD.test(line.slice(newline + 1))) return false;
  DESCRIBED.lastIndex = start + value.length;
  return DESCRIBED.test(text);
}

const MAX_COMMAND = 300;
const MAX_WORDS = 30;
const MAX_STRING = 500;
const MAX_EXPRESSION = 200;

interface Written {
  start: number;
  value: string;
}

const OPENING = /\\?["']/y;

/** Lo que hay escrito desde `at`, con o sin comillas. */
export function written(text: string, at: number): Written {
  OPENING.lastIndex = at;
  const opening = OPENING.exec(text)?.[0] ?? "";
  const quote = opening.slice(-1);
  const pattern = (opening.startsWith("\\") ? PASSWORD[quote] : FULL[quote]) as RegExp;
  const start = at + opening.length;
  pattern.lastIndex = start;
  const value = pattern.exec(text)?.[0] ?? "";
  // Entre comillas, todo es suyo. Sin ellas, lo que empieza por `<` o `[` es un hueco de ejemplo.
  if (opening) return { start, value };
  return { start, value: /^[<[{(|>]/.test(value) ? "" : trimmed(value) };
}

/** Tapa `value` si es una clave. `isLoose`: iba separado de su opción, que puede ser una frase. */
function take(found: Finding[], { start, value }: Written, isLoose: boolean): void {
  const joined = value.replace(/\s/g, "");
  if (value.startsWith("-") || VARIABLE.test(value) || PORTS.test(value)) return;
  if ((isLoose && PROSE.test(value)) || !isWritten(joined, true)) return;
  found.push({ start, end: start + value.length, group: null });
}

interface Word {
  start: number;
  text: string;
}

/** `\`, el acento de PowerShell o `^` de cmd, al final de la línea: la orden sigue en la otra. */
function goesOn(text: string, at: number): boolean {
  const char = text.charAt(at);
  const next = text.charAt(at + 1);
  if (next !== "\n" && next !== "\r") return false;
  return char === "\\" || ((char === "`" || char === "^") && /[ \t]/.test(text.charAt(at - 1)));
}

/** Las palabras que siguen a una orden hasta donde acaba, sin salirse de su línea ni de su cadena. */
function wordsAfter(text: string, from: number, next: number): Word[] {
  const stop = Math.min(next, from + MAX_COMMAND);
  const words: Word[] = [];
  let at = from;
  while (at < stop && words.length < MAX_WORDS) {
    const char = text.charAt(at);
    // Cualquier blanco que no acabe la línea, también el de no separación: la palabra de abajo se
    // para en todos, y con uno sin saltar no se avanzaría nunca.
    if (char !== "\n" && char !== "\r" && /\s/.test(char)) {
      at += 1;
      continue;
    }
    if (goesOn(text, at)) {
      at += text.startsWith("\r\n", at + 1) ? 3 : 2;
      continue;
    }
    if ("\n\r;|&)`".includes(char)) break;
    const start = at;
    let isCut = false;
    while (at < stop && !/[\s;|&`]/.test(text.charAt(at))) {
      const inside = text.charAt(at);
      if (inside === "\\") at += 2;
      else if (inside === '"' || inside === "'") {
        const close = closingOf(text, at + 1, inside, false, stop);
        // Sin cierre, es la comilla de la cadena en la que está la orden.
        if (close < 0) {
          isCut = true;
          break;
        }
        at = close + 1;
      } else at += 1;
    }
    const word = text.slice(start, at);
    if (word) words.push({ start, text: word });
    if (isCut || text.charAt(at) === "`") break;
  }
  return words;
}

/** Dónde empieza el valor de cada `-p` de una orden, y si va separado. */
function* passwordWords(command: string, words: readonly Word[]) {
  const isDocker = command.startsWith("docker");
  const isSshpass = command === "sshpass";
  for (let at = 0; at < words.length; at += 1) {
    const { text, start } = words[at] as Word;
    // Las opciones de `sshpass` van antes de la orden que lanza; las de ella no son suyas.
    // En una lista, lo que no es un texto deja un hueco: no se sabe qué es.
    if (isSshpass && text !== "" && !text.startsWith("-")) return;
    if (text === "-p" && (isDocker || isSshpass)) {
      const next = words[at + 1];
      if (next) yield { word: next, skip: 0, isLoose: true };
      at += 1;
    } else if (text.startsWith("-p") && text.length > 2) {
      yield {
        word: { text, start },
        skip: isDocker && text.charAt(2) === "=" ? 3 : 2,
        isLoose: false,
      };
    } else if (isSshpass && SSHPASS_VALUED.test(text)) at += 1;
  }
}

/** Otra orden en la misma lista: se lee desde ella, y así ninguna se recorre muchas veces. */
const startsAnother = (command: string, word: string): boolean =>
  command === "docker" ? false : /^(?:mysql|mysqldump|mariadb|sshpass)$/.test(word);

/**
 * Dónde acaba el argumento que no es un texto, como `os.environ["HOST"]` o `os.getenv("H", "db")`
 * (fallo 119 de la 3.9): en la coma o el cierre que no es suyo.
 */
function expressionEnd(text: string, from: number): number {
  const stop = Math.min(text.length, from + MAX_EXPRESSION);
  let depth = 0;
  let at = from;
  while (at < stop) {
    const char = text.charAt(at);
    if (char === '"' || char === "'" || char === "`") {
      const close = closingOf(text, at + 1, char, false, stop);
      if (close < 0) break;
      at = close + 1;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") {
      if (depth === 0) return at;
      depth -= 1;
    } else if (depth === 0 && (char === "," || char === "\n")) return at;
    at += 1;
  }
  return from;
}

/** Los textos de una lista de argumentos a partir de `from`; una variable deja su hueco. */
function listAfter(text: string, from: number, command: string): Word[] {
  const words: Word[] = [];
  let at = from;
  let isOpened = false;
  const blank = /[ \t\r\n]{0,80}/y;
  const skip = (after: number) => {
    blank.lastIndex = after;
    blank.exec(text);
    return blank.lastIndex;
  };
  while (words.length < MAX_WORDS) {
    at = skip(at);
    if (text.charAt(at) !== ",") break;
    at = skip(at + 1);
    // `spawn("mysql", ["-p…"])`: los argumentos van en una lista aparte.
    if (!isOpened && words.length === 0 && text.charAt(at) === "[") {
      isOpened = true;
      at = skip(at + 1);
    }
    const literal = stringAt(text, at, MAX_STRING);
    if (literal) {
      const word = text.slice(literal.start, literal.end);
      // Como en una línea: otra orden se lee desde ella, salvo que sea un usuario.
      const previous = words.at(-1)?.text ?? "";
      if (startsAnother(command, word) && !/^(?:-u|--user|--username)$/.test(previous)) break;
      words.push({ start: literal.start, text: word });
      at = literal.next;
      continue;
    }
    const end = expressionEnd(text, at);
    if (end === at) break;
    words.push({ start: at, text: "" });
    at = end;
  }
  return words;
}

/** Un argumento de una lista que puede ser una clave, y si es el que sigue a `-p` o lo lleva. */
interface Argument {
  start: number;
  value: string;
}

/** Los de una orden, ya leídas sus palabras. En una lista, cada una es un argumento entero. */
function argumentsOf(command: string, words: readonly Word[]): Argument[] {
  let name = command;
  let rest = words;
  if (command === "docker") {
    if (words[0]?.text !== "login") return [];
    name = "docker login";
    rest = words.slice(1);
  }
  return [...passwordWords(name, rest)].map(({ word, skip }) => ({
    start: word.start + skip,
    value: word.text.slice(skip),
  }));
}

/** Una lista de argumentos escrita entre corchetes o como argumentos de una llamada. */
function listed(text: string): Argument[] {
  const found: Argument[] = [];
  for (const match of text.matchAll(LISTED_OPTION)) {
    const literal = stringAt(text, match.index + match[0].length, MAX_STRING);
    if (!literal) continue;
    found.push({ start: literal.start, value: text.slice(literal.start, literal.end) });
  }
  for (const match of text.matchAll(LISTED)) {
    const [whole, , name = ""] = match;
    const words = listAfter(text, match.index + whole.length, name);
    for (const argument of argumentsOf(name, words)) found.push(argument);
  }
  for (const match of text.matchAll(FLOW_OPTION)) {
    const value = written(text, match.index + match[0].length);
    found.push({ start: value.start, value: value.value.split(/[,\]}]/, 1)[0] ?? "" });
  }
  return found;
}

/** Las palabras de los guiones que siguen a la línea que acaba en `from`. */
function itemsAfter(text: string, from: number, command: string): Word[] {
  const words: Word[] = [];
  NEXT_ITEM.lastIndex = from;
  while (words.length < MAX_WORDS) {
    const match = NEXT_ITEM.exec(text);
    if (!match) break;
    const [, double, single, plain] = match;
    const word = double ?? single ?? plain ?? "";
    if (startsAnother(command, word)) break;
    const group = double === undefined ? (single === undefined ? 3 : 2) : 1;
    const [start = match.index] = match.indices?.[group] ?? [];
    words.push({ start, text: word });
  }
  return words;
}

function yamlListed(text: string): Argument[] {
  const found: Argument[] = [];
  for (const match of text.matchAll(FIRST_ITEM)) {
    const [whole, , item = "", command] = match;
    const words = itemsAfter(text, match.index + whole.length, command ?? item);
    if (command !== undefined) {
      for (const argument of argumentsOf(command, words)) found.push(argument);
    } else if (words[0]) found.push({ start: words[0].start, value: words[0].text });
  }
  return found;
}

/** Lo que hay tras cada `-p` de las órdenes escritas en una línea. */
function commandValues(text: string): { at: number; isLoose: boolean }[] {
  const commands = [...text.matchAll(COMMAND)].filter(
    ({ index }) => !USER_BEFORE.test(text.slice(Math.max(0, index - 16), index)),
  );
  const found: { at: number; isLoose: boolean }[] = [];
  // Cada orden se lee hasta que empieza la siguiente; `docker login`, hasta otro `docker login`.
  let next = text.length;
  let nextDocker = text.length;
  for (let at = commands.length - 1; at >= 0; at -= 1) {
    const match = commands[at] as RegExpExecArray;
    const [whole, name = ""] = match;
    const isDocker = name.startsWith("docker");
    const words = wordsAfter(text, match.index + whole.length, isDocker ? nextDocker : next);
    const command = isDocker ? "docker login" : name;
    for (const { word, skip, isLoose } of passwordWords(command, words)) {
      found.push({ at: word.start + skip, isLoose });
    }
    next = match.index;
    if (isDocker) nextDocker = match.index;
  }
  return found.sort((a, b) => a.at - b.at);
}

export function optionKeys(text: string, found: Finding[], isCode: boolean): void {
  // `--password` y `-p`: las dos llevan `-p`.
  if (!text.includes("-p")) return;
  for (const argument of listed(text)) {
    // Un texto con espacios, en una lista, describe la opción.
    if (!/\s/.test(argument.value)) take(found, argument, false);
  }
  /** En un archivo entero, lo que no está en una cadena o un comentario no es una orden. */
  const prose = () => {
    const zone = zonesOf(text);
    return (at: number) => !isCode || zone(at).isProse;
  };
  let isText = prose();
  for (const argument of yamlListed(text)) {
    if (isText(argument.start) && !/\s/.test(argument.value)) take(found, argument, false);
  }
  isText = prose();
  for (const match of text.matchAll(PASSWORD_OPTION)) {
    const [whole, sign] = match;
    const value = written(text, match.index + whole.length);
    if (isText(value.start) && !isHelp(text, match.index, sign ?? "", value)) {
      take(found, value, sign !== "=");
    }
  }
  isText = prose();
  for (const { at, isLoose } of commandValues(text)) {
    const value = written(text, at);
    if (isText(value.start)) take(found, value, isLoose);
  }
}
