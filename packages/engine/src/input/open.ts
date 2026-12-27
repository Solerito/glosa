// Abre un zip o una carpeta: el inventario, la decisión del usuario y la lectura bajo demanda.
// Nunca lanza por el contenido.
import type { Inventory, InventoryFile, ProjectInput } from "../model/input";
import type { Diagnostic, FilePath, ProjectOrigin } from "../model/project";
import { classifyFile, type SourceLanguage } from "./classify";
import { decodeText } from "./encoding";
import { folderEntries, type SourceEntry, zipEntries } from "./entries";
import { createIgnoreWalker, type IgnoreLoad } from "./gitignore";
import { compare, type Layout, layOut } from "./layout";
import {
  MAX_ENTRIES,
  MAX_FILE_BYTES,
  MAX_INCLUDED_FILES,
  MAX_TOTAL_BYTES,
  MAX_TOTAL_PACKED_BYTES,
  MAX_ZIP_BYTES,
} from "./limits";
import type { Extraction } from "./zip-content";
import { readZipDirectory } from "./zip-directory";

/** Los códigos de `EngineErrorCode` que puede dar la entrada. */
export type InputErrorCode =
  | "input-unreadable"
  | "input-too-large"
  | "too-many-entries"
  | "too-many-files"
  | "no-supported-files";

export type InputFailure = {
  ok: false;
  code: InputErrorCode;
  params: Record<string, string | number>;
};

export type ReadResult =
  | { kind: "text"; text: string; bytes: Uint8Array }
  | { kind: "skipped"; reason: "binary" | "too-large" }
  | { kind: "failed"; reason: "read-error" }
  /** Se ha pasado del total: no se lee nada más. */
  | { kind: "stopped"; code: "input-too-large" };

export interface OpenedInput {
  inventory: Inventory;
  /** Los cambios a mano, siempre sobre `inventory` y no sobre la selección anterior. */
  select(
    overrides: { path: FilePath; include: boolean }[],
  ): { ok: true; inventory: Inventory } | InputFailure;
  /**
   * Solo lo incluido en la última selección, y los `.json` que se quedan fuera solo por no ser de
   * ningún lenguaje: un `tsconfig` puede heredar de ellos.
   */
  read(path: FilePath): Promise<ReadResult>;
}

type OpenResult = { ok: true; project: OpenedInput } | InputFailure;

const isJson = (path: FilePath) => path.toLowerCase().endsWith(".json");

const failure = (code: InputErrorCode, params: InputFailure["params"] = {}): InputFailure => ({
  ok: false,
  code,
  params,
});

export async function openInput(
  input: ProjectInput,
  languages: readonly SourceLanguage[],
): Promise<OpenResult> {
  if (input.kind === "files") {
    if (input.files.length > MAX_ENTRIES) {
      return failure("too-many-entries", { limit: MAX_ENTRIES });
    }
    const layout = layOut(folderEntries(input.files), input.omittedFolders, false);
    return build(input.origin, layout, languages);
  }

  const tooLarge = () => failure("input-too-large", { limit: MAX_ZIP_BYTES });
  if (input.data.size > MAX_ZIP_BYTES) return tooLarge();
  let zip: Uint8Array;
  try {
    zip = new Uint8Array(await input.data.arrayBuffer());
  } catch {
    return failure("input-unreadable");
  }
  if (zip.length > MAX_ZIP_BYTES) return tooLarge();

  const directory = readZipDirectory(zip);
  if (!directory.ok) {
    return failure(
      directory.code,
      directory.code === "too-many-entries" ? { limit: MAX_ENTRIES } : {},
    );
  }
  const layout = layOut(zipEntries(zip, directory.entries), [], true);
  return build(input.origin, layout, languages);
}

async function build(
  origin: ProjectOrigin,
  layout: Layout,
  languages: readonly SourceLanguage[],
): Promise<OpenResult> {
  const load = countedLoader();
  const paths = [...layout.files.keys()].sort(compare);
  const diagnostics = [...layout.diagnostics];

  // En un repositorio de GitHub todo lo que viene está versionado, diga lo que diga una regla.
  const ignoreFiles = new Map<string, IgnoreLoad>();
  if (origin.kind !== "github") {
    for (const path of paths) {
      const entry = layout.files.get(path) as SourceEntry;
      if (entry.isSymlink || (path !== ".gitignore" && !path.endsWith("/.gitignore"))) continue;
      const folder = path.slice(0, -"/.gitignore".length);
      ignoreFiles.set(folder, () => loadIgnore(path, entry, load, diagnostics));
    }
  }
  const walker = ignoreFiles.size > 0 ? createIgnoreWalker(ignoreFiles) : null;
  const rootIgnore = layout.files.get(".gitignore");
  const rootHasIgnore = rootIgnore !== undefined && !rootIgnore.isSymlink;

  const files: InventoryFile[] = [];
  for (const path of paths) {
    const { size, isSymlink } = layout.files.get(path) as SourceEntry;
    const isIgnored = walker !== null && (await walker.isIgnored(path));
    files.push(classifyFile({ path, size, isSymlink, isIgnored, rootHasIgnore }, languages));
  }
  if (walker?.exhausted) {
    diagnostics.push({
      severity: "warning",
      code: "limit-reached",
      params: { limit: "gitignore" },
      at: null,
    });
  }
  // Los de rutas inseguras no tienen `at`: la ruta va en `params`.
  const pathOf = ({ at, params }: Diagnostic) => at?.path ?? String(params.path ?? "");
  diagnostics.sort((a, b) => compare(a.code, b.code) || compare(pathOf(a), pathOf(b)));

  const base: Inventory = {
    name: projectName(origin, layout.root),
    origin,
    files,
    omittedFolders: layout.omittedFolders,
    diagnostics,
  };
  return { ok: true, project: openedInput(base, layout.files, load) };
}

