/**
 * Escribe `expected.json` de los proyectos de referencia con lo que el motor saca hoy.
 * Uso: node scripts/expected-fixtures.mjs. El resultado se revisa a mano contra el código.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";

const PROJECTS = ["ts-basic", "js-basic"];
const WIDTH = 100;

// Node quita los tipos, pero no completa las extensiones que omite `src`.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && context.parentURL?.includes("/packages/engine/")) {
      for (const suffix of [".ts", "/index.ts"]) {
        const url = new URL(specifier + suffix, context.parentURL);
        if (existsSync(url)) return next(url.href, context);
      }
    }
    return next(specifier, context);
  },
});

const { createCodeParser, languageAdapters } = await import("../packages/engine/src/index.ts");
const { nodeHost } = await import("../packages/engine/test/node-host.ts");
const parser = createCodeParser(nodeHost);
const signal = { aborted: false };

async function extract(path, source) {
  const lower = path.toLowerCase();
  const adapter = languageAdapters.find((candidate) =>
    candidate.extensions.some((extension) => lower.endsWith(`.${extension}`)),
  );
  if (!adapter) return null;
  const request = { source, grammar: adapter.grammarFor(path), timeLimitMs: 60_000, signal };
  const result = await parser.parse({ ...request, now: () => 0 }, (tree) =>
    adapter.extract({ path, source, tree, signal }),
  );
  if (result.status !== "parsed") throw new Error(`${path}: ${result.status}`);
  return result.value;
}

/** Como `JSON.stringify` con sangría, pero en una línea lo que cabe: se revisa mucho mejor. */
function format(value, indent = "", used = 0) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const isList = Array.isArray(value);
  const entries = Object.entries(value);
  const [open, close] = isList ? ["[", "]"] : ["{", "}"];
  if (entries.length === 0) return open + close;
  const inner = `${indent}  `;
  const parts = entries.map(([key, item]) => {
    const label = isList ? "" : `${JSON.stringify(key)}: `;
    return label + format(item, inner, label.length);
  });
  const line = isList ? `[${parts.join(", ")}]` : `{ ${parts.join(", ")} }`;
  if (!line.includes("\n") && indent.length + used + line.length < WIDTH) return line;
  return `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${indent}${close}`;
}

for (const project of PROJECTS) {
  const folder = new URL(`../fixtures/projects/${project}/`, import.meta.url);
  const expected = {};
  for (const file of readdirSync(folder).sort()) {
    if (file === "expected.json") continue;
    const result = await extract(file, readFileSync(new URL(file, folder), "utf8"));
    if (result) expected[file] = result;
  }
  writeFileSync(new URL("expected.json", folder), `${format(expected)}\n`);
  console.log(`${project}: ${Object.keys(expected).length} archivos`);
}
