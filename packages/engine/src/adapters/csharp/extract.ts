// De un árbol a lo que declara el archivo.
import { createSymbolIds, moduleId } from "../../model/ids";
import type {
  Diagnostic,
  ExportEntry,
  FilePath,
  SymbolId,
  SymbolKind,
  Visibility,
} from "../../model/project";
import { hashPieces } from "../shared/hash";
import { fillSymbols, limitWarning, lineCount, syntaxWarning } from "../shared/result";
import { whatFits } from "../shared/size";
import { lineStartsOf, type Range } from "../shared/source";
import { stripDocs } from "../shared/strip";
import type { ExtractedSymbol, ExtractInput, FileExtraction, LinkHints } from "../types";
import { Context, type Draft } from "./context";
import { declare, namespacesOf } from "./declarations";
import { directivesOf } from "./prepare";
import { type Scan, scanTree } from "./scan";
import { MAX_REFERENCES, readUsage, type Usage } from "./usage";

/** Los tipos públicos de primer nivel son lo que exporta un archivo (R11). */
const EXPORTED_KINDS: ReadonlySet<SymbolKind> = new Set([
  "class",
  "interface",
  "struct",
  "record",
  "enum",
  "delegate",
]);

function stemOf(path: FilePath): string {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const dot = file.lastIndexOf(".");
  return dot > 0 ? file.slice(0, dot) : file;
}

function syntaxWarnings(input: ExtractInput, context: Context): Diagnostic[] {
  const { errors } = context.scan;
  const root = input.tree.rootNode;
  if (errors.count === 0 && !root.hasError) return [];
  const first = errors.first ?? { start: root.startIndex, end: root.endIndex };
  return [syntaxWarning(input.path, Math.max(errors.count, 1), context.spanBetween(first))];
}

/** Sin los comentarios XML: ponerlos o cambiarlos no caduca nada (R16). */
function hashTexts(source: string, scan: Scan, drafts: readonly Draft[]) {
  const docs: Range[] = scan.trivia.filter(
    ({ kind }) => kind === "doc-line" || kind === "doc-block",
  );
  for (const doc of scan.unreadDocs) docs.push(doc);
  docs.sort((a, b) => a.start - b.start);
  return hashPieces(drafts, stripDocs(source, docs));
}

/**
 * Lo público, y lo `protected` que se puede heredar (de un tipo `sealed`, no), si además se exporta
 * quien lo contiene.
 */
function isExportedIn(
  visibility: Visibility,
  parent: Pick<ExtractedSymbol, "modifiers" | "exported"> | null | undefined,
): boolean {
  const isSeen =
    visibility === "public" ||
    (visibility === "protected" && !parent?.modifiers.includes("sealed"));
  return isSeen && (parent?.exported ?? true);
}

