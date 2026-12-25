// Empaqueta el proyecto de ejemplo, el que la web ofrece en la portada. Siempre los mismos bytes:
// fecha fija, orden fijo y los archivos tal como están guardados (`fixtures/** -text`).
// Uso: node scripts/pack-sample.mjs [carpeta de destino]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fromEngine = createRequire(path.join(root, "packages/engine/package.json"));
const source = path.join(root, "fixtures/projects/sample");
const defaultTarget = path.join(root, "apps/web/public/sample");

/** La carpeta que envuelve todo: de ella sale el nombre del proyecto. */
const NAME = "taller";
/** Con hora local, que es como la lee el zip: así no cambia con la zona horaria. */
const DATE = new Date(2026, 0, 1, 12, 0, 0);
/** Lo que deja quien prueba el ejemplo en su equipo, y que no se publica. */
const LOCAL_FOLDERS = new Set(["node_modules", "__pycache__", ".venv", "bin", "obj"]);
const isLocal = (name) =>
  LOCAL_FOLDERS.has(name) || (name.startsWith(".env") && name !== ".env.example");

/** Las rutas de los archivos, con `/`. */
function list(folder, prefix = "") {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (isLocal(entry.name)) return [];
    const relative = `${prefix}${entry.name}`;
    return entry.isDirectory() ? list(path.join(folder, entry.name), `${relative}/`) : [relative];
  });
}

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function packSample(destination) {
  // `path.resolve("")` es la carpeta actual.
  if (destination === "") return fail("La carpeta de destino está vacía.");
  const target = path.join(path.resolve(destination), `${NAME}.zip`);

  try {
    const { zipSync } = fromEngine("fflate");
    // El orden por defecto es por unidades de código: no depende del equipo.
    const files = Object.fromEntries(
      list(source)
        .sort()
        .map((file) => [`${NAME}/${file}`, readFileSync(path.join(source, file))]),
    );
    const zip = zipSync(files, { mtime: DATE, level: 9 });
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, zip);
    console.log(`${Object.keys(files).length} archivos en ${target} (${zip.length} bytes)`);
  } catch (error) {
    fail(`No se ha podido empaquetar el ejemplo. ¿Falta \`pnpm install\`?\n${error.message}`);
  }
}

packSample(process.argv[2] ?? defaultTarget);
