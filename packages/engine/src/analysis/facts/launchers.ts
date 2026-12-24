// Qué órdenes lanza cada script de `package.json`, para saber cuál lanza las pruebas (R20).

/** Lo que va delante de la orden de verdad. */
const WRAPPERS = new Set([
  ...["npx", "cross-env", "env", "dotenv", "npm", "pnpm", "yarn", "bun", "bunx"],
  ...["exec", "x", "dlx"],
]);
/** `yarn run vitest` lanza el ejecutable; `npm run x` solo lanza otro script. */
const RUNNERS = new Set(["pnpm", "yarn", "bun"]);
/** Las opciones de esos cuyo valor va en la palabra siguiente. */
const TAKES_VALUE = new Set(["-p", "--package", "-e", "-c", "-C", "--dir", "--filter"]);
const ASSIGNMENT = /^[A-Za-z_]\w*=/;
const LOCAL_BINARY = /^(?:\.\/)?node_modules\/\.bin\//;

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
    } else if (wrapper !== "" && word.startsWith("-")) at += TAKES_VALUE.has(word) ? 2 : 1;
    else if (ASSIGNMENT.test(word)) at += 1;
    else break;
  }
  return at;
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
      const words = part.trim().split(/\s+/);
      const at = commandAt(words);
      const command = words[at]?.replace(LOCAL_BINARY, "");
      if (command === undefined) continue;
      add(command, name);
      const argument = words[at + 1];
      if (argument !== undefined) add(`${command} ${argument}`, name);
    }
  }
  return found;
}
