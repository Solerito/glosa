// El valor por defecto escrito en una declaración, cuando el nombre de clave no va pegado a él: el de
// una opción de una orden, `add_argument("--password", default="…")`, y el del decorador o atributo de
// un campo, `@Column({ default: "…" }) password`. Lo que se recorre tiene un presupuesto.
import type { Finding } from "./finding";
import { isNamedKey, looksLikeKey } from "./judge";
import { isQuote, nearest, skipBlank, stringAt } from "./literals";
import { endsAsKey } from "./names";
import { type Source, sourceOf, ValueReader } from "./values";

/** Unos argumentos o un decorador más largos no se recorren. */
const MAX_SPAN = 1_500;
const MAX_STRING = 500;
/** Cuántos blancos y comentarios se saltan. */
const MAX_BLANK = 200;
/** Decoradores seguidos, o llamadas encadenadas tras una declaración. */
const MAX_CHAIN = 12;

/** Lo que queda por recorrer, para que un texto hostil no repita lo mismo sin fin. */
interface Budget {
  left: number;
}

const budgetOf = (text: string): Budget => ({ left: 2 * text.length + 8_192 });

interface Split {
  /** Dónde empieza cada argumento. */
  starts: number[];
  /** Detrás de lo que cierra. */
  end: number;
}

/** Lo que hay entre el signo de `open` y el que lo cierra, partido por sus comas. */
function split(text: string, open: number, budget: Budget): Split | null {
  const stop = Math.min(text.length, open + MAX_SPAN, open + budget.left);
  const starts = [open + 1];
  let depth = 0;
  let at = open;
  for (; at < stop; at += 1) {
    const char = text.charAt(at);
    if (isQuote(char)) {
      for (at += 1; at < stop && text.charAt(at) !== char && text.charAt(at) !== "\n"; at += 1) {
        if (text.charAt(at) === "\\") at += 1;
      }
    } else if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") {
      depth -= 1;
      if (depth === 0) break;
    } else if (char === "," && depth === 1) starts.push(at + 1);
  }
  budget.left -= at - open;
  return depth === 0 && at < stop ? { starts, end: at + 1 } : null;
}

const blank = (text: string, at: number): number =>
  skipBlank(text, at, {
    lines: true,
    stop: Math.min(text.length, at + MAX_BLANK),
    commentEnd: nearest(text, "*/"),
    lineEnd: nearest(text, "\n"),
  });

/** Tapa lo que puede valer la expresión de `at`, si es una clave para `name`. */
function takeValue(source: Source, at: number, name: string, found: Finding[]): void {
  for (const key of new ValueReader(source, at, null).argument()) {
    const pieces = key.filter(({ mode, text }) => mode !== "call" || looksLikeKey(text));
    const value = pieces.map(({ text }) => text).join("");
    if (!isNamedKey(name, value)) continue;
    for (const { start, end } of pieces) found.push({ start, end, group: null });
  }
}

