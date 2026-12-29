// Qué órdenes lanza cada script de un manifiesto, para saber cuál lanza las pruebas (R20).

/** Lo que va delante de la orden de verdad. */
const WRAPPERS = new Set([
  ...["npx", "cross-env", "env", "dotenv", "npm", "pnpm", "yarn", "bun", "bunx"],
  ...["exec", "x", "dlx"],
  // Miden la cobertura de la orden que les sigue.
  ...["nyc", "c8"],
]);
/** `yarn run vitest` lanza el ejecutable; `npm run x` solo lanza otro script. */
const RUNNERS = new Set(["pnpm", "yarn", "bun"]);
/** Las opciones de cada envoltorio cuyo valor va en la palabra siguiente. */
const TAKES_VALUE = new Set(["-p", "--package", "-e", "-c", "-C", "--dir", "--filter"]);
const COVERAGE_TAKES_VALUE = [
  ...["-r", "--reporter", "--require", "-n", "--include", "-x", "--exclude", "-e", "--extension"],
  ...["-o", "--reports-dir", "--report-dir", "-t", "--temp-dir", "--temp-directory"],
  ...["--config", "--src"],
];
const VALUES_OF: Record<string, Set<string>> = {
  // En `nyc`, `-c` es `--cache`, sin valor; en `c8`, el archivo de configuración.
  nyc: new Set(COVERAGE_TAKES_VALUE),
  c8: new Set([...COVERAGE_TAKES_VALUE, "-c"]),
};
/** Lo que puede escribirse tras una opción que se activa o no. */
const SWITCHES = new Set(["true", "false"]);
const PYTHONS = new Set(["python", "python3", "py"]);
const SHELLS = new Set(["sh", "bash", "zsh"]);
/** Las de `coverage run` cuyo valor va en la palabra siguiente. */
const RUN_TAKES_VALUE = new Set([
  ...["--source", "--include", "--omit", "--rcfile", "--context", "--data-file", "--concurrency"],
]);
/** Las de `node` cuyo valor va en la palabra siguiente, antes del archivo que ejecuta. */
const NODE_TAKES_VALUE = new Set([
  ...["-r", "--require", "--import", "--loader", "--experimental-loader", "--env-file"],
  ...["--conditions", "-C"],
]);
const ASSIGNMENT = /^[A-Za-z_]\w*=/;
const LOCAL_BINARY = /^(?:\.\/)?node_modules\/\.bin\//;

/** Con esto la herramienta informa, instala o limpia: no lanza ninguna prueba. */
const INFO_OPTIONS = new Set([
  ...["--version", "--help", "-h", "-V", "--init", "--clearCache", "--showConfig"],
  ...["--list", "--listTests", "--list-reporters", "--list-interfaces"],
]);
/** Las subórdenes que no las lanzan, de cada herramienta: para otra, son un filtro de archivos. */
const OTHER_TASKS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["cypress", new Set(["install", "verify", "info", "cache", "version", "help"])],
  [
    "playwright",
    new Set([
      ...["install", "uninstall", "codegen", "help"],
      ...["show-report", "show-trace", "merge-reports"],
    ]),
  ],
  ["vitest", new Set(["bench", "list", "init"])],
  ["mocha", new Set(["init"])],
  ["jasmine", new Set(["init", "version", "help"])],
]);
/** Las que miden la cobertura de la orden que les sigue. */
const COVERAGE = new Set(["nyc", "c8"]);
/** El umbral de una cobertura, como en `--lines 80`. */
const NUMBER = /^\d+(?:\.\d+)?$/;

/** Dónde está la orden, saltando lo que la envuelve, sus opciones y las variables. */
function commandAt(words: string[]): number {
  const dashes = words.indexOf("--");
  let wrapper = "";
  let at = 0;
  while (at < words.length) {
    const word = words[at] as string;
    if (WRAPPERS.has(word) || (word === "run" && RUNNERS.has(wrapper))) {
      wrapper = word;
      // `dotenv … -- orden`: lo de antes es suyo.
      at = word === "dotenv" && dashes > at ? dashes : at + 1;
    } else if (wrapper !== "" && word.startsWith("-")) {
      at += (VALUES_OF[wrapper] ?? TAKES_VALUE).has(word) ? 2 : 1;
    } else if (ASSIGNMENT.test(word)) at += 1;
    // Tras una cobertura, un número solo o `false` nunca son la orden.
    else if (COVERAGE.has(wrapper) && (NUMBER.test(word) || SWITCHES.has(word))) at += 1;
    else break;
  }
  return at;
}

/** La herramienta de `node node_modules/jest/bin/jest.js`; `null` si no es la de un paquete. */
function toolOf(file: string): string | null {
  const parts = file.split("/");
  const at = parts.indexOf("node_modules");
  const owner = parts[at + 1];
  if (at < 0 || owner === undefined) return null;
  const last = parts[parts.length - 1] as string;
  const [base = ""] = last.replace(/^_/, "").split(".", 1);
  // `cli.js` o `index.js` no dicen cuál es: lo dice el paquete (`@playwright/test`, el ámbito).
  return base === "cli" || base === "index" ? owner.replace(/^@/, "") : base;
}