function toSymbols(context: Context, path: FilePath, ids: ReadonlyMap<Draft, SymbolId>) {
  const hashText = hashTexts(context.source, context.scan, context.drafts);
  const exported = new Map<Draft, boolean>();
  // Los padres van antes que sus hijos.
  return context.drafts.map((draft): ExtractedSymbol => {
    const { parent, visibility } = draft;
    const above = parent && {
      modifiers: parent.modifiers,
      exported: exported.get(parent) ?? false,
    };
    const isExported = isExportedIn(visibility, above);
    exported.set(draft, isExported);
    return {
      id: ids.get(draft) as SymbolId,
      moduleId: moduleId(path),
      parentId: parent ? (ids.get(parent) ?? null) : null,
      kind: draft.kind,
      name: draft.name,
      qualifiedName: draft.qualifiedName,
      language: "csharp",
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

/** Uno por nombre cualificado: `A` y `A<T>` son una sola entrada, la del primero. */
function exportsOf(symbols: readonly ExtractedSymbol[]): ExportEntry[] {
  const found = new Map<string, ExportEntry>();
  for (const { id, parentId, visibility, kind, qualifiedName, name } of symbols) {
    if (parentId !== null || visibility !== "public" || !EXPORTED_KINDS.has(kind)) continue;
    if (found.has(qualifiedName)) continue;
    found.set(qualifiedName, { name, symbolId: id, from: null });
  }
  return [...found.values()];
}

/** Con la visibilidad que le han dado las demás partes de un tipo, qué se exporta. */
export function republish(extraction: FileExtraction): FileExtraction {
  const seen = new Map<SymbolId, ExtractedSymbol>();
  // Los padres van antes que sus hijos.
  const symbols = extraction.symbols.map((symbol) => {
    const above = symbol.parentId === null ? null : seen.get(symbol.parentId);
    const exported = isExportedIn(symbol.visibility, above);
    const next = exported === symbol.exported ? symbol : { ...symbol, exported };
    seen.set(symbol.id, next);
    return next;
  });
  return { ...extraction, symbols, module: { ...extraction.module, exports: exportsOf(symbols) } };
}

/**
 * Mete en `result`, que ya tiene sus símbolos, los imports, las referencias y lo demás que cabe. De
 * un símbolo que no ha salido no queda nada: lo suyo pasa al módulo.
 */
function fillUsage(result: FileExtraction, usage: Usage, free: number): boolean {
  const kept = new Set<string>(result.symbols.map(({ id }) => id));
  kept.add(result.module.id);
  const owned = <T extends { from: string }>(item: T): T =>
    kept.has(item.from) ? item : { ...item, from: result.module.id };
  const has = <T extends { symbol: SymbolId }>(list: T[]) =>
    list.filter(({ symbol }) => kept.has(symbol));

  const imports = whatFits(usage.imports, free);
  const room = Math.max(MAX_REFERENCES - imports.kept.length, 0);
  const references = whatFits(
    usage.references
      .filter(({ kind, from }) => (kind !== "extends" && kind !== "implements") || kept.has(from))
      .map(owned),
    free - imports.bytes,
  );
  result.imports = imports.kept;
  result.references = references.kept.slice(0, room);

  const { scoped } = usage;
  const { routes } = scoped;
  let left = free - imports.bytes - references.bytes;
  let isWhole =
    usage.complete &&
    imports.kept.length === usage.imports.length &&
    result.references.length === usage.references.length;
  const keep = <T>(items: T[]): T[] => {
    const fitted = whatFits(items, left);
    left -= fitted.bytes;
    isWhole &&= fitted.kept.length === items.length;
    return fitted.kept;
  };
  result.scoped = {
    ...(scoped.root !== undefined && { root: scoped.root }),
    declared: keep(scoped.declared),
    spaces: keep(has(scoped.spaces)),
    opens: keep(scoped.opens),
    types: keep(scoped.types.map(owned)),
    members: keep(has(scoped.members)),
    captured: keep(has(scoped.captured)),
    extensions: keep(scoped.extensions.filter((symbol) => kept.has(symbol))),
    routes: {
      framework: routes.framework,
      constants: keep(has(routes.constants)),
      controllers: keep(has(routes.controllers)),
      actions: keep(has(routes.actions)),
      routes: keep(routes.routes.map((item) => owned(item))),
      mounts: keep(routes.mounts.map((item) => owned(item))),
      returns: keep(has(routes.returns)),
      ...(routes.startups && { startups: keep(has(routes.startups)) }),
      ...(routes.started && { started: keep(routes.started.map((item) => owned(item))) }),
    },
  };
  return isWhole;
}

export function extractFile(input: ExtractInput): FileExtraction {
  const { path, source, tree, signal } = input;
  const lineStarts = lineStartsOf(source);
  const scan = scanTree(source, tree, directivesOf(source), signal);
  const context = new Context(source, lineStarts, scan);
  const namespaces = namespacesOf(context, tree.rootNode);
  declare(context, tree.rootNode, namespaces, signal);

  // En orden de aparición, que es el que numera las sobrecargas.
  context.drafts.sort(
    (a, b) =>
      a.span.startOffset - b.span.startOffset || a.nameSpan.startOffset - b.nameSpan.startOffset,
  );
  const nextId = createSymbolIds(path);
  const ids = new Map(context.drafts.map((draft) => [draft, nextId(draft.qualifiedName)]));

  const syntax = syntaxWarnings(input, context);
  const warnings = () => [
    ...syntax,
    ...[...context.limits].map((limit) => limitWarning(path, limit)),
  ];
  const result: FileExtraction = {
    module: {
      id: moduleId(path),
      path,
      language: "csharp",
      name: stemOf(path),
      namespace: namespaces.first,
      doc: null,
      symbolIds: [],
      exports: [],
      lineCount: lineCount(source),
    },
    symbols: [],
    imports: [],
    references: [],
    endpoints: [],
    mounts: [],
    routers: [],
    constants: [],
    diagnostics: warnings(),
  };
  const usage = readUsage(context, tree.rootNode, result.module.id, ids, namespaces, signal);
  if (!usage.routesComplete) context.limits.add("endpoints");
  const symbols = toSymbols(context, path, ids);
  const entries = exportsOf(symbols);
  const { complete, free } = fillSymbols(result, symbols, entries);
  if (!complete) context.limits.add("symbols");
  if (!fillUsage(result, usage, free)) context.limits.add("references");
  result.diagnostics = warnings();
  const hinted: FileExtraction & LinkHints = result;
  if (usage.unread) hinted.unread = true;
  const kept = new Set(result.symbols.map(({ id }) => id));
  const unwritten = context.drafts.flatMap((draft) => {
    const id = ids.get(draft) as SymbolId;
    return draft.isUnwritten && kept.has(id) ? [id] : [];
  });
  if (unwritten.length > 0) hinted.unwritten = unwritten;
  return hinted;
}