function openedInput(
  base: Inventory,
  entries: Map<string, SourceEntry>,
  load: Loader,
): OpenedInput {
  const included = (files: InventoryFile[]) =>
    files.filter((file) => file.decision.kind === "include");
  let selection = new Set(included(base.files).map((file) => file.path));

  return {
    inventory: snapshot(base, base.files),

    select(overrides) {
      const wanted = new Map(overrides.map(({ path, include }) => [path, include]));
      const files = base.files.map((file) => applyOverride(file, wanted.get(file.path)));
      const chosen = included(files);
      if (chosen.length > MAX_INCLUDED_FILES) {
        return failure("too-many-files", { limit: MAX_INCLUDED_FILES, count: chosen.length });
      }
      if (!chosen.some((file) => file.role === "source")) return failure("no-supported-files");
      const readable = files.filter(
        ({ path, decision }) =>
          decision.kind === "include" || (decision.reason === "unsupported" && isJson(path)),
      );
      selection = new Set(readable.map((file) => file.path));
      return { ok: true, inventory: snapshot(base, files) };
    },

    async read(path) {
      const entry = selection.has(path) ? entries.get(path) : undefined;
      if (!entry) return { kind: "failed", reason: "read-error" };
      const result = await load(path, entry);
      if (result.kind === "over-total") return { kind: "stopped", code: "input-too-large" };
      if (result.kind === "too-large") return { kind: "skipped", reason: "too-large" };
      if (result.kind === "failed") return { kind: "failed", reason: "read-error" };
      const text = decodeText(result.bytes);
      return text === null
        ? { kind: "skipped", reason: "binary" }
        : { kind: "text", text, bytes: result.bytes };
    },
  };
}

function applyOverride(file: InventoryFile, include: boolean | undefined): InventoryFile {
  const { decision } = file;
  if (include === undefined || (decision.kind === "skip" && decision.locked)) return file;
  if (include) return { ...file, decision: { kind: "include" } };
  return { ...file, decision: { kind: "skip", reason: "user-excluded", locked: false } };
}

/** Una copia: quien la reciba puede cambiarla sin tocar lo que se deja leer. */
function snapshot(base: Inventory, files: InventoryFile[]): Inventory {
  const diagnostics: Diagnostic[] = base.diagnostics.map((diagnostic) => ({
    ...diagnostic,
    params: { ...diagnostic.params },
    at: diagnostic.at && { ...diagnostic.at },
  }));
  const count = files.filter((file) => file.decision.kind === "include").length;
  if (count > MAX_INCLUDED_FILES) {
    diagnostics.push({
      severity: "warning",
      code: "limit-reached",
      params: { limit: "included-files", max: MAX_INCLUDED_FILES, count },
      at: null,
    });
  }
  return {
    name: base.name,
    origin: { ...base.origin },
    files: files.map((file) => ({ ...file, decision: { ...file.decision } })),
    omittedFolders: base.omittedFolders.map((folder) => ({ ...folder })),
    diagnostics,
  };
}

type Loader = (path: string, entry: SourceEntry) => Promise<Extraction>;

/**
 * Lee de una en una y lleva la cuenta de los dos totales. Cada ruta cuenta una vez, aunque se lea
 * varias o falle. En fila, cada tope se aplica antes de empezar y no se juntan en memoria varias
 * entradas a medio descomprimir.
 */
function countedLoader(): Loader {
  const produced = createCount(MAX_TOTAL_BYTES);
  const packed = createCount(MAX_TOTAL_PACKED_BYTES);
  let isOver = false;
  let queue: Promise<unknown> = Promise.resolve();

  const loadNext: Loader = async (path, entry) => {
    if (isOver) return { kind: "over-total", produced: 0, packed: 0 };
    const result = await entry.load(produced.remaining(path), packed.remaining(path));
    produced.add(path, result.produced);
    packed.add(path, result.packed);
    isOver = result.kind === "over-total" || produced.isOver() || packed.isOver();
    return isOver ? { ...result, kind: "over-total" } : result;
  };

  return (path, entry) => {
    const next = queue.then(() => loadNext(path, entry));
    // Una lectura que fallara no debe parar las siguientes.
    queue = next.catch(() => undefined);
    return next;
  };
}

function createCount(max: number) {
  const counted = new Map<string, number>();
  let total = 0;
  return {
    /** Lo que puede gastar esa ruta: lo que queda, más lo que ya contó. */
    remaining: (path: string) => max - total + (counted.get(path) ?? 0),
    add(path: string, amount: number) {
      const before = counted.get(path) ?? 0;
      if (amount <= before) return;
      total += amount - before;
      counted.set(path, amount);
    },
    isOver: () => total > max,
  };
}

async function loadIgnore(
  path: string,
  entry: SourceEntry,
  load: Loader,
  diagnostics: Diagnostic[],
): ReturnType<IgnoreLoad> {
  const report = (code: "file-too-large" | "read-error") => {
    diagnostics.push({ severity: "warning", code, params: { path }, at: { path, span: null } });
  };
  if (entry.size > MAX_FILE_BYTES) {
    report("file-too-large");
    return { bytes: null, cost: 0 };
  }
  const result = await load(path, entry);
  const cost = result.packed + result.produced;
  if (result.kind === "ok") return { bytes: result.bytes, cost };
  report(result.kind === "too-large" ? "file-too-large" : "read-error");
  return { bytes: null, cost };
}

function projectName(origin: ProjectOrigin, root: string | null): string {
  if (origin.kind === "github") return origin.repo;
  if (origin.kind === "folder") return origin.folderName;
  if (origin.kind === "zip") return origin.fileName.replace(/\.zip$/i, "");
  return root ?? "";
}
