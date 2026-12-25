// El papel, el lenguaje y la decisión de cada archivo, solo por su ruta y su tamaño.
import type { InventoryFile } from "../model/input";
import type { FileRole, LanguageId, SkipReason } from "../model/project";
import { MAX_FILE_BYTES } from "./limits";
import {
  AMBIGUOUS_OUTPUT_FOLDERS,
  BINARY_EXTENSIONS,
  ENV_EXAMPLES,
  GENERATED_NAMES,
  MANIFEST_NAMES,
  matchesName,
  OTHER_ROLES,
  OUTPUT_FOLDERS,
  SECRET_NAMES,
  TEST_FOLDER_SUFFIX,
  TEST_FOLDERS,
  TEST_NAMES,
} from "./rules";

/** Lo que un adaptador dice de su lenguaje: así `input/` no conoce ninguno. */
export interface SourceLanguage {
  id: LanguageId;
  /** En minúsculas y sin punto. */
  extensions: readonly string[];
}

export interface FileFacts {
  path: string;
  size: number;
  isSymlink: boolean;
  isIgnored: boolean;
  rootHasIgnore: boolean;
}

export function classifyFile(
  { path, size, isSymlink, isIgnored, rootHasIgnore }: FileFacts,
  languages: readonly SourceLanguage[],
): InventoryFile {
  const folders = path.split("/");
  const name = folders.pop() ?? "";
  const lower = name.toLowerCase();
  const matches = (patterns: string[]) => patterns.some((pattern) => matchesName(lower, pattern));

  const language =
    languages.find((l) => l.extensions.some((extension) => lower.endsWith(`.${extension}`)))?.id ??
    null;
  let role: FileRole = "other";
  if (matches(MANIFEST_NAMES)) role = "manifest";
  else if (language !== null) role = "source";
  else role = OTHER_ROLES.find(([, patterns]) => matches(patterns))?.[0] ?? "other";

  const isOutput = folders.some(
    (folder) =>
      OUTPUT_FOLDERS.has(folder) || (!rootHasIgnore && AMBIGUOUS_OUTPUT_FOLDERS.has(folder)),
  );
  // Sin punto no hay extensión: un archivo llamado `bin` no es un binario.
  const dot = lower.lastIndexOf(".");
  const isBinary = dot >= 0 && BINARY_EXTENSIONS.has(lower.slice(dot + 1));
  // En el orden en que se enseñan: `[motivo, si se cumple, si no se puede cambiar]`.
  const reasons: [SkipReason, boolean, boolean][] = [
    ["unsafe-path", isSymlink, true],
    ["secret-file", matches(SECRET_NAMES) && !ENV_EXAMPLES.includes(lower), true],
    ["gitignore", isIgnored, false],
    ["generated", isOutput || matches(GENERATED_NAMES), false],
    ["binary", isBinary, true],
    ["too-large", size > MAX_FILE_BYTES, true],
    ["unsupported", role === "other", true],
  ];
  const applying = reasons.filter(([, applies]) => applies);
  const first = applying[0]?.[0];

  return {
    path,
    size,
    role,
    language: role === "source" ? language : null,
    // Un esquema no es una prueba por cómo se llame: sus tablas son del proyecto (R14 de la 2.6).
    isTest:
      folders.some(
        (folder) => TEST_FOLDERS.has(folder.toLowerCase()) || TEST_FOLDER_SUFFIX.test(folder),
      ) ||
      (role !== "schema" && TEST_NAMES.some((pattern) => matchesName(name, pattern))),
    decision:
      first === undefined
        ? { kind: "include" }
        : { kind: "skip", reason: first, locked: applying.some(([, , locked]) => locked) },
  };
}
