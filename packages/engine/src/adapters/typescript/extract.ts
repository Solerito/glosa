// De un árbol a lo que declara el archivo. Las sentencias se miran en orden, desde una pila.
import { createSymbolIds, moduleId } from "../../model/ids";
import type { Diagnostic, DocComment, ExportEntry, FilePath, SymbolId } from "../../model/project";
import type { ExtractedSymbol, ExtractInput, FileExtraction } from "../types";
import { type Comment, collectComments } from "./comments";
import { Context, type Draft, type Item, type LanguageRules, lineStartsOf } from "./context";
import { declare, isClass, isFunction, queue, type Statement } from "./declarations";
import { type Routes, readRoutes } from "./endpoints/build";
import { headerBroken, lostExports, syntaxErrors } from "./errors";
import { commonJs, exportStatement, recordImport, resolveExports } from "./exports";
import { hashTexts } from "./hash-text";
import { type Kept, rawImports, rawReferences } from "./references";
import { jsonBytes, whatFits } from "./size";
import { namedChildren, type SyntaxNode, spanOf, unwrap } from "./source";
import { readUsage, type Usage } from "./usage";

const DECLARATIONS = new Set([
  "function_declaration",
  "generator_function_declaration",
  "function_signature",
  "class_declaration",
  "abstract_class_declaration",
  "interface_declaration",
  "enum_declaration",
  "type_alias_declaration",
  "lexical_declaration",
  "variable_declaration",
  "internal_module",
  "module",
  "ambient_declaration",
]);
/** Como sentencia solo aparecen así en código roto: en el bueno son declaraciones. */
const STRAY = new Set(["function_expression", "generator_function", "class"]);

const plain = (outer: SyntaxNode, item: Item): Statement => ({
  outer,
  parent: item.parent,
  broken: item.broken,
  exportKeyword: false,
  anonymous: null,
  decorators: [],
});

/** `namespace`, CommonJS y las funciones sin cerrar llegan envueltos en una expresión. */
function expression(context: Context, item: Item): void {
  const { node, parent } = item;
  const [inner] = namedChildren(node);
  if (!inner) return;
  if (inner.type === "internal_module") declare(context, inner, plain(node, item));
  else if (inner.type === "assignment_expression") {
    if (context.rules.commonjs && !parent) commonJs(context, item, inner);
  } else if (node.hasError && STRAY.has(inner.type) && inner.childForFieldName("name")) {
    const broken = item.broken || headerBroken(node, inner);
    declare(context, inner, { ...plain(node, item), broken });
  }
}

function statement(context: Context, item: Item): void {
  const { node, parent, hidden } = item;
  const { type } = node;
  if (!hidden) {
    if (type === "export_statement") exportStatement(context, item);
    else if (type === "import_statement") {
      if (!parent) recordImport(context, node);
    } else if (type === "expression_statement") expression(context, item);
    else if (DECLARATIONS.has(type)) declare(context, node, plain(node, item));
  }

  // Lo que no se ha entendido puede llevar `export` enteros dentro.
  if (node.hasError) {
    for (const lost of lostExports(context.source, node, context.namespaceBodies)) {
      context.pending.push(lost);
    }
  }
}

const isDirective = (node: SyntaxNode) =>
  node.type === "expression_statement" && node.firstNamedChild?.type === "string";

const isPreamble = (node: SyntaxNode) =>
  node.type === "hash_bang_line" || node.type === "import_statement" || isDirective(node);

/** ¿Declara algo, o está tan roto que podría? Aunque luego no salga, lo de delante es suyo. */
function mayDeclare(node: SyntaxNode): boolean {
  if (node.isError || node.hasError || DECLARATIONS.has(node.type)) return true;
  if (node.type === "export_statement") {
    if (node.childForFieldName("declaration")) return true;
    const value = node.childForFieldName("value");
    return value !== null && (isFunction(unwrap(value)) || isClass(unwrap(value)));
  }
  if (node.type !== "expression_statement") return false;
  const inner = node.firstNamedChild;
  if (inner?.type === "internal_module") return true;
  const right = inner?.childForFieldName("right");
  return right ? isFunction(unwrap(right)) || isClass(unwrap(right)) : false;
}

/**
 * ¿Puede ser del módulo un comentario sin etiqueta? Antes de él solo puede haber comentarios,
 * imports y directivas, y no puede ser el de la declaración que le sigue (R18).
 */
