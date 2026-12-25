// Qué archivos forman un esquema, en qué orden se aplican y qué migraciones sobran (R7, R10 y R11
// de la 2.6). Recibe los textos ya leídos: no lee el disco ni ejecuta nada.
import { isMigrationsFolder, schemaFolder } from "../../model/conventions";
import type { DataEntity, Diagnostic, FilePath } from "../../model/project";
import { folderOf } from "../facts/merge";
import { readPrisma } from "./prisma";
import { MAX_ENTITIES } from "./report";
import { readSql } from "./sql";

export interface SchemaResult {
  entities: DataEntity[];
  diagnostics: Diagnostic[];
  /** Los archivos con algo sin leer. */
  partial: Set<FilePath>;
  /** Los de un esquema cuyo lector ha fallado. */
  failed: Set<FilePath>;
  /** Los que no ha dado tiempo a leer, o quedaban al cancelar. */
  unread: Set<FilePath>;
}

type SchemaFile = readonly [FilePath, string];

interface Group {
  folder: string;
  source: "prisma" | "sql";
  files: SchemaFile[];
}

const isDigit = (code: number): boolean => code >= 48 && code <= 57;

/** Dónde acaban las cifras que empiezan en `at`, y dónde los ceros de delante. */
function digits(text: string, at: number): { from: number; end: number } {
  let end = at;
  while (isDigit(text.charCodeAt(end))) end += 1;
  let from = at;
  while (from < end - 1 && text[from] === "0") from += 1;
  return { from, end };
}

/** Por texto, con los números comparados como números: `2_` va antes que `10_`. */
function byPath(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const left = a.charCodeAt(i);
    const right = b.charCodeAt(j);
    if (isDigit(left) && isDigit(right)) {
      const one = digits(a, i);
      const two = digits(b, j);
      const first = a.slice(one.from, one.end);
      const second = b.slice(two.from, two.end);
      if (first !== second) {
        return first.length - second.length || (first < second ? -1 : 1);
      }
      i = one.end;
      j = two.end;
    } else {
      if (left !== right) return left - right;
      i += 1;
      j += 1;
    }
  }
  // Iguales salvo los ceros de delante: que el orden no dependa de cómo lleguen.
  return a.length - i - (b.length - j) || (a < b ? -1 : a > b ? 1 : 0);
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** `V1_1__x.sql` de Flyway, y `U1_1__x.sql`, que lo deshace. */
const FLYWAY = /^([VU])(\d+(?:[._]\d+)*)__/;

/** Las que deshacen lo de otra. */
const isUndo = (path: string): boolean => {
  const name = nameOf(path);
  const lower = name.toLowerCase();
  return lower === "down.sql" || lower.endsWith(".down.sql") || FLYWAY.exec(name)?.[1] === "U";
};

/** Con Flyway manda la versión, y las `R__`, que se repiten, van al final. */
function flyway(path: string): { turn: number; key: string } {
  const name = nameOf(path);
  if (name.startsWith("R__")) return { turn: 2, key: name };
  const version = FLYWAY.exec(name)?.[2];
  if (version === undefined) return { turn: 0, key: "" };
  return { turn: 1, key: version.replaceAll("_", ".") };
}

function inOrder(a: string, b: string): number {
  const one = flyway(a);
  const two = flyway(b);
  return one.turn - two.turn || byPath(one.key, two.key) || byPath(a, b);
}

/** `folder` y todas las que la contienen; `""` es la raíz. */
function isInside(folder: string, roots: ReadonlySet<string>): boolean {
  if (roots.has("")) return true;
  for (let at = folder.length; at > 0; at = folder.lastIndexOf("/", at - 1)) {
    if (roots.has(folder.slice(0, at))) return true;
  }
  return false;
}

/** Las carpetas de migraciones de Prisma: las que llevan dentro su `migration_lock.toml`. */
const lockedFolders = (paths: readonly FilePath[]): Set<string> =>
  new Set(
    paths
      .filter((path) => path.slice(path.lastIndexOf("/") + 1) === "migration_lock.toml")
      .map(folderOf),
  );

function groupsOf(files: readonly SchemaFile[], paths: readonly FilePath[]): Group[] {
  const groups = new Map<string, Group>();
  const add = (source: Group["source"], file: SchemaFile) => {
    const folder = schemaFolder(file[0], source);
    const key = `${source}\n${folder}`;
    const group = groups.get(key);
    if (group) group.files.push(file);
    else groups.set(key, { folder, source, files: [file] });
  };
  const withPrisma = new Set<string>();
  /** Las que contienen la carpeta de un `.prisma`: ahí al lado están sus migraciones. */
  const beside = new Set<string>();
  const locked = lockedFolders(paths);
  for (const file of files) {
    if (!file[0].toLowerCase().endsWith(".prisma")) continue;
    const folder = schemaFolder(file[0], "prisma");
    withPrisma.add(folder);
    if (folder !== "") beside.add(folderOf(folder));
    add("prisma", file);
  }
  for (const file of files) {
    const [path] = file;
    if (!path.toLowerCase().endsWith(".sql") || isUndo(path)) continue;
    const folder = schemaFolder(path, "sql");
    // Las migraciones de un `.prisma` son las suyas: saldrían las tablas dos veces.
    const isBeside = locked.has(folder) && beside.has(folderOf(folder));
    if (isMigrationsFolder(folder) && (isBeside || isInside(folder, withPrisma))) continue;
    add("sql", file);
  }
  const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...groups.values()].sort((a, b) => text(a.folder, b.folder) || text(a.source, b.source));
}

/** Los archivos mientras quede tiempo; los demás se apuntan. */
function* inTime(
  files: readonly SchemaFile[],
  isLate: () => boolean,
  unread: Set<FilePath>,
): Generator<SchemaFile> {
  for (const file of files) {
    if (isLate()) unread.add(file[0]);
    else yield file;
  }
}

/**
 * `paths`: todos los archivos del proyecto, también los que no se leen. `isLate` se mira antes de
 * cada archivo: se ha acabado el tiempo o se ha cancelado.
 */
export function readSchemas(
  files: readonly SchemaFile[],
  paths: readonly FilePath[] = [],
  isLate: () => boolean = () => false,
): SchemaResult {
  const entities: DataEntity[] = [];
  const diagnostics: Diagnostic[] = [];
  const failed = new Set<FilePath>();
  const unread = new Set<FilePath>();
  for (const { source, files: own } of groupsOf(files, paths)) {
    own.sort(([a], [b]) => inOrder(a, b));
    const read = source === "prisma" ? readPrisma : readSql;
    let found: DataEntity[];
    try {
      found = read(inTime(own, isLate, unread), MAX_ENTITIES - entities.length, diagnostics);
    } catch {
      // Sin el mensaje: podría llevar un trozo del esquema. Los demás esquemas se leen.
      for (const [path] of own) failed.add(path);
      continue;
    }
    // Uno a uno: con `push(...)` miles de tablas no caben en la pila.
    for (const entity of found) entities.push(entity);
  }
  const partial = new Set(diagnostics.flatMap(({ at }) => (at ? [at.path] : [])));
  return { entities, diagnostics, partial, failed, unread };
}