/** Las llamadas que declaran una opción de una orden. */
const DECLARES =
  /(?<![\w$])(option|add_option|add_argument|requiredOption|argument|Option)(?:<[\w.?]{1,40}>)?[ \t]{0,4}\(/g;
/** `default=`, `name:` y parecidos, delante de un argumento. */
const LABEL = /([A-Za-z_]\w{0,60})[ \t]{0,4}(?:=(?![=>])|:(?!:))[ \t]{0,8}/y;
/** Los nombres de argumento que dicen el valor por defecto de una opción. */
const OPTION_DEFAULT = /^(?:get)?default(?:value|valuefactory|_factory)?$/i;
/** `{ default: "…" }`, las opciones de yargs. */
const DEFAULT_FIELD = /(?<![\w$])default(?:Value)?["']?[ \t]{0,4}:[ \t\r\n]{0,40}/g;
/** `() => "…"` y `_ => "…"`, de C#. */
const LAMBDA = /(?:\([^()\n]{0,80}\)|[A-Za-z_]\w{0,60}|_)[ \t]{0,4}=>/y;
/** Lo que sigue encadenado a una declaración, como `.default("…")`. */
const CHAINED = /[ \t\r\n]{0,40}\.([A-Za-z_]\w{0,40})[ \t]{0,4}\(/y;
const NEW_BEFORE = /(?<![\w$])new[ \t]{1,4}(?:[\w$]{1,40}\.){0,4}$/;

interface Argument {
  at: number;
  label: string | null;
  /** El texto, si el argumento es uno solo. */
  literal: string | null;
}

function argumentAt(text: string, from: number): Argument {
  let at = blank(text, from);
  LABEL.lastIndex = at;
  const label = LABEL.exec(text)?.[1] ?? null;
  if (label !== null) at = LABEL.lastIndex;
  const literal = stringAt(text, at, MAX_STRING);
  const next = literal ? text.charAt(blank(text, literal.next)) : "";
  const isAlone = next === "," || next === ")";
  return { at, label, literal: literal && isAlone ? literal.fixed : null };
}

/** El nombre de clave de una opción: `--db-password`, `-p, --password <v>` o `password`. */
function optionName(written: string): string | null {
  if (!written.startsWith("-")) {
    // `<password>` y `[password]` son los argumentos de commander.
    if (/^[<[][\w-]{1,60}[>\]]$/.test(written)) return optionName(written.slice(1, -1));
    return /^[\w-]{1,60}$/.test(written) && endsAsKey(written) ? written : null;
  }
  for (const flag of written.split(/[ ,|=]{1,4}/, 8)) {
    const name = flag.replace(/^-{1,2}/, "").split(/[<[]/, 1)[0] as string;
    if (flag.startsWith("-") && endsAsKey(name)) return name;
  }
  return null;
}

/** La lista de `aliases: new[] { "--password" }`, de C#. */
const LISTED = /["']([^"'\n]{1,80})["']/g;

/** El nombre de clave de la opción que declaran estos argumentos; `null` si no es de una clave. */
function nameOf(text: string, args: readonly Argument[], spans: Split): string | null {
  for (const [index, { at, label, literal }] of args.entries()) {
    const isNaming = label === null || label === "name" || label === "aliases";
    if (!isNaming) continue;
    let written = literal === null ? [] : [literal];
    if (label === "aliases") {
      const end = spans.starts[index + 1] ?? spans.end;
      written = [...text.slice(at, end).matchAll(LISTED)].map(([, alias = ""]) => alias);
    }
    for (const each of written) {
      const name = optionName(each);
      if (name !== null) return name;
    }
  }
  return null;
}

function options(source: Source, found: Finding[]): void {
  const { text } = source;
  const budget = budgetOf(text);
  for (const match of text.matchAll(DECLARES)) {
    const [whole, method = ""] = match;
    const spans = split(text, match.index + whole.length - 1, budget);
    if (!spans) continue;
    const args = spans.starts.map((start) => argumentAt(text, start));
    const name = nameOf(text, args, spans);
    if (!name) continue;
    // En commander, tras la opción o el argumento y su descripción va el valor por defecto.
    const first = args[0]?.literal ?? "";
    const isCommander =
      method === "argument"
        ? /^[<[]/.test(first)
        : (method === "option" || method === "requiredOption") && first.startsWith("-");
    // En typer, el primer argumento es el valor por defecto.
    const isTyper =
      method === "Option" &&
      !NEW_BEFORE.test(text.slice(Math.max(0, match.index - 40), match.index));
    for (const [index, { at, label, literal }] of args.entries()) {
      LAMBDA.lastIndex = at;
      const isDefault =
        label === null
          ? (isCommander && index >= 2 && literal !== null && !literal.startsWith("-")) ||
            (isTyper && index === 0 && literal !== null && !literal.startsWith("-")) ||
            LAMBDA.test(text)
          : OPTION_DEFAULT.test(label);
      if (isDefault) takeValue(source, at, name, found);
      else if (text.charAt(at) === "{") {
        const end = spans.starts[index + 1] ?? spans.end;
        for (const field of text.slice(at, end).matchAll(DEFAULT_FIELD)) {
          takeValue(source, at + field.index + field[0].length, name, found);
        }
      }
    }
    let end = spans.end;
    for (let count = 0; count < MAX_CHAIN; count += 1) {
      CHAINED.lastIndex = end;
      const chained = CHAINED.exec(text);
      if (!chained) break;
      const open = CHAINED.lastIndex - 1;
      const next = split(text, open, budget);
      if (!next) break;
      if (chained[1] === "default") takeValue(source, blank(text, open + 1), name, found);
      end = next.end;
    }
  }
}

/** `@X(…)`, `@X` o el principio de un atributo de C#, `[X…`. */
const DECORATOR =
  /@[A-Za-z_$][\w$.]{0,80}(?:[ \t]{0,4}\()?|(?<=(?:^|[\n(,{;\]])[ \t]{0,40})\[[ \t]{0,4}(?:(?:property|field|param|return)[ \t]{0,4}:[ \t]{0,4})?(?:[A-Za-z_]\w{0,60}\.){0,4}[A-Za-z_]\w{0,60}(?=[ \t]{0,4}[(\],])/y;
const NEXT_DECORATOR = /@[A-Za-z_$]|(?<=(?:^|[\n(,{;\]])[ \t]{0,40})\[[ \t]{0,4}[A-Za-z_]/g;
/** El nombre del campo que sigue, con sus modificadores y, en C#, su tipo delante. */
const MEMBER =
  /(?:(?:public|private|protected|internal|static|readonly|declare|override|virtual|required|abstract|new|sealed|async|accessor|get|set)(?![\w$])[ \t\r\n]{1,40}){0,6}(?:[A-Za-z_][\w.]{0,60}(?:<[^<>\n]{0,60}>)?(?:\[\])?\??[ \t]{1,8})?([A-Za-z_$#][\w$]{0,60})/y;
/** Donde un decorador dice el valor por defecto. */
const DECORATOR_DEFAULT =
  /(?:(?<![\w$])default(?:Value)?["']?[ \t]{0,4}[:=]|(?<![\w$])Default(?:Value)?(?:Attribute)?[ \t]{0,4}\()[ \t\r\n]{0,40}/g;

function decorators(source: Source, found: Finding[]): void {
  const { text } = source;
  const budget = budgetOf(text);
  let done = 0;
  for (const match of text.matchAll(NEXT_DECORATOR)) {
    if (match.index < done) continue;
    let at = match.index;
    const spans: [number, number][] = [];
    for (let count = 0; count < MAX_CHAIN; count += 1) {
      DECORATOR.lastIndex = at;
      const decorator = DECORATOR.exec(text)?.[0];
      if (decorator === undefined) break;
      // De `[X(…)]` se recorre el corchete entero; de `@X(…)`, sus paréntesis.
      const open = decorator.startsWith("[") ? at : at + decorator.length - 1;
      let end = at + decorator.length;
      if (decorator.startsWith("[") || decorator.endsWith("(")) {
        const inside = split(text, open, budget);
        if (!inside) break;
        end = inside.end;
      }
      spans.push([at, end]);
      at = blank(text, end);
    }
    done = at;
    if (spans.length === 0) continue;
    MEMBER.lastIndex = at;
    const name = MEMBER.exec(text)?.[1];
    if (name === undefined || !endsAsKey(name)) continue;
    for (const [from, to] of spans) {
      for (const field of text.slice(from, to).matchAll(DECORATOR_DEFAULT)) {
        takeValue(source, from + field.index + field[0].length, name, found);
      }
    }
  }
}

const HAS_KEY = /pass|pwd|secret|token|api[_-]?key/i;

export function declarationKeys(text: string, found: Finding[], extended: boolean): void {
  if (!HAS_KEY.test(text)) return;
  if (text.includes("ption") || text.includes("argument")) {
    options(sourceOf(text, extended), found);
  }
  if (/[dD]efault/.test(text)) decorators(sourceOf(text, extended), found);
}