function standsAlone(context: Context, root: SyntaxNode, comment: Comment): boolean {
  // Con un cursor: se para pronto, sin listar los hijos de la raíz.
  const cursor = root.walk();
  try {
    if (!cursor.gotoFirstChild()) return true;
    do {
      const node = cursor.currentNode;
      if (node.type === "comment") continue;
      if (node.startIndex < comment.end) {
        if (!isPreamble(node)) return false;
        continue;
      }
      if (isPreamble(node) || !(root.type === "ERROR" || mayDeclare(node))) return true;
      // Con otro `/** */` en medio, el de la declaración es ese.
      return context.comments.some(
        (other) => other.doc && other.start >= comment.end && other.start < node.startIndex,
      );
    } while (cursor.gotoNextSibling());
    return true;
  } finally {
    cursor.delete();
  }
}

/**
 * El primer `/** *\/` del archivo. Con `@file` y compañía es del módulo esté donde esté; sin ellas,
 * solo si ningún símbolo es su dueño (R18).
 */
function moduleComment(context: Context, root: SyntaxNode): () => DocComment | null {
  const none = () => null;
  const comment = context.comments.find((candidate) => candidate.doc);
  if (!comment || !context.belongs(comment, null)) return none;
  const parsed = context.read(comment);
  if (parsed.isModule) {
    context.claim(comment);
    return () => parsed.doc;
  }
  if (!standsAlone(context, root, comment)) return none;
  return () => (context.isClaimed(comment) ? null : parsed.doc);
}

function moduleName(path: FilePath): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

function lineCount(source: string): number {
  const bom = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (source.length === bom) return 0;
  return lineStartsOf(source).length - (source.endsWith("\n") ? 1 : 0);
}

/**
 * Lo más que puede medir el resultado, en bytes UTF-8 de su JSON. Los topes de símbolos y de niveles
 * no bastan: miles de símbolos con firmas largas, o de `export` de un mismo texto, pasan de 50 MB.
 */
const MAX_RESULT_BYTES = 50 * 1024 * 1024;

/** Imports y referencias de un archivo, entre todos (R28 de la 1.4). */
const MAX_REFERENCES = 10_000;

