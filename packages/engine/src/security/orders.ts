// Las órdenes y los archivos de configuración de la R4 de la 3.10. Solo añaden. Cada forma busca su
// palabra y mira lo que la sigue, con tope; en un archivo de código, como las demás órdenes, lo que
// no va entre comillas solo se mira en cadenas y comentarios.
import { isReference } from "./assignments";
import { isCodeShaped, isSignedReference } from "./code-shape";
import { trimmed } from "./commands";
import { type Finding, MASK } from "./finding";
import { isDisplayed, isNamedKey, isWritten, looksLikeKey } from "./judge";
import { endsAsKey, KEY_NAME, namesPassword } from "./names";
import { PROSE, written } from "./options";
import { zonesOf } from "./zones";

/** Qué se le pide a lo que va separado de su nombre por un blanco: puede ser una frase. */
type Kind = "given" | "spaced" | "plain";

interface Candidate {
  start: number;
  value: string;
  /** El nombre de clave, o `password` si la orden ya dice que lo es. */
  name: string;
  kind: Kind;
  /** Un valor entre comillas de `name:` y `value:` se mira también en el código. */
  isData?: boolean;
}

/** `$X`, `$(…)`, `${…}` y `%X%`: lo que se rellena al ejecutar. */
const FILLED = /^\$|\$[({]|^%[^%]*%|\{\{/;
/** `--secret id=npmrc,src=.npmrc` dice de dónde leerlo. */
const SOURCE = /^(?:id|src|source|type|env|target)=/;

function accepted({ name, value, kind }: Candidate): boolean {
  if (value.startsWith("-") || value.includes(MASK)) return false;
  // `existingSecret` y `secretref:x` nombran dónde está el secreto, no lo escriben.
  if (/existing[_-]?secret(?:[_-]?name)?$/i.test(name) || /^secretref:/i.test(value)) return false;
  if (FILLED.test(value) || SOURCE.test(value)) return false;
  if (isReference(value) || isSignedReference(value)) return false;
  if (/[([]/.test(value) && isCodeShaped(value)) return false;
  if (kind === "plain") return isWritten(value, namesPassword(name));
  if (kind === "given") return isNamedKey(name, value);
  if (PROSE.test(value) || /^(?:string|string_value|with|without|required|optional)$/i.test(value))
    return false;
  if (isDisplayed(value)) return false;
  if (namesPassword(name)) return isWritten(value, true);
  return !/^[a-z]+$/.test(value) && isNamedKey(name, value);
}

/** Lo escrito en `at`, con o sin comillas. */
function read(text: string, at: number, name: string, kind: Kind): Candidate {
  const { start, value } = written(text, at);
  return { start, value: trimmed(value), name, kind };
}

/** `--db-password x`, `--api-key=x` y `--settings.password=x`. */
const OPTION = new RegExp(
  `(?<![\\w-])--(?:[A-Za-z0-9]{1,30}[-_.]){0,6}(${KEY_NAME})([ \\t]{1,4}(?:\\\\\\r?\\n[ \\t]{0,40})?|=)`,
  "gi",
);
/** La misma, en una lista de argumentos: `["--token", "x"]`. */
const LISTED_OPTION = new RegExp(
  `(["'\`])--(?:[A-Za-z0-9]{1,30}[-_.]){0,6}(${KEY_NAME})\\1[ \\t\\r\\n]{0,40},[ \\t\\r\\n]{0,40}(?=["'\`])`,
  "gi",
);
/** `--requirepass x`, de `redis-server`, también en una lista. */
const REQUIRE_PASS =
  /(?<![\w-])--requirepass(?:["'][ \t]{0,4},[ \t\r\n]{0,40}|[ \t]{1,4}|=)(?=\S)/g;
/** `vercel env add NOMBRE`: el valor va en `--value` o llega por la entrada. */
const VERCEL_GIVEN =
  /(?<![\w-])vercel[ \t]{1,4}env[ \t]{1,4}add[ \t]{1,4}([A-Za-z_]\w{0,80})(?![\w=])[^\n;&|]{0,200}?(?:[ \t]--value(?:[ \t]{1,4}|=)|<<<[ \t]{0,4})/g;
/** `echo x | vercel env add NOMBRE`, y con `printf`. */
const VERCEL_PIPED =
  /(?<![\w-])(?:echo|printf)[ \t]{1,4}(?:-[neE]{1,3}[ \t]{1,4}){0,3}(?:(["'])%s(?:\\n)?\1[ \t]{1,4})?(?=(?:"[^"\n]{0,300}"|'[^'\n]{0,300}'|[^\s"'|;&<>]{1,300})[ \t]{0,4}\|[ \t]{0,4}(?:(?:npx|pnpm|yarn|bunx)[ \t]{1,4}(?:(?:exec|dlx)[ \t]{1,4})?)?vercel[ \t]{1,4}env[ \t]{1,4}add[ \t]{1,4}([A-Za-z_]\w{0,80}))/g;
/** La opción y su valor, cada uno en un elemento de una lista de YAML. */
const YAML_OPTION =
  /^[ \t]{0,40}-[ \t]{1,4}(["']?)--(requirepass|token|api-key|password|db-password)\1[ \t]{0,20}(?:#[^\n]{0,200})?\r?\n[ \t]{0,40}-[ \t]{1,4}(?=\S)/gm;
/** `_authToken=x` y `_password=x`, de un `.npmrc`. */
const NPM = /(?<![A-Za-z0-9])_(authToken|password)[ \t]{0,4}=[ \t]{0,4}/g;
/** `setx NOMBRE x`. */
const SETX =
  /(?<![\w-])setx(?:\.exe)?[ \t]{1,4}(?:\/[A-Za-z][ \t]{1,4}){0,3}["']?([A-Za-z_]\w{0,80})["']?[ \t]{1,4}/gi;
/** `aws configure set nombre x`. */
const AWS =
  /(?<![\w-])aws[ \t]{1,4}configure[ \t]{1,4}set[ \t]{1,4}(?:--profile[ \t=]{1,4}[\w.-]{1,60}[ \t]{1,4})?([\w.-]{1,120})[ \t]{1,4}/g;
/** `gh secret set NOMBRE --body x`: el nombre no hace falta, que es un secreto. */
const GH =
  /(?<![\w-])gh[ \t]{1,4}secret[ \t]{1,4}set(?![\w-])[^\n;&|]{0,200}?[ \t](?:--body|-b)(?:[ \t]{1,4}|=)/g;
/** `redis-cli -h h -a x`. */
const REDIS = /(?<![\w-])redis-cli(?![\w-])[^\n;&|]{0,200}?[ \t](?:-a|--pass)[ \t]{1,4}/g;
/** Lo que precede a pares `nombre=valor`: `helm --set`, `terraform -var` y `npm run x --`. */
const PAIR_LEADS: readonly RegExp[] = [
  /(?<![\w-])--set(?:-string)?(?:[ \t]{1,4}|=)/g,
  /(?<![\w-])-var(?:[ \t]{1,4}|=)/g,
  /(?<![\w-])(?:npm|pnpm|yarn|bun)[ \t]{1,4}[^\n;&|]{0,120}?[ \t]--[ \t]{1,4}/g,
  /(?<![\w-])vercel[ \t]{1,4}env[ \t]{1,4}add[ \t]{1,4}/g,
];
const PAIR =
  /["']?([A-Za-z_][\w.[\]-]{0,120})=("[^"\n]{0,300}"|'[^'\n]{0,300}'|[^\s"'`,;&|<>\\]{0,512})["']?/y;
const NEXT_PAIR = /,|[ \t]{1,8}/y;
const MAX_PAIRS = 20;

/** `ENV NOMBRE valor` de un Dockerfile, con el valor solo hasta el final. */
const ENV_LINE =
  /^[ \t]{0,40}(?:(?:\*|\/\/|#|>|\$)[ \t]{1,4})?ENV[ \t]{1,8}([A-Za-z_]\w{0,80})[ \t]{1,8}(?=[^\s=][^\s]{0,512}[ \t]{0,40}\r?$)/gm;

/** `name: NOMBRE` y `value: x`, de Kubernetes, en dos líneas o en una. */
const NAMED_VALUE =
  /(?<![\w-])["']?name["']?[ \t]{0,4}:[ \t]{0,4}(["']?)([A-Za-z_][\w.:-]{0,80})\1[ \t]{0,20}(?:,[ \t\r\n]{0,80}|(?:#[^\n]{0,200})?\r?\n(?:[ \t]{0,80}#[^\n]{0,200}\r?\n){0,3}[ \t]{0,80}(?:(?:\*|\/\/|#)[ \t]{1,4})?)["']?value["']?[ \t]{0,4}:[ \t]{0,8}/gi;
const ENV_STYLE = /^[A-Z0-9_]+$/i;

/**
 * Lo que sigue a cada `pattern`. Lo que ya es parte de un valor leído no se lee otra vez: repetido
 * sin fin, sería volver sobre lo mismo en cada nombre.
 */
function each(
  text: string,
  pattern: RegExp,
  found: Candidate[],
  name: (match: RegExpExecArray) => [string, Kind] | null,
): void {
  let done = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index < done) continue;
    const named = name(match);
    if (!named) continue;
    const candidate = read(text, match.index + match[0].length, ...named);
    found.push(candidate);
    done = candidate.start + candidate.value.length;
  }
}

function options(text: string, found: Candidate[]): void {
  each(text, OPTION, found, ([whole, name = "", sign]) =>
    // `--password` ya lo lee `options.ts`, que además reconoce una ayuda.
    /^--password[\s=]/i.test(whole) ? null : [name, sign === "=" ? "given" : "spaced"],
  );
  each(text, LISTED_OPTION, found, ([, , name = ""]) => [name, "given"]);
  each(text, REQUIRE_PASS, found, () => ["password", "plain"]);
  each(text, YAML_OPTION, found, ([, , name = ""]) =>
    /token|key/i.test(name) ? [name, "given"] : ["password", "plain"],
  );
}

function commands(text: string, found: Candidate[]): void {
  each(text, NPM, found, ([, name = ""]) => [name, "given"]);
  for (const pattern of [SETX, AWS]) {
    each(text, pattern, found, ([, name = ""]) => (endsAsKey(name) ? [name, "spaced"] : null));
  }
  for (const pattern of [GH, REDIS]) each(text, pattern, found, () => ["password", "plain"]);
  if (text.includes("vercel")) {
    each(text, VERCEL_GIVEN, found, ([, name = ""]) => (endsAsKey(name) ? [name, "given"] : null));
    each(text, VERCEL_PIPED, found, ([, , name = ""]) =>
      endsAsKey(name) ? [name, "given"] : null,
    );
  }
}

function pairs(text: string, found: Candidate[]): void {
  for (const lead of PAIR_LEADS) {
    /** Hasta dónde se ha leído una tanda: lo de dentro no se vuelve a leer. */
    let done = 0;
    for (const match of text.matchAll(lead)) {
      if (match.index < done) continue;
      let at = match.index + match[0].length;
      for (let count = 0; count < MAX_PAIRS; count += 1) {
        PAIR.lastIndex = at;
        const pair = PAIR.exec(text);
        if (!pair) break;
        const [, name = "", value = ""] = pair;
        const start = at + pair[0].indexOf("=") + 1;
        if (endsAsKey(name)) found.push(read(text, start, name, "given"));
        done = PAIR.lastIndex;
        NEXT_PAIR.lastIndex = PAIR.lastIndex;
        if (value === "" || !NEXT_PAIR.test(text)) break;
        at = NEXT_PAIR.lastIndex;
      }
    }
  }
}

function environment(text: string, found: Candidate[]): void {
  for (const match of text.matchAll(ENV_LINE)) {
    const [whole, name = ""] = match;
    if (endsAsKey(name)) found.push(read(text, match.index + whole.length, name, "given"));
  }
}

function namedValues(text: string, found: Candidate[]): void {
  for (const match of text.matchAll(NAMED_VALUE)) {
    const [whole, , name = ""] = match;
    if (!endsAsKey(name)) continue;
    const at = match.index + whole.length;
    const isQuoted = text.charAt(at) === '"' || text.charAt(at) === "'";
    const candidate = read(text, at, name, "given");
    // Sin comillas, en el código es una variable: hace falta un nombre de entorno o pinta de clave.
    if (!isQuoted && !ENV_STYLE.test(name) && !looksLikeKey(candidate.value)) continue;
    found.push({ ...candidate, isData: isQuoted });
  }
}

export function orderKeys(text: string, found: Finding[], isCode: boolean): void {
  const candidates: Candidate[] = [];
  if (text.includes("--")) options(text, candidates);
  commands(text, candidates);
  pairs(text, candidates);
  if (text.includes("ENV")) environment(text, candidates);
  namedValues(text, candidates);
  candidates.sort((a, b) => a.start - b.start);
  const zone = zonesOf(text);
  for (const candidate of candidates) {
    const { start, value, isData } = candidate;
    if (!value || !accepted(candidate)) continue;
    if (isCode && !isData && !zone(start).isProse) continue;
    found.push({ start, end: start + value.length, group: null });
  }
}
