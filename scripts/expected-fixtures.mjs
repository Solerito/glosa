/**
 * Escribe `expected.json` de los proyectos de referencia con lo que el motor saca hoy.
 * Uso: node scripts/expected-fixtures.mjs. El resultado se revisa a mano contra el código.
 */
import { existsSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";

/** De estos se guarda todo lo que da cada archivo. */
const EXTRACTED = ["ts-basic", "js-basic", "py-basic", "cs-basic"];
/** De estos, lo enlazado, en líneas. */
const LINKED = ["ts-workspace", "ts-api", "py-workspace", "py-api", "cs-workspace", "cs-api"];
/** De estos, los hechos del proyecto, con cada origen como `archivo:línea`. */
const FACTS = ["facts"];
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

const { extract } = await import("../packages/engine/test/adapter-helpers.ts");
const { FIXTURES, readFolder } = await import("../packages/engine/test/fixture-files.ts");
const { describeProject } = await import("../packages/engine/test/linking-helpers.ts");
const { analyze, fixtureFiles } = await import("../packages/engine/test/analyze-helpers.ts");
const { describeFacts } = await import("../packages/engine/test/facts-helpers.ts");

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

function write(project, expected, count) {
  writeFileSync(new URL(`projects/${project}/expected.json`, FIXTURES), `${format(expected)}\n`);
  console.log(`${project}: ${count} archivos`);
}

for (const project of EXTRACTED) {
  const expected = {};
  const sources = readFolder(`projects/${project}`);
  // Python mira a los vecinos para saber de qué paquete es un archivo.
  const has = (other) => other in sources;
  for (const [path, source] of Object.entries(sources)) {
    expected[path] = await extract(source, path, { aborted: false }, has);
  }
  write(project, expected, Object.keys(expected).length);
}
for (const project of LINKED) {
  const expected = await describeProject(readFolder(`projects/${project}`));
  write(project, expected, Object.keys(expected.files).length);
}
for (const project of FACTS) {
  const files = fixtureFiles(project);
  const { model } = await analyze(files);
  const expected = { facts: describeFacts(model.facts), diagnostics: model.diagnostics };
  write(project, expected, Object.keys(files).length);
}
