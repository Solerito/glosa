// Qué se puede decir de los archivos en los que se ha buscado un dato que falta (R5): cuáles se han
// mirado, cuáles no se han leído y, si no hay ninguno, que no están.
import { isInExampleFolder } from "../../model/conventions";
import type { FileRecord, ProjectModel, SkipReason } from "../../model/project";
import { codes, lookedIn, type Part } from "./draft";
import { README_TEXTS as TEXTS } from "./texts";

/** Queda fuera del proyecto: para lo que se cuenta, no está. */
const LEFT_OUT: ReadonlySet<SkipReason> = new Set([
  "gitignore",
  "user-excluded",
  "unsafe-path",
  "dependency",
]);
/** Está, pero no se ha leído. Uno demasiado grande sí cuenta como mirado (R11 de la 3.5). */
const UNREAD: ReadonlySet<SkipReason> = new Set(["binary", "limit"]);

const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** `LICENSE*`, `*.csproj` o `requirements*.txt`, en minúsculas como los reconocen los lectores. */
function fits(base: string, pattern: string): boolean {
  const [name, wanted] = [base.toLowerCase(), pattern.toLowerCase()];
  const star = wanted.indexOf("*");
  if (star < 0) return name === wanted;
  return (
    name.length >= wanted.length - 1 &&
    name.startsWith(wanted.slice(0, star)) &&
    name.endsWith(wanted.slice(star + 1))
  );
}

/** A qué nombres buscados responde un archivo: por su ruta o, salvo en ejemplos y pruebas, por él. */
function matcher(
  files: readonly FileRecord[],
  wanted: readonly string[],
): (file: FileRecord) => string[] {
  const exact = new Set(wanted);
  // La ruta de un archivo es ella misma aunque lleve `*`: como patrón, con miles sería cuadrático.
  const paths = new Set(files.map(({ path }) => path));
  const names = new Set<string>();
  const patterns: string[] = [];
  for (const one of wanted) {
    const name = baseOf(one);
    if (name.includes("*") && !paths.has(one)) patterns.push(name);
    else names.add(name);
  }
  return ({ path, isTest }) => {
    const base = baseOf(path);
    const found = exact.has(path) ? [path] : [];
    if (isTest || isInExampleFolder(path)) return found;
    if (names.has(base)) found.push(base);
    found.push(...patterns.filter((pattern) => fits(base, pattern)));
    return found;
  };
}

/** « Se ha mirado en …», sin nombrar lo que no se ha leído ni lo que no está. */
export function searched({ files }: ProjectModel, wanted: readonly string[]): Part[] {
  if (wanted.length === 0) return lookedIn(wanted);
  const matches = matcher(files, wanted);
  const read = new Set<string>();
  const unread: string[] = [];
  for (const file of files) {
    const { status } = file;
    if (status.kind === "skipped" && LEFT_OUT.has(status.reason)) continue;
    const found = matches(file);
    if (found.length === 0) continue;
    const isUnread =
      status.kind === "failed" || (status.kind === "skipped" && UNREAD.has(status.reason));
    if (isUnread) unread.push(file.path);
    else for (const name of found) read.add(name);
  }
  const looked = [...new Set(wanted)].filter((name) => read.has(name));
  const parts: Part[] = looked.length > 0 ? lookedIn(looked) : [];
  if (unread.length > 0) parts.push(` ${TEXTS.notRead} `, ...codes(unread), ".");
  if (parts.length > 0) return parts;
  const names = [...new Set(wanted)];
  const before = names.length === 1 ? TEXTS.notThere : TEXTS.noneThere;
  return [` ${before} `, ...codes(names), "."];
}

/** Si alguno de esos está en el proyecto, se haya podido leer o no. */
export function isThere({ files }: ProjectModel, wanted: readonly string[]): boolean {
  const matches = matcher(files, wanted);
  return files.some(
    (file) =>
      !(file.status.kind === "skipped" && LEFT_OUT.has(file.status.reason)) &&
      matches(file).length > 0,
  );
}
