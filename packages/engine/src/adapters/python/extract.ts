// De un árbol a lo que declara el archivo.
import { createSymbolIds, moduleId } from "../../model/ids";
import type { Diagnostic, FilePath, SymbolId } from "../../model/project";
import { fillSymbols, limitWarning, lineCount } from "../shared/result";
import { lineStartsOf, namedChildren, spanOf } from "../shared/source";
import type { ExtractedSymbol, ExtractInput, FileExtraction, ProjectFiles } from "../types";
import { Context, type Draft } from "./context";
import { declare, isDunder } from "./declarations";
import { parsePlain } from "./doc-format";
import { docstringOf } from "./docstring";
import { resolveExports } from "./exports";
import { hashTexts } from "./hash-text";
import { type Scan, scanTree } from "./scan";

/** Más hondo no se mira: cada nivel cuesta una ruta, y una así no es un paquete de verdad. */
const MAX_PACKAGE_DEPTH = 100;

function parts(path: FilePath): { folders: string[]; stem: string } {
  const folders = path.split("/");
  const file = folders.pop() as string;
  const dot = file.lastIndexOf(".");
  return { folders, stem: dot > 0 ? file.slice(0, dot) : file };
}

/** Las carpetas seguidas hacia arriba que tienen `__init__.py` (R2). */
function namespaceOf(folders: readonly string[], has: ProjectFiles["has"]): string | null {
  if (!has) return null;
  let first = folders.length;
  let folder = folders.join("/");
  while (first > 0 && has(`${folder}/__init__.py`)) {
    first -= 1;
    if (folders.length - first > MAX_PACKAGE_DEPTH) return null;
    folder = folder.slice(0, Math.max(folder.length - (folders[first] as string).length - 1, 0));
  }
  return first === folders.length ? null : folders.slice(first).join(".");
}

function syntaxWarnings(path: FilePath, input: ExtractInput, { errors }: Scan): Diagnostic[] {
  const root = input.tree.rootNode;
  if (errors.count === 0 && !root.hasError) return [];
  return [
    {
      severity: "warning",
      code: "syntax-error",
      params: { count: Math.max(errors.count, 1) },
      at: { path, span: spanOf(errors.first ?? root) },
    },
  ];
}

function toSymbols(
  context: Context,
  path: FilePath,
  ids: ReadonlyMap<Draft, SymbolId>,
  exportedNames: ReadonlySet<string>,
): ExtractedSymbol[] {
  const hashText = hashTexts(context.source, context.scan.hashCuts, context.drafts);
  const exported = new Map<Draft, boolean>();
  // Los padres van antes que sus hijos.
  return context.drafts.map((draft) => {
    const { parent } = draft;
    const isExported = parent
      ? (exported.get(parent) ?? false) && draft.visibility === "public"
      : exportedNames.has(draft.name);
    exported.set(draft, isExported);
    return {
      id: ids.get(draft) as SymbolId,
      moduleId: moduleId(path),
      parentId: parent ? (ids.get(parent) ?? null) : null,
      kind: draft.kind,
      name: draft.name,
      qualifiedName: draft.qualifiedName,
      language: "python",
      visibility: draft.visibility,
      exported: isExported,
      modifiers: draft.modifiers,
      decorators: draft.decorators,
      signature: draft.signature,
      typeParameters: draft.typeParameters,
      callable: draft.callable,
      valueType: draft.valueType,
      doc: draft.doc,
      span: draft.span,
      nameSpan: draft.nameSpan,
      hashText: hashText(draft),
    };
  });
}

export function extractFile(input: ExtractInput & ProjectFiles): FileExtraction {
  const { path, source, tree, signal } = input;
  const root = tree.rootNode;
  const { folders, stem } = parts(path);
  const isPrivateModule = [...folders, stem].some(
    (name) => name.startsWith("_") && !isDunder(name),
  );
  const isPackage = stem === "__init__";

  const lineStarts = lineStartsOf(source);
  const scan = scanTree(source, lineStarts, tree, signal);
  const context = new Context(source, lineStarts, scan, isPrivateModule);
  const declarations = declare(context, root, signal);
  const first = namedChildren(root)[0];
  const moduleDoc = docstringOf(source, first);

  // En orden de aparición, que es el que numera las sobrecargas.
  context.drafts.sort(
    (a, b) =>
      a.span.startOffset - b.span.startOffset || a.nameSpan.startOffset - b.nameSpan.startOffset,
  );
  const nextId = createSymbolIds(path);
  const ids = new Map(context.drafts.map((draft) => [draft, nextId(draft.qualifiedName)]));
  const exports = resolveExports(context.drafts, declarations, isPackage, isPrivateModule);
  const exportedNames = new Set(exports.flatMap(({ name, draft }) => (draft ? [name] : [])));

  const syntax = syntaxWarnings(path, input, scan);
  const warnings = () => [
    ...syntax,
    ...[...context.limits].map((limit) => limitWarning(path, limit)),
  ];
  const result: FileExtraction = {
    module: {
      id: moduleId(path),
      path,
      language: "python",
      name: isPackage ? (folders.at(-1) ?? stem) : stem,
      namespace: namespaceOf(folders, input.has),
      // Del módulo solo se enseñan el resumen y la descripción: sus secciones se quedan ahí.
      doc: moduleDoc ? context.comment(moduleDoc, parsePlain).doc : null,
      symbolIds: [],
      exports: [],
      lineCount: lineCount(source),
    },
    symbols: [],
    // Los imports, las llamadas y las rutas son de la 3.2.
    imports: [],
    references: [],
    endpoints: [],
    mounts: [],
    routers: [],
    constants: [],
    diagnostics: warnings(),
  };
  const entries = exports.map(({ name, draft, from }) => ({
    name,
    symbolId: (draft && ids.get(draft)) ?? null,
    from,
  }));
  const symbols = toSymbols(context, path, ids, exportedNames);
  if (!fillSymbols(result, symbols, entries).complete) context.limits.add("symbols");
  result.diagnostics = warnings();
  return result;
}
