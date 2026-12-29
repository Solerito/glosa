// De un árbol a lo que declara el archivo.
import { createSymbolIds, moduleId } from "../../model/ids";
import type { Diagnostic, FilePath, SymbolId } from "../../model/project";
import { fillSymbols, limitWarning, lineCount, syntaxWarning } from "../shared/result";
import { whatFits } from "../shared/size";
import { lineStartsOf, namedChildren, spanOf } from "../shared/source";
import type {
  ExtractedSymbol,
  ExtractInput,
  FileExtraction,
  LinkHints,
  ProjectFiles,
} from "../types";
import { Context, type Draft } from "./context";
import { declare, isDunder } from "./declarations";
import { parsePlain } from "./doc-format";
import { docstringOf } from "./docstring";
import { type Routes, readRoutes } from "./endpoints";
import { resolveExports } from "./exports";
import { hashTexts } from "./hash-text";
import { hideClashes, type Kept, rawImports, rawReferences } from "./references";
import { type Scan, scanTree } from "./scan";
import { readUsage, type Usage } from "./usage";

/** Imports y referencias de un archivo, entre todos (R28 de la 1.4). */
const MAX_REFERENCES = 10_000;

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
  return [syntaxWarning(path, Math.max(errors.count, 1), spanOf(errors.first ?? root))];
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

/**
 * Mete en `result`, que ya tiene sus símbolos, los imports y las referencias que caben. Los imports
 * van antes: sin ellos no se enlaza lo demás.
 */
function fillReferences(
  result: FileExtraction,
  context: Context,
  usage: Usage,
  ids: ReadonlyMap<Draft, SymbolId>,
  free: number,
): boolean {
  const ownIds = new Set(result.symbols.map((symbol) => symbol.id));
  const kept: Kept = {
    moduleId: result.module.id,
    idOf: (draft) => {
      const id = ids.get(draft);
      return id !== undefined && ownIds.has(id) ? id : null;
    },
  };
  const { references, complete } = rawReferences(context, usage, kept, MAX_REFERENCES);
  const imports = rawImports(context, usage);
  const fitted = whatFits(imports.slice(0, MAX_REFERENCES), free);
  result.imports = fitted.kept;
  const room = Math.max(MAX_REFERENCES - fitted.kept.length, 0);
  result.references = whatFits(references.slice(0, room), free - fitted.bytes).kept;
  return (
    complete &&
    usage.complete &&
    result.imports.length === imports.length &&
    result.references.length === references.length
  );
}

/** Quien atiende un endpoint o dice sus verbos, si es del archivo y ha salido. */
function withSymbols(
  result: FileExtraction,
  { endpoints, verbs }: Routes,
  ids: ReadonlyMap<Draft, SymbolId>,
): void {
  const kept = new Set<SymbolId>(result.symbols.map(({ id }) => id));
  const idOf = (draft: Draft | null) => {
    const id = draft && ids.get(draft);
    return id && kept.has(id) ? id : null;
  };
  result.endpoints = endpoints.map(({ endpoint, draft }) => {
    const handlerId = idOf(draft);
    return handlerId ? { ...endpoint, handlerId } : endpoint;
  });
  const found = verbs.flatMap(({ draft, ...written }) => {
    const symbol = idOf(draft);
    return symbol ? [{ symbol, ...written }] : [];
  });
  if (found.length > 0) result.verbs = found;
  else delete result.verbs;
}

export function extractFile(input: ExtractInput & ProjectFiles): FileExtraction & LinkHints {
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
  const usage = readUsage(context, root, signal);
  const nextId = createSymbolIds(path);
  const ids = new Map(context.drafts.map((draft) => [draft, nextId(draft.qualifiedName)]));
  const exports = resolveExports(context.drafts, declarations, isPackage, isPrivateModule);
  const exportedNames = new Set(exports.flatMap(({ name, draft }) => (draft ? [name] : [])));

  // Antes de mirar las rutas y de copiar los imports: deja marcados los nombres que se confunden.
  hideClashes(usage);
  const routes = readRoutes(context, usage, path, root);
  if (!routes.complete) context.limits.add("endpoints");

  const syntax = syntaxWarnings(path, input, scan);
  const warnings = () => [
    ...syntax,
    ...[...context.limits].map((limit) => limitWarning(path, limit)),
  ];
  const result: FileExtraction & LinkHints = {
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
    imports: [],
    references: [],
    // Van ya puestos: cuentan para el tamaño antes que los símbolos.
    endpoints: routes.endpoints.map(({ endpoint }) => endpoint),
    mounts: routes.mounts,
    routers: routes.routers,
    constants: routes.constants,
    ...(routes.made.length > 0 && { made: routes.made }),
    ...(routes.returned.length > 0 && { returned: routes.returned }),
    ...(routes.unsure.length > 0 && { unsure: routes.unsure }),
    ...(routes.sole.length > 0 && { sole: routes.sole }),
    ...(routes.forwards.length > 0 && { forwards: routes.forwards }),
    ...(routes.aliases.length > 0 && { aliases: routes.aliases }),
    // Los identificadores aún no se sabe si saldrán: aquí solo ocupan su sitio.
    ...(routes.verbs.length > 0 && {
      verbs: routes.verbs.map(({ draft, ...written }) => ({
        symbol: ids.get(draft) as SymbolId,
        ...written,
      })),
    }),
    diagnostics: warnings(),
    // Sin un `__all__` que se entienda, `import *` se lleva también lo que él se ha llevado.
    open: {
      passesStars: declarations.all === null,
      seesStatic: true,
      mayConstruct: true,
      bindsSubmodules: true,
    },
  };
  const entries = exports.map(({ name, draft, from }) => ({
    name,
    symbolId: (draft && ids.get(draft)) ?? null,
    from,
  }));
  const symbols = toSymbols(context, path, ids, exportedNames);
  const { complete, free } = fillSymbols(result, symbols, entries);
  if (!complete) context.limits.add("symbols");
  const isWhole = fillReferences(result, context, usage, ids, free);
  if (!isWhole) context.limits.add("references");
  result.diagnostics = warnings();
  withSymbols(result, routes, ids);
  return result;
}
