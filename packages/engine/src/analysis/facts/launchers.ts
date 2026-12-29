// Qué órdenes lanza cada script de `package.json`, para saber cuál lanza las pruebas (R20).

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
const COVERAGE_TAKES_VALUE = new Set([
  ...["-r", "--reporter", "--require", "-n", "--include", "-x", "--exclude", "-e", "--extension"],
  ...["-o", "--reports-dir", "--report-dir", "-t", "--temp-dir", "--temp-directory", "-c"],
  ...["--config", "--src"],
]);
const VALUES_OF: Record<string, Set<string>> = {
  nyc: COVERAGE_TAKES_VALUE,
  c8: COVERAGE_TAKES_VALUE,
};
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
    // Tras una cobertura, un número solo nunca es la orden.
    else if (COVERAGE.has(wrapper) && NUMBER.test(word)) at += 1;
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
  return { command, rest: words.slice(at + 1) };
}

/**
 * Como `vitest` o `playwright test`. Una pasada por script; si varios lanzan lo mismo, gana el que
 * se llama `test`.
 */
export function launchers(scripts: [string, string][]): Map<string, string> {
  const found = new Map<string, string>();
  const add = (command: string, script: string) => {
    if (!found.has(command) || script === "test") found.set(command, script);
  };
  for (const [name, text] of scripts) {
    for (const part of text.split(/&&|\|\||[;|]/)) {
      const run = invocation(part.trim().split(/\s+/));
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
