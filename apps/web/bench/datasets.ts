/** Copias temporales, solo con los archivos de código que Git tiene registrados. */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|cs)$/i;
const SYNTHETIC_FILES = 1000;
const SYNTHETIC_BYTES = 8_000_000;

export interface Dataset {
  name: string;
  folder: string;
  files: number;
  bytes: number;
  /** Cuántos archivos hay de cada extensión. */
  extensions: Record<string, number>;
}

function describeDataset(name: string, folder: string, files: string[]): Dataset {
  const extensions: Record<string, number> = {};
  let bytes = 0;
  for (const file of files) {
    const extension = path.extname(file).slice(1).toLowerCase();
    extensions[extension] = (extensions[extension] ?? 0) + 1;
    bytes += lstatSync(path.join(folder, file)).size;
  }
  return { name, folder, files: files.length, bytes, extensions };
}

function copyProject(source: string, folder: string): string[] {
  const listed = execFileSync("git", ["-C", source, "ls-files", "-z"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const files = listed.split("\0").filter((file) => {
    if (!CODE.test(file) || path.basename(file).startsWith(".env")) return false;
    // Ni enlaces ni archivos borrados.
    return lstatSync(path.join(source, file), { throwIfNoEntry: false })?.isFile() === true;
  });
  for (const file of files) {
    const target = path.join(folder, file);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(source, file), target);
  }
  return files;
}

/** 1.000 archivos `.ts` y `.tsx` juntando los reales, en orden, hasta unos 8 MB. */
function synthesize(projects: Dataset[], folder: string, lists: string[][]): string[] {
  const pools = { ts: [] as string[], tsx: [] as string[] };
  projects.forEach((project, index) => {
    for (const file of lists[index] ?? []) {
      const extension = path.extname(file).slice(1).toLowerCase();
      if (extension !== "ts" && extension !== "tsx") continue;
      const text = readFileSync(path.join(project.folder, file), "utf8");
      if (text.length > 0 && text.length < 200_000) pools[extension].push(text);
    }
  });
  const total = pools.ts.length + pools.tsx.length;
  if (total === 0) return [];

  const tsx = Math.round((SYNTHETIC_FILES * pools.tsx.length) / total);
  const cursor = { ts: 0, tsx: 0 };
  const next = (extension: "ts" | "tsx") => {
    const pool = pools[extension];
    const text = pool[cursor[extension] % pool.length] ?? "";
    cursor[extension] += 1;
    return text;
  };
  const files: string[] = [];
  let bytes = 0;
  mkdirSync(folder, { recursive: true });
  for (let i = 0; i < SYNTHETIC_FILES; i += 1) {
    const extension = i < tsx ? "tsx" : "ts";
    const wanted = (SYNTHETIC_BYTES - bytes) / (SYNTHETIC_FILES - i);
    let text = next(extension);
    while (text.length < wanted) {
      const pool = pools[extension];
      const following = pool[cursor[extension] % pool.length] ?? "";
      // Se añade solo si así se queda más cerca del tamaño buscado.
      if (text.length + following.length / 2 > wanted) break;
      text += `\n${next(extension)}`;
    }
    const file = `file-${i}.${extension}`;
    writeFileSync(path.join(folder, file), text);
    bytes += Buffer.byteLength(text);
    files.push(file);
  }
  return files;
}

export function createDatasets(sources: string[]): { datasets: Dataset[]; remove: () => void } {
  const root = mkdtempSync(path.join(tmpdir(), "glosa-bench-"));
  const remove = () => rmSync(root, { recursive: true, force: true });
  try {
    const lists: string[][] = [];
    const datasets = sources.map((source, index) => {
      const folder = path.join(root, `project-${index + 1}`);
      mkdirSync(folder);
      const files = copyProject(source, folder);
      lists.push(files);
      return describeDataset(path.basename(source), folder, files);
    });
    const folder = path.join(root, "synthetic");
    const files = synthesize(datasets, folder, lists);
    if (files.length > 0) datasets.push(describeDataset("1000-ts", folder, files));
    return { datasets, remove };
  } catch (error) {
    remove();
    throw error;
  }
}
