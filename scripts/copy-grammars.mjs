// Copia el runtime, las gramáticas y sus consultas de resaltado a la carpeta pública de la web.
// Uso: node scripts/copy-grammars.mjs [carpeta de destino]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Las rutas de resaltado son las del `tree-sitter.json` de cada paquete, y el orden también salvo en
// `tsx`: a igual rango gana el patrón posterior, así que JSX va detrás de los nombres genéricos.
const JS_QUERIES = "node_modules/tree-sitter-javascript/queries";
const GRAMMARS = [
  // [id, paquete, wasm, consultas de resaltado]
  [
    "typescript",
    "tree-sitter-typescript",
    "tree-sitter-typescript.wasm",
    ["queries/highlights.scm", `${JS_QUERIES}/highlights.scm`],
  ],
  [
    "tsx",
    "tree-sitter-typescript",
    "tree-sitter-tsx.wasm",
    ["queries/highlights.scm", `${JS_QUERIES}/highlights.scm`, `${JS_QUERIES}/highlights-jsx.scm`],
  ],
  [
    "javascript",
    "tree-sitter-javascript",
    "tree-sitter-javascript.wasm",
    ["queries/highlights.scm", "queries/highlights-jsx.scm", "queries/highlights-params.scm"],
  ],
  ["python", "tree-sitter-python", "tree-sitter-python.wasm", ["queries/highlights.scm"]],
  ["csharp", "tree-sitter-c-sharp", "tree-sitter-c_sharp.wasm", ["queries/highlights.scm"]],
];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fromEngine = createRequire(path.join(root, "packages/engine/package.json"));
const defaultTarget = path.join(root, "apps/web/public/grammars");

function packageDir(require, name) {
  return path.dirname(require.resolve(`${name}/package.json`));
}

/** `node_modules/x/...` es una dependencia del propio paquete de la gramática. */
function queryPath(grammarDir, file) {
  const [first, dependency, ...rest] = file.split("/");
  if (first !== "node_modules") return path.join(grammarDir, file);
  const require = createRequire(path.join(grammarDir, "package.json"));
  return path.join(packageDir(require, dependency), ...rest);
}

// Los `.wasm` y las consultas se sirven a terceros: sus licencias van con ellos.
function licenses() {
  const runtimeDir = path.dirname(fromEngine.resolve("web-tree-sitter/web-tree-sitter.wasm"));
  const dirs = [runtimeDir, ...new Set(GRAMMARS.map(([, name]) => packageDir(fromEngine, name)))];
  // Las consultas de TypeScript salen de su propia copia de `tree-sitter-javascript`.
  const nested = createRequire(
    path.join(packageDir(fromEngine, "tree-sitter-typescript"), "package.json"),
  );
  dirs.push(packageDir(nested, "tree-sitter-javascript"));

  const texts = new Map();
  for (const dir of dirs) {
    const { name, version } = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    const text = readFileSync(path.join(dir, "LICENSE"), "utf8").trim();
    // Dos versiones del mismo paquete con el mismo texto van una sola vez.
    const key = `${name}\n${text}`;
    if (!texts.has(key)) texts.set(key, `== ${name} ${version}\n\n${text}\n`);
  }
  return [...texts.values()].join("\n");
}

// Se lee todo antes de escribir: si falta algo, no queda una copia a medias.
function readFiles() {
  const files = [
    ["runtime.wasm", readFileSync(fromEngine.resolve("web-tree-sitter/web-tree-sitter.wasm"))],
  ];
  for (const [id, name, wasm, highlights] of GRAMMARS) {
    const dir = packageDir(fromEngine, name);
    files.push([`${id}.wasm`, readFileSync(path.join(dir, wasm))]);
    const queries = highlights.map((file) => readFileSync(queryPath(dir, file), "utf8"));
    files.push([`${id}.scm`, queries.join("\n")]);
  }
  files.push(["LICENSES.txt", licenses()]);
  return files;
}

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function copyGrammars(destination) {
  // `path.resolve("")` es la carpeta actual.
  if (destination === "") return fail("La carpeta de destino está vacía.");
  const target = path.resolve(destination);

  let files;
  try {
    files = readFiles();
  } catch (error) {
    return fail(
      `No se han podido copiar las gramáticas. ¿Falta \`pnpm install\`?\n${error.message}`,
    );
  }

  try {
    mkdirSync(target, { recursive: true });
    for (const [file, content] of files) writeFileSync(path.join(target, file), content);
  } catch (error) {
    return fail(`No se han podido escribir las gramáticas en ${target}.\n${error.message}`);
  }
  console.log(`${files.length} archivos copiados en ${target}`);
}

copyGrammars(process.argv[2] ?? defaultTarget);
