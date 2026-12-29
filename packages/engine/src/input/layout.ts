// De las entradas en bruto a las rutas del proyecto: comprueba cada una, quita la carpeta raíz de
// un zip, aparta las carpetas que no se recorren y resuelve las repetidas.
import type { OmittedFolder } from "../model/input";
import { isSafePath } from "../model/paths";
import type { Diagnostic, SkipReason } from "../model/project";
import type { SourceEntry } from "./entries";
import { MAX_PATH_LENGTH, MAX_REPORTED_PATH } from "./limits";
import { omittedFolderReason } from "./rules";

export interface Layout {
  /** Por ruta. `Map`: un archivo puede llamarse `__proto__`. */
  files: Map<string, SourceEntry>;
  omittedFolders: OmittedFolder[];
  diagnostics: Diagnostic[];
  /** La carpeta que se ha quitado de las rutas. */
  root: string | null;
}

export function layOut(
  entries: SourceEntry[],
  declared: OmittedFolder[],
  stripRoot: boolean,
): Layout {
  const diagnostics: Diagnostic[] = [];
  const omitted = new Map<string, SkipReason>();
  const files = new Map<string, SourceEntry>();
  const repeated = new Map<string, number>();

  const reject = (raw: string) => {
    diagnostics.push({
      severity: "warning",
      code: "unsafe-path",
      params: { path: clip(raw) },
      at: null,
    });
  };
  /** La ruta sin `./`, o `null` si no es segura. */
  const clean = (raw: string, path: string): string | null => {
    const relative = path.startsWith("./") ? path.slice(2) : path;
    if (isSafePath(relative)) return relative;
    reject(raw);
    return null;
  };

  const safe = entries.flatMap((entry) => {
    if (entry.isOverlong) {
      reject(entry.raw);
      return [];
    }
    const path = clean(entry.raw, entry.path);
    return path === null ? [] : [{ entry, path }];
  });
  const root = stripRoot ? commonRoot(safe) : null;

  for (const { entry, path: full } of safe) {
    if (root !== null && full === root) continue;
    const path = root !== null && full.startsWith(`${root}/`) ? full.slice(root.length + 1) : full;
    // Sin la raíz la ruta es otra: `proj/C:/a.ts` queda en `C:/a.ts`.
    if (!isSafePath(path) || path.length > MAX_PATH_LENGTH) {
      reject(entry.raw);
      continue;
    }
    const names = path.split("/");
    const folders = entry.isFolder ? names.length : names.length - 1;
    const at = names.findIndex((name, i) => i < folders && omittedFolderReason(name) !== null);
    if (at >= 0) {
      const reason = omittedFolderReason(names[at] ?? "") as SkipReason;
      omitted.set(names.slice(0, at + 1).join("/"), reason);
    } else if (!entry.isFolder) {
      if (files.has(path)) repeated.set(path, (repeated.get(path) ?? 1) + 1);
      files.set(path, entry);
    }
  }

  for (const folder of declared) {
    const path = clean(folder.path, folder.path);
    if (path === null) continue;
    if (path.length > MAX_PATH_LENGTH) reject(folder.path);
    else omitted.set(path, folder.reason);
  }
  // Como al descomprimir, vale la última.
  for (const [path, copies] of repeated) {
    diagnostics.push({
      severity: "warning",
      code: "read-error",
      // Con `copies` no es un archivo sin leer: se lee la última.
      params: { path, copies },
      at: { path, span: null },
    });
  }

  const omittedFolders = [...omitted]
    .map(([path, reason]) => ({ path, reason }))
    .sort((a, b) => compare(a.path, b.path));
  return { files, omittedFolders, diagnostics, root };
}

/** La única carpeta de la que cuelga todo, sin contar lo que añade macOS. */
function commonRoot(safe: { entry: SourceEntry; path: string }[]): string | null {
  const counted = safe.filter(({ path }) => path !== "__MACOSX" && !path.startsWith("__MACOSX/"));
  const root = counted[0]?.path.split("/")[0];
  // Quitar `node_modules` o `.git` haría pasar su contenido por código del proyecto.
  if (root === undefined || omittedFolderReason(root) !== null) return null;
  const prefix = `${root}/`;
  const allInside = counted.every(
    ({ entry, path }) => path.startsWith(prefix) || (entry.isFolder && path === root),
  );
  return allInside ? root : null;
}

function clip(path: string): string {
  if (path.length <= MAX_REPORTED_PATH) return path;
  const cut = path.slice(0, MAX_REPORTED_PATH);
  // Sin partir un carácter de dos unidades.
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/** Por unidades de código: no depende del idioma del equipo. */
export function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
