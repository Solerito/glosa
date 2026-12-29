// Convenciones de los proyectos que usan a la vez el análisis y los generadores.

const TEST_DATA_FOLDERS = new Set(["fixtures", "__fixtures__", "testdata"]);
const SHOWCASE_FOLDERS = new Set([
  ...["example", "examples", "sample", "samples", "template", "templates"],
]);

/** `node:fs` es el módulo `fs`: el prefijo solo dice quién lo pone. */
export const withoutNodePrefix = (name: string): string => name.replace(/^node:/, "");

/** El espacio de nombres de la plataforma de un lenguaje: no es de ningún paquete. */
const PLATFORM_NAMESPACES: ReadonlyMap<string, string> = new Map([["csharp", "System"]]);

/** `System.Linq`, desde C#, es `System`; `null` si no es de la plataforma de ese lenguaje. */
export function platformNamespace(name: string, language: string): string | null {
  const root = PLATFORM_NAMESPACES.get(language);
  return root !== undefined && name.startsWith(`${root}.`) ? root : null;
}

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

/** Sin opciones, `docker compose up` lee el primero de estos que haya (R9 de la 2.2)… */
const COMPOSE_FILES = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];
/** …y, con él, el primero de sus ajustes. */
const COMPOSE_OVERRIDE_FILES = [
  "compose.override.yaml",
  "compose.override.yml",
  "docker-compose.override.yaml",
  "docker-compose.override.yml",
];

/** De una carpeta, lo que lee `docker compose up`: el principal y su ajuste, en ese orden. */
export function composeRead(has: (name: string) => boolean): string[] {
  const main = COMPOSE_FILES.find(has);
  if (main === undefined) return [];
  const override = COMPOSE_OVERRIDE_FILES.find(has);
  return override === undefined ? [main] : [main, override];
}

export const NODE_MANAGERS: readonly string[] = ["npm", "pnpm", "yarn", "bun"];

/** El nombre de un lenguaje por el identificador de su adaptador. */
export const LANGUAGE_NAMES: ReadonlyMap<string, string> = new Map([
  ["typescript", "TypeScript"],
  ["javascript", "JavaScript"],
  ["python", "Python"],
  ["csharp", "C#"],
]);

const MIGRATION_FOLDERS = new Set(["migrations", "migration", "migrate"]);

/**
 * La carpeta que forma el esquema de un archivo de base de datos (R4 y R7 de la 2.6): la suya y, con
 * SQL, la de migraciones de la que cuelga, si cuelga de alguna. `""` es la raíz.
 */
export function schemaFolder(path: string, source: "prisma" | "sql"): string {
  const folders = path.split("/").slice(0, -1);
  if (source === "sql") {
    const at = folders.findLastIndex((name) => MIGRATION_FOLDERS.has(name.toLowerCase()));
    if (at >= 0) return folders.slice(0, at + 1).join("/");
  }
  return folders.join("/");
}

/** Si el SQL de esa carpeta de esquema son migraciones. */
export const isMigrationsFolder = (folder: string): boolean =>
  MIGRATION_FOLDERS.has(folder.slice(folder.lastIndexOf("/") + 1).toLowerCase());
