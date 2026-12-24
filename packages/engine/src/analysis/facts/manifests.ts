// Qué archivos cuentan, quién lee cada uno y con qué topes (R5, R7 y R22 de la 2.1).
import type { Diagnostic, FilePath, FileRecord } from "../../model/project";
import { compose } from "./compose";
import { csproj } from "./csproj";
import { envExample } from "./env-example";
import { licenseFile } from "./license";
import { packageJson } from "./package-json";
import { dockerfile, lockFile, readme } from "./presence";
import { pyproject } from "./pyproject";
import type { Claim, Claims, ManifestReader } from "./reader";
import { requirements } from "./requirements";

/** El orden solo se ve en los nombres de `lookedIn`. */
export const READERS: readonly ManifestReader[] = [
  packageJson,
  pyproject,
  requirements,
  csproj,
  compose,
  dockerfile,
  envExample,
  lockFile,
  licenseFile,
  readme,
];

/** R22. */
const MAX_FILES = 200;
const MAX_BYTES = 256 * 1024;
/**
 * De cada dato, entre todos los archivos. Sin él, 200 manifiestos dentro de los topes dan millones
 * de elementos y agotan la memoria. Un proyecto de verdad queda muy por debajo.
 */
const MAX_CLAIMS = 10_000;
/**
 * Lo que ocupa un valor, escrito como JSON. Más largo no es un dato de verdad, y como clave de un
 * `Map` V8 no lo resume: chocarían todos los de la misma longitud.
 */
const MAX_VALUE_CHARS = 8_000;

/** En estas, un archivo de bloqueo es de lo construido, no del proyecto. */
const OUTPUT_FOLDERS = new Set(["dist", "coverage", "obj"]);

/** Lo que hay dentro no cuenta: son ejemplos y datos de prueba. */
const EXAMPLE_FOLDERS = new Set([
  ...["fixtures", "__fixtures__", "testdata", "example", "examples", "sample", "samples"],
  ...["template", "templates"],
]);
/** Saltado por esto, un archivo no cuenta. Uno demasiado grande sí existe. */
const LEFT_OUT = new Set(["gitignore", "user-excluded", "unsafe-path", "dependency"]);
export interface Entry {
  file: FileRecord;
  reader: ManifestReader;
}

export interface Looked {
  path: FilePath;
  reader: ManifestReader;
  claims: Claims;
  /** De un manifiesto de prueba solo quedan sus `tests`. */
  isTest: boolean;
}

const depth = (path: string) => path.split("/").length;
export const byDepth = (a: FileRecord, b: FileRecord) =>
  depth(a.path) - depth(b.path) || (a.path < b.path ? -1 : 1);

const isSkipped = ({ status }: FileRecord, reason: string) =>
  status.kind === "skipped" && status.reason === reason;
export const isGenerated = (file: FileRecord) => isSkipped(file, "generated");
export const isSecret = (file: FileRecord) => isSkipped(file, "secret-file");

const foldersOf = (path: string) => path.toLowerCase().split("/").slice(0, -1);

/** R5. Los de prueba pasan: de ellos se encarga `manifestEntries`. */
export function counts({ path, status }: FileRecord): boolean {
  if (status.kind === "skipped" && LEFT_OUT.has(status.reason)) return false;
  return !foldersOf(path).some((name) => name.startsWith(".") || EXAMPLE_FOLDERS.has(name));
}

/** Los archivos que cuentan y tienen lector, de menos a más hondos. */
export function manifestEntries(files: readonly FileRecord[]): Entry[] {
  return files.flatMap((file) => {
    const name = file.path.slice(file.path.lastIndexOf("/") + 1).toLowerCase();
    // Un archivo de código no es un manifiesto ni una licencia.
    const reader = file.role === "source" ? undefined : READERS.find((r) => r.matches(name));
    if (!reader) return [];
    if (reader.rootOnly && file.path.includes("/")) return [];
    if (isGenerated(file) && !reader.countsGenerated) return [];
    if (reader.countsGenerated && foldersOf(file.path).some((f) => OUTPUT_FOLDERS.has(f)))
      return [];
    // Uno de prueba solo interesa si puede declarar con qué se prueba.
    if (file.isTest && !(reader.read && reader.gives.includes("tests"))) return [];
    return [{ file, reader }];
  });
}

const invalid = (path: FilePath): Diagnostic => ({
  severity: "warning",
  code: "manifest-invalid",
  params: { path },
  at: { path, span: null },
});

/** `null` si está roto. */
function claimsOf({ file, reader }: Entry, text: string): Claims | null {
  if (!reader.read) return reader.exists(file.path);
  try {
    return reader.read({ path: file.path, text });
  } catch {
    // Un manifiesto hostil puede desbordar una biblioteca. Su mensaje cita el archivo: no sale.
    return null;
  }
}

/**
 * Lo de un archivo sin repetidos, que pueden ser miles, sin lo desmesurado y hasta donde quede de
 * cada dato. Se recorta aquí para no guardar lo que sobra.
 */
function trimmed(claims: Claims, used: Map<string, number>) {
  let isCut = false;
  const kept = Object.entries(claims).map(([key, list]) => {
    const distinct = new Map<string, Claim<unknown>>();
    for (const claim of list as Claim<unknown>[]) {
      const id = JSON.stringify(claim.value);
      if (id.length > MAX_VALUE_CHARS) isCut = true;
      else if (!distinct.has(id)) distinct.set(id, claim);
    }
    const before = used.get(key) ?? 0;
    const fitting = [...distinct.values()].slice(0, MAX_CLAIMS - before);
    used.set(key, before + fitting.length);
    isCut ||= fitting.length < distinct.size;
    return [key, fitting];
  });
  return { claims: Object.fromEntries(kept) as Claims, isCut };
}

/** Lee lo que entra en los topes y apunta lo que está roto o se queda fuera. */
export function readAll(entries: Entry[], sources: ReadonlyMap<FilePath, string>) {
  const looked: Looked[] = [];
  const diagnostics: Diagnostic[] = [];
  const used = new Map<string, number>();
  let count = 0;
  let isLeftOut = false;
  for (const entry of entries) {
    const { file, reader } = entry;
    const { path, size, status, isTest } = file;
    let text = "";
    if (reader.read) {
      if (size > MAX_BYTES || count >= MAX_FILES) {
        isLeftOut = true;
        continue;
      }
      count += 1;
      const source = sources.get(path);
      if (source === undefined) {
        // Con bytes nulos no es un texto; los demás motivos ya tienen su aviso.
        if (status.kind === "skipped" && status.reason === "binary") {
          diagnostics.push(invalid(path));
          looked.push({ path, reader, claims: {}, isTest });
        }
        continue;
      }
      text = source;
    }
    const found = claimsOf(entry, text);
    if (!found) diagnostics.push(invalid(path));
    const wanted = isTest ? { tests: found?.tests ?? [] } : (found ?? {});
    const { claims, isCut } = trimmed(wanted, used);
    isLeftOut ||= isCut;
    looked.push({ path, reader, claims, isTest });
  }
  if (isLeftOut) {
    diagnostics.push({
      severity: "warning",
      code: "limit-reached",
      params: { limit: "manifests" },
      at: null,
    });
  }
  return { looked, diagnostics };
}
