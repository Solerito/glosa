// Bloquea Edit y Write fuera de las rutas permitidas del subagente.
// Patrones: "carpeta/" (prefijo), "*.sufijo" (final del nombre) o ruta exacta. Falla cerrado.
import { readFileSync } from "node:fs";
import path from "node:path";

function deny(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

try {
  const allowed = process.argv.slice(2);
  const root = process.env.CLAUDE_PROJECT_DIR;
  const target = JSON.parse(readFileSync(0, "utf8")).tool_input?.file_path;
  if (!root || !target || allowed.length === 0) deny("No se puede comprobar la ruta: edición bloqueada.");

  const relative = path.relative(root, path.resolve(root, target)).replaceAll("\\", "/");
  if (relative === "" || relative.startsWith("../") || path.isAbsolute(relative)) {
    deny(`Fuera del proyecto: ${target}`);
  }
  const matches = allowed.some((pattern) => {
    if (pattern.startsWith("*")) return relative.endsWith(pattern.slice(1));
    if (pattern.endsWith("/")) return relative.startsWith(pattern);
    return relative === pattern;
  });
  if (!matches) deny(`Este subagente no puede editar ${relative}. Permitido: ${allowed.join(", ")}`);
} catch (error) {
  deny(`Error al comprobar la ruta: ${error.message}`);
}
