// De un árbol a lo que declara el archivo.
import { createSymbolIds, moduleId } from "../../model/ids";
import type { Diagnostic, ExportEntry, FilePath, SymbolId, SymbolKind } from "../../model/project";
import { hashPieces } from "../shared/hash";
import { fillSymbols, limitWarning, lineCount, syntaxWarning } from "../shared/result";
import { lineStartsOf, type Range } from "../shared/source";
import { stripDocs } from "../shared/strip";
import type { ExtractedSymbol, ExtractInput, FileExtraction } from "../types";
import { Context, type Draft } from "./context";
import { declare, namespacesOf } from "./declarations";
import { directivesOf } from "./prepare";
import { type Scan, scanTree } from "./scan";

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

function toSymbols(context: Context, path: FilePath, ids: ReadonlyMap<Draft, SymbolId>) {
  const hashText = hashTexts(context.source, context.scan, context.drafts);
  const exported = new Map<Draft, boolean>();
  // Los padres van antes que sus hijos.
  return context.drafts.map((draft): ExtractedSymbol => {
    const { parent, visibility } = draft;
    // Lo `protected` se puede heredar, salvo de un tipo `sealed`.
    const isSeen =
      visibility === "public" ||
      (visibility === "protected" && !parent?.modifiers.includes("sealed"));
    const isExported = isSeen && (parent ? (exported.get(parent) ?? false) : true);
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
function exportsOf(context: Context, ids: ReadonlyMap<Draft, SymbolId>): ExportEntry[] {
  const found = new Map<string, ExportEntry>();
  for (const draft of context.drafts) {
    const { parent, visibility, kind, qualifiedName, name } = draft;
    if (parent || visibility !== "public" || !EXPORTED_KINDS.has(kind)) continue;
    if (found.has(qualifiedName)) continue;
    found.set(qualifiedName, { name, symbolId: ids.get(draft) ?? null, from: null });
  }
  return [...found.values()];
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
    // Los `using`, las llamadas, la herencia y los endpoints son de la 3.4.
    imports: [],
    references: [],
    endpoints: [],
    mounts: [],
    routers: [],
    constants: [],
    diagnostics: warnings(),
  };
  const entries = exportsOf(context, ids);
  const symbols = toSymbols(context, path, ids);
  if (!fillSymbols(result, symbols, entries).complete) context.limits.add("symbols");
  result.diagnostics = warnings();
  return result;
}
