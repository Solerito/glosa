// Convenciones de los proyectos que usan a la vez el análisis y los generadores.

const TEST_DATA_FOLDERS = new Set(["fixtures", "__fixtures__", "testdata"]);
const SHOWCASE_FOLDERS = new Set([
  ...["example", "examples", "sample", "samples", "template", "templates"],
]);

const foldersIn = (path: string): string[] => path.toLowerCase().split("/").slice(0, -1);
const isHidden = (folder: string) => folder.startsWith(".");

/** En una carpeta de ejemplo, de datos de prueba u oculta: no cuenta para los hechos (R5 de la 2.1). */
export const isInExampleFolder = (path: string): boolean =>
  foldersIn(path).some(
    (name) => isHidden(name) || TEST_DATA_FOLDERS.has(name) || SHOWCASE_FOLDERS.has(name),
  );

/**
 * Un endpoint que no es del proyecto (R10 de la 2.2). Más estrecho que lo de los hechos: dentro del
 * código, `app/api/templates` es una ruta de verdad, así que las carpetas de ejemplos y las ocultas
 * solo cuentan en la raíz.
 */
export function isExampleEndpoint(path: string): boolean {
  const folders = foldersIn(path);
  const [top = ""] = folders;
  return (
    isHidden(top) ||
    SHOWCASE_FOLDERS.has(top) ||
    folders.some((name) => TEST_DATA_FOLDERS.has(name))
  );
}

/** Los archivos que enseñan qué variables hacen falta, sin sus valores de verdad. */
export const ENV_EXAMPLE_FILES: readonly string[] = [
  ".env.example",
  ".env.sample",
  ".env.template",
];

export const NODE_MANAGERS: readonly string[] = ["npm", "pnpm", "yarn", "bun"];

/** El nombre de un lenguaje por el identificador de su adaptador. */
export const LANGUAGE_NAMES: ReadonlyMap<string, string> = new Map([
  ["typescript", "TypeScript"],
  ["javascript", "JavaScript"],
  ["python", "Python"],
  ["csharp", "C#"],
]);