/**
 * El módulo de `python -m módulo` y el de `coverage run -m módulo`, con lo que le sigue. `left`: como
 * en `python -m coverage run -m pytest`, no hay más de dos.
 */
function moduleRun(command: string, rest: string[], left = 2): { command: string; rest: string[] } {
  let at = 0;
  if (PYTHONS.has(command)) {
    while (rest[at]?.startsWith("-") && rest[at] !== "-m") at += 1;
  } else if (command === "coverage" && rest[0] === "run") {
    at = 1;
    while (rest[at]?.startsWith("-") && rest[at] !== "-m") {
      at += RUN_TAKES_VALUE.has(rest[at] as string) ? 2 : 1;
    }
  } else return { command: command === "py.test" ? "pytest" : command, rest };
  const name = rest[at + 1];
  if (rest[at] !== "-m" || name === undefined || left === 0) return { command, rest };
  return moduleRun(name, rest.slice(at + 2), left - 1);
}

/** La orden y lo que le sigue. */
function invocation(words: string[]): { command: string; rest: string[] } | null {
  const at = commandAt(words);
  const command = words[at]?.replace(LOCAL_BINARY, "");
  if (command === undefined) return null;
  if (command === "node") {
    let file = at + 1;
    while (words[file]?.startsWith("-")) {
      file += NODE_TAKES_VALUE.has(words[file] as string) ? 2 : 1;
    }
    const tool = toolOf(words[file] ?? "");
    if (tool !== null) return { command: tool, rest: words.slice(file + 1) };
  }
  return moduleRun(command, words.slice(at + 1));
}

/** Dónde se cierra la comilla de `from`; `-1` si no se cierra. */
function closing(text: string, from: number): number {
  const quote = text.charAt(from);
  if (quote === "'") return text.indexOf(quote, from + 1);
  for (let at = from + 1; at < text.length; at += 1) {
    if (text.charAt(at) === "\\") at += 1;
    else if (text.charAt(at) === quote) return at;
  }
  return -1;
}

const SPACE = /\s/;

/**
 * Las órdenes de un texto de consola: las separan `&&`, `||`, `;`, `|` y los saltos de línea que no
 * van entre comillas, y los comentarios no cuentan. Una comilla sin cerrar es un carácter más.
 */
function split(text: string): string[] {
  const parts: string[] = [];
  /** Las que ya se sabe que no se vuelven a cerrar: así no se buscan otra vez. */
  const unclosed = new Set<string>();
  let from = 0;
  const cut = (to: number, next: number) => {
    parts.push(text.slice(from, to));
    from = next;
  };
  for (let at = 0; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === "\\") at += 1;
    else if ((char === '"' || char === "'") && !unclosed.has(char)) {
      const end = closing(text, at);
      if (end < 0) unclosed.add(char);
      else at = end;
    } else if (char === "#" && (at === 0 || SPACE.test(text.charAt(at - 1)))) {
      const end = text.indexOf("\n", at);
      const next = end < 0 ? text.length : end + 1;
      cut(at, next);
      at = next - 1;
    } else if (char === ";" || char === "|" || char === "\n") cut(at, at + 1);
    else if (char === "&" && text.charAt(at + 1) === "&") {
      cut(at, at + 2);
      at += 1;
    }
  }
  cut(text.length, text.length);
  return parts;
}

const wordsOf = (part: string): string[] => part.trim().split(/\s+/);

/** Las órdenes de un script de consola, cada una en palabras, con las de un `sh -c "…"`. */
export function shellCommands(text: string): string[][] {
  return split(text).flatMap((part) => {
    const words = wordsOf(part);
    const run = invocation(words);
    if (!run || !SHELLS.has(run.command) || run.rest[0] !== "-c") return [words];
    const argument = part.slice(part.indexOf("-c") + 2).trimStart();
    const end = argument.startsWith('"') || argument.startsWith("'") ? closing(argument, 0) : -1;
    // Un solo nivel: dentro, otro `sh -c` no se abre.
    return end < 0 ? [words] : [words, ...split(argument.slice(1, end)).map(wordsOf)];
  });
}

/**
 * Como `vitest` o `playwright test`. Una pasada por script; si varios lanzan lo mismo, gana el que
 * se llama `test`.
 */
export function launchedBy(scripts: Iterable<[string, string[][]]>): Map<string, string> {
  const found = new Map<string, string>();
  const add = (command: string, script: string) => {
    if (!found.has(command) || script === "test") found.set(command, script);
  };
  for (const [name, commands] of scripts) {
    for (const words of commands) {
      const run = invocation(words);
      if (run === null) continue;
      const [argument] = run.rest;
      if (run.rest.some((word) => INFO_OPTIONS.has(word))) continue;
      if (argument !== undefined && OTHER_TASKS.get(run.command)?.has(argument)) continue;
      add(run.command, name);
      if (argument !== undefined) add(`${run.command} ${argument}`, name);
    }
  }
  return found;
}

export const launchers = (scripts: [string, string][]): Map<string, string> =>
  launchedBy(scripts.map(([name, text]) => [name, shellCommands(text)]));
