/** Qué gramática lee cada extensión y qué carpetas no se miran. */
export type GrammarName = "typescript" | "tsx" | "javascript" | "python" | "csharp";

const GRAMMARS: Record<string, GrammarName> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  cs: "csharp",
};

export function grammarFor(path: string): GrammarName | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot < 0) return undefined;
  const extension = name.slice(dot + 1).toLowerCase();
  // `Object.hasOwn`: una extensión como `constructor` no puede salir del prototipo.
  return Object.hasOwn(GRAMMARS, extension) ? GRAMMARS[extension] : undefined;
}

const IGNORED_FOLDERS = new Set([
  ".git",
  ".hg",
  ".svn",
  ".next",
  ".turbo",
  ".vercel",
  ".venv",
  ".vs",
  "__pycache__",
  "bin",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "obj",
  "out",
  "venv",
]);

export interface InputFile {
  path: string;
  size: number;
  file: Blob;
}

export interface Selection {
  files: InputFile[];
  /** Archivos dentro de carpetas que no se miran. */
  ignored: number;
}

/**
 * Con `webkitdirectory` la primera parte de la ruta es la carpeta elegida: no se ignora aunque se
 * llame `build`.
 */
export function selectFiles(files: Iterable<File>): Selection {
  const selection: Selection = { files: [], ignored: 0 };
  for (const file of files) {
    const relative = file.webkitRelativePath;
    const path = relative || file.name;
    const folders = path.split("/").slice(relative ? 1 : 0, -1);
    if (folders.some((folder) => IGNORED_FOLDERS.has(folder))) selection.ignored += 1;
    else selection.files.push({ path, size: file.size, file });
  }
  return selection;
}