/** Lo que se exporta y lo público de cada uno. Los padres van antes que sus hijos. */
function toSymbols(
  context: Context,
  path: FilePath,
  ids: ReadonlyMap<Draft, SymbolId>,
): ExtractedSymbol[] {
  const hashText = hashTexts(context.source, context.comments, context.drafts);
  const exported = new Map<Draft, boolean>();
  return context.drafts.map((draft) => {
    const { parent, member } = draft;
    const implicit = parent ? context.open.has(parent) : draft.exportedByName;
    const written = draft.exportKeyword || implicit;
    const visibility = member ?? (written ? "public" : "internal");
    const inExported = parent ? (exported.get(parent) ?? false) : true;
    const isExported = inExported && (member ? member === "public" : written);
    exported.set(draft, isExported);
    return {
      id: ids.get(draft) as SymbolId,
      moduleId: moduleId(path),
      parentId: parent ? (ids.get(parent) ?? null) : null,
      kind: draft.kind,
      name: draft.name,
      qualifiedName: draft.qualifiedName,
      language: context.rules.id,
      visibility,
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

function syntaxWarnings(path: FilePath, root: SyntaxNode): Diagnostic[] {
  if (!root.hasError) return [];
  const { count, first } = syntaxErrors(root);
  return [
    {
      severity: "warning",
      code: "syntax-error",
      params: { count },
      at: { path, span: spanOf(first) },
    },
  ];
}

const limitWarning = (path: FilePath, limit: string): Diagnostic => ({
  severity: "warning",
  code: "limit-reached",
  params: { limit },
  at: { path, span: null },
});

/**
 * Mete en `result`, que llega sin símbolos ni exportaciones, los que caben. Las exportaciones tienen
 * reservada hasta la mitad del sitio: unos símbolos enormes no las dejan fuera. Devuelve lo que
 * queda libre.
 */
function fillSymbols(
  result: FileExtraction,
  symbols: ExtractedSymbol[],
  resolved: readonly ExportEntry[],
): { complete: boolean; free: number } {
  const { path } = result.module;
  const warnings = ["symbols", "references"].map((limit) => limitWarning(path, limit));
  const room = MAX_RESULT_BYTES - jsonBytes(result) - jsonBytes(warnings);
  const reserved = whatFits(resolved, Math.floor(room / 2)).bytes;
  // Los de primer nivel salen además en `module.symbolIds`.
  const fitted = whatFits(symbols, room - reserved, ({ id, parentId }) =>
    parentId === null ? jsonBytes(id) + 1 : 0,
  );
  const kept = new Set<SymbolId>(fitted.kept.map((symbol) => symbol.id));
  const entries = resolved.map((entry) =>
    entry.symbolId && !kept.has(entry.symbolId) ? { ...entry, symbolId: null } : entry,
  );
  result.symbols = fitted.kept;
  result.module.symbolIds = fitted.kept
    .filter((symbol) => symbol.parentId === null)
    .map((symbol) => symbol.id);
  const exported = whatFits(entries, room - fitted.bytes);
  result.module.exports = exported.kept;
  return {
    complete: fitted.kept.length === symbols.length && exported.kept.length === entries.length,
    free: room - fitted.bytes - exported.bytes,
  };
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
  const imports = rawImports(context, usage);
  const fitted = whatFits(imports.slice(0, MAX_REFERENCES), free);
  result.imports = fitted.kept;
  const room = MAX_REFERENCES - fitted.kept.length;
  const { references, complete } = rawReferences(context, usage, kept, room);
  result.references = whatFits(references, free - fitted.bytes).kept;
  return (
    complete &&
    result.imports.length === imports.length &&
    result.references.length === references.length
  );
}

/** Quien atiende un endpoint y es del archivo, si ha salido. */
function withHandlers(
  { symbols }: FileExtraction,
  { endpoints }: Routes,
  ids: ReadonlyMap<Draft, SymbolId>,
): FileExtraction["endpoints"] {
  const kept = new Set<SymbolId>(symbols.map(({ id }) => id));
  return endpoints.map(({ endpoint, draft }) => {
    const id = draft && ids.get(draft);
    return id && kept.has(id) ? { ...endpoint, handlerId: id } : endpoint;
  });
}

export function extractFile(input: ExtractInput, rules: LanguageRules): FileExtraction {
  const { path, source, tree, signal } = input;
  const root = tree.rootNode;
  const context = new Context(source, collectComments(source, tree), rules);
  const moduleDoc = moduleComment(context, root);

  const stack: Item[] = [];
  const takePending = () => {
    for (let at = context.pending.length - 1; at >= 0; at -= 1) {
      stack.push(context.pending[at] as Item);
    }
    context.pending.length = 0;
  };
  queue(context, root, null);
  takePending();
  for (let item = stack.pop(); item && !signal.aborted; item = stack.pop()) {
    statement(context, item);
    takePending();
  }

  // En orden de aparición, que es el que numera las sobrecargas.
  context.drafts.sort(
    (a, b) =>
      a.span.startOffset - b.span.startOffset || a.nameSpan.startOffset - b.nameSpan.startOffset,
  );
  // Antes de pasar los borradores a símbolos: aquí se les suma la complejidad y lo que lanzan.
  const usage = readUsage(context, tree, signal);
  const nextId = createSymbolIds(path);
  const ids = new Map(context.drafts.map((draft) => [draft, nextId(draft.qualifiedName)]));
  const exported = resolveExports(context);
  const entries: ExportEntry[] = exported.map(({ name, draft, from }) => ({
    name,
    symbolId: (draft && ids.get(draft)) ?? null,
    from,
  }));
  const routes = readRoutes(context, usage.routes, usage.scopes, exported, path);
  if (!routes.complete) context.limits.add("endpoints");
  const syntax = syntaxWarnings(path, root);
  const warnings = () => [
    ...syntax,
    ...[...context.limits].map((limit) => limitWarning(path, limit)),
  ];

  const result: FileExtraction = {
    module: {
      id: moduleId(path),
      path,
      language: rules.id,
      name: moduleName(path),
      namespace: null,
      doc: moduleDoc(),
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
    diagnostics: warnings(),
  };
  const { complete, free } = fillSymbols(result, toSymbols(context, path, ids), entries);
  if (!complete) context.limits.add("symbols");
  if (!fillReferences(result, context, usage, ids, free)) context.limits.add("references");
  result.diagnostics = warnings();
  result.endpoints = withHandlers(result, routes, ids);
  return result;
}
