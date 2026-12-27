// Las rutas de Next, por el sitio del archivo y lo que exporta (R5 de la 1.5).
import type { Endpoint, FilePath } from "../../../model/project";
import type { Draft } from "../context";
import type { Resolved } from "../exports";
import { nameSpanOf, type SyntaxNode } from "../source";
import { MAX_PATH, pathOf } from "./paths";

const METHODS: ReadonlySet<string> = new Set([
  "GET",
  "HEAD",
  "OPTIONS",
  "POST",
  "PUT",
  "DELETE",
  "PATCH",
]);
const EXTENSION = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
/** Lo que no da un valor. */
const TYPES: ReadonlySet<string> = new Set(["interface", "type-alias", "namespace"]);

interface Folder {
  kind: "app" | "pages";
  path: string;
  rawPath: string;
}

/** Dentro de estas, lo que se llame `app` o `pages` es el nombre de un paquete. */
const PACKAGES: ReadonlySet<string> = new Set(["apps", "packages"]);

/** La primera carpeta `app` o `pages`, con preferencia por la de dentro de `src`. */
function rootOf(folders: readonly string[], name: string): number {
  const inSrc = folders.findIndex((folder, at) => folder === name && folders[at - 1] === "src");
  if (inSrc >= 0) return inSrc;
  return folders.findIndex((folder, at) => folder === name && !PACKAGES.has(folders[at - 1] ?? ""));
}

function segment(folder: string): string {
  if (!folder.startsWith("[")) return folder;
  if (folder.startsWith("[...") || folder.startsWith("[[...")) {
    return `:${folder.replace(/[[\].]/g, "")}*`;
  }
  return folder.endsWith("]") ? `:${folder.slice(1, -1)}` : folder;
}

const isHidden = (folder: string) =>
  folder.startsWith("@") || (folder.startsWith("(") && folder.endsWith(")"));

function folderOf(written: readonly string[], kind: Folder["kind"]): Folder | null {
  if (written.some((folder) => folder.startsWith("_"))) return null;
  const rawPath = `/${written.join("/")}`.slice(0, MAX_PATH);
  // En `app`, `%5F` es como se escribe una carpeta que empieza por `_` y sí es una ruta (R5).
  const shown =
    kind === "app"
      ? written.filter((folder) => !isHidden(folder)).map((f) => f.replace(/^%5f/i, "_"))
      : written;
  const text = `/${shown.map(segment).join("/")}`.slice(0, MAX_PATH);
  return { kind, path: pathOf([{ text, fixed: true }]).path, rawPath };
}

/** `null` si el archivo no es de una ruta. */
export function nextFolder(path: FilePath): Folder | null {
  const folders = path.split("/");
  const file = folders.pop() ?? "";
  if (!EXTENSION.test(file) || file.endsWith(".d.ts")) return null;
  const name = file.replace(EXTENSION, "");
  const app = name === "route" ? rootOf(folders, "app") : -1;
  if (app >= 0) return folderOf(folders.slice(app + 1), "app");
  const pages = rootOf(folders, "pages");
  if (pages < 0) return null;
  const inside = [...folders.slice(pages + 1), name];
  if (inside[0] !== "api") return null;
  const found = folderOf(inside, "pages");
  // `index` es la carpeta misma.
  if (found && name === "index") found.path = found.path.slice(0, -"/index".length);
  return found;
}

/** El nombre exportado, donde está escrito. */
function exportedNode(node: SyntaxNode): SyntaxNode {
  if (node.type === "export_statement") return node.childForFieldName("value") ?? node;
  return (
    node.childForFieldName("alias") ??
    node.childForFieldName("name") ??
    node.childForFieldName("property") ??
    node
  );
}

export interface Found {
  endpoint: Endpoint & {
    router: null;
    handler: { name: string; receiver: { kind: "export" } } | null;
  };
  draft: Draft | null;
}

export function nextEndpoints(path: FilePath, exported: readonly Resolved[]): Found[] {
  const folder = nextFolder(path);
  if (!folder) return [];
  const wanted = (name: string) => (folder.kind === "app" ? METHODS.has(name) : name === "default");
  return exported.flatMap(({ name, draft, from, node, typeOnly }): Found[] => {
    if (!wanted(name) || typeOnly || (draft && TYPES.has(draft.kind))) return [];
    const statement = node.type === "export_statement" && !node.childForFieldName("value");
    const span = statement && draft ? draft.nameSpan : nameSpanOf(exportedNode(node));
    const endpoint: Found["endpoint"] = {
      method: folder.kind === "app" ? (name as Endpoint["method"]) : "ANY",
      path: folder.path,
      rawPath: folder.rawPath,
      framework: "next",
      handlerId: null,
      confidence: "exact",
      at: { path, span },
      router: null,
      // Lo que viene de otro archivo lo busca el enlazador.
      handler: !draft && from !== null ? { name, receiver: { kind: "export" } } : null,
    };
    return [{ endpoint, draft }];
  });
}
