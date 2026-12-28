// Que el código no hable de lenguajes ni de marcos web donde no debe (R12 y R13 de la 3.5). Mira los
// tokens, así que los comentarios no cuentan. Los lenguajes salen del registro: uno nuevo queda
// vigilado sin tocar esto.
import { NPM, NUGET, PYPI } from "../src/analysis/facts/known";
import { type Token, tokenize } from "./architecture";

export interface Language {
  id: string;
  label: string;
  extensions: readonly string[];
}

export interface Named {
  name: string;
  line: number;
}

/** En minúsculas, sin el `.` o el `*.` de delante. */
const bare = (text: string) => text.toLowerCase().replace(/^\*?\./, "");

export const languageWords = (languages: readonly Language[]): Set<string> =>
  new Set(languages.flatMap(({ id, label, extensions }) => [id, label, ...extensions].map(bare)));

/** `Next.js` y `next-js` son `nextjs`. */
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9#]+/g, "");

/** Los marcos que se reconocen en los manifiestos, y los que dan los adaptadores en un endpoint. */
export const FRAMEWORK_WORDS: ReadonlySet<string> = new Set([
  ...[...NPM, ...PYPI, ...NUGET].flatMap(([dependency, { name, kind }]) => {
    if (kind !== "framework") return [];
    return /^[a-z]+$/.test(dependency) ? [dependency, squash(name)] : [squash(name)];
  }),
  ...["express", "fastify", "nestjs", "next", "django", "flask", "fastapi", "aspnet", "minimalapi"],
]);

/** Los trozos de un texto y los de cada dos seguidos: `Fast-Api` es también `fastapi`. */
function candidates(parts: readonly string[]): string[] {
  const words = parts.filter(Boolean).map((part) => part.toLowerCase());
  return [...words, words.join(""), ...words.slice(1).map((word, at) => `${words[at]}${word}`)];
}

/** Los de un texto. */
const inText = (text: string) => candidates(text.split(/[^a-zA-Z0-9#]+/));
/**
 * Los de una expresión regular: sin `\p{…}`, `\b` y demás, y con cada clase reducida a su primera
 * letra, así que `[jt]sx?` es `jsx` y `licen[cs]e` no es `cs`.
 */
const inRegex = (regex: string) =>
  inText(
    regex
      .replace(/\\[pP]\{[^}]*\}|\\[a-zA-Z]/g, " ")
      .replace(/\[(?:\\.|([a-zA-Z0-9])|[^\]])(?:\\.|[^\]\\])*\]/g, (_, first = " ") => first),
  );
const inLiteral = ({ type, value }: Token) =>
  type === "regex" ? inRegex(value) : [bare(value), ...inText(value)];
/** Los de un identificador en `camelCase` o `SNAKE_CASE`. */
const inName = (name: string) => candidates(name.split(/_|(?<=[a-z0-9])(?=[A-Z])/));

/** `next` es también «lo siguiente»: como nombre de variable no dice nada. */
const COMMON_WORDS = new Set(["next"]);

const isLiteral = ({ type }: Token) => type === "string" || type === "template" || type === "regex";

/** R13: cualquier literal o identificador que nombre uno de `words`. */
export function namedIn(source: string, words: ReadonlySet<string>): Named[] {
  return tokenize(source).tokens.flatMap((token) => {
    if (!isLiteral(token) && token.type !== "word") return [];
    const found =
      token.type === "word"
        ? inName(token.value).find((word) => words.has(word) && !COMMON_WORDS.has(word))
        : inLiteral(token).find((word) => words.has(word));
    return found === undefined ? [] : [{ name: token.value, line: token.line }];
  });
}

/** `["python", "Python"]`: el identificador y cómo se enseña, en un archivo de textos. */
function isDisplayPair(tokens: Token[], i: number, languages: readonly Language[]): boolean {
  const start = tokens[i - 1]?.value === "[" ? i : i - 2;
  const [open, id, comma, name, close] = tokens.slice(start - 1, start + 4);
  if (open?.value !== "[" || comma?.value !== "," || close?.value !== "]") return false;
  if (id?.type !== "string" || name?.type !== "string") return false;
  return languages.some(
    (language) =>
      language.id === id.value && (name.value === language.label || bare(name.value) === id.value),
  );
}

/** `__init__.py`, `/index.ts` o `.d.ts`: un archivo o una ruta, no una frase. */
const isSourceFile = (text: string, extensions: ReadonlySet<string>): boolean =>
  !/\s/.test(text) &&
  text.includes(".") &&
  extensions.has(text.slice(text.lastIndexOf(".") + 1).toLowerCase());

/** El nombre de un producto que acaba como un archivo: solo se deja en un `texts.ts`. */
const PRODUCT_NAMES: ReadonlySet<string> = new Set(["Node.js"]);

/** Una regla de un entorno de ejecución (`node:fs`, `bun:test`), también como expresión regular. */
const RUNTIME_PREFIX = /^\/?\^?(?:node|bun|deno):/;

/** Las llamadas que leen su texto como una expresión regular. */
const TAKES_REGEX = new Set(["RegExp", "match", "matchAll", "search"]);

/** Lo escrito en un texto que se usa como expresión regular, con sus barras como las verá ella. */
const isRegexWith = (tokens: Token[], i: number, words: ReadonlySet<string>): boolean =>
  tokens[i - 1]?.value === "(" &&
  TAKES_REGEX.has(tokens[i - 2]?.value ?? "") &&
  inRegex((tokens[i]?.value ?? "").replaceAll("\\\\", "\\")).some((word) => words.has(word));

/**
 * R12: un literal que es un lenguaje, una extensión o un archivo de código, una expresión regular
 * que los busca (también escrita como texto), o una clave o un miembro que se llama así. Una frase
 * que los nombra es un texto, no una condición. También, un literal con el prefijo de un entorno de
 * ejecución.
 *
 * Deja pasar solo tres cosas: en un `texts.ts`, la pareja `[identificador, nombre]` y «Node.js»; y en
 * `markdown.ts`, `INFO`, las etiquetas que admite la valla de un bloque de código.
 */
export function conditionsByLanguage(
  file: string,
  source: string,
  languages: readonly Language[],
): Named[] {
  const words = languageWords(languages);
  const extensions = new Set(languages.flatMap((language) => language.extensions.map(bare)));
  const { tokens } = tokenize(source);
  return tokens.flatMap((token, i) => {
    const before = tokens[i - 1]?.value;
    let isFound = false;
    if (token.type === "string" || token.type === "template") {
      const isTexts = file.endsWith("/texts.ts");
      isFound = words.has(bare(token.value));
      if (isFound && isTexts) isFound = !isDisplayPair(tokens, i, languages);
      else if (!isFound && !(isTexts && PRODUCT_NAMES.has(token.value))) {
        isFound = isSourceFile(token.value, extensions) || isRegexWith(tokens, i, words);
      }
    } else if (token.type === "regex") {
      const isFenceList = file === "generators/markdown.ts" && tokens[i - 2]?.value === "INFO";
      isFound = !isFenceList && inRegex(token.value).some((word) => words.has(word));
    } else if (token.type === "word" && words.has(token.value.toLowerCase())) {
      const isKey = tokens[i + 1]?.value === ":" && (before === "{" || before === ",");
      isFound = isKey || before === "." || before === "?.";
    }
    isFound ||= isLiteral(token) && RUNTIME_PREFIX.test(token.value);
    return isFound ? [{ name: token.value, line: token.line }] : [];
  });
}
