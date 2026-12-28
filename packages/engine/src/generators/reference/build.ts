// La referencia como datos (R13 a R15 de la 1.6): sin textos ni Markdown, para pintarla o exportarla.
// Todo en pasadas con índices y sin recursión: los datos pueden traer miles de niveles.
import type {
  Confidence,
  DocComment,
  Endpoint,
  FilePath,
  LanguageId,
  ModuleId,
  ModuleNode,
  ProjectModel,
  RelationTarget,
  SymbolId,
  SymbolNode,
} from "../../model/project";
import { arityOf, symbolKeys } from "../identity";

export type ReferenceLink =
  | {
      kind: "symbol";
      id: SymbolId;
      /** `qualifiedName`, o el título del símbolo si lo tiene. */
      name: string;
      path: FilePath;
      confidence: Confidence;
    }
  | { kind: "module"; id: ModuleId; path: FilePath; confidence: Confidence }
  | { kind: "external"; name: string; packageName: string | null; confidence: Confidence };

export interface ReferenceCalls {
  exact: ReferenceLink[];
  /** Probables y dudosas. */
  possible: ReferenceLink[];
}

export interface ReferenceSymbol {
  /** Sus sobrecargas, en orden de aparición. Al menos una. */
  declarations: SymbolNode[];
  /** Solo si el nombre no basta: `Result<T>` cuando hay además un `Result`, y sus miembros. */
  title?: string;
  children: ReferenceSymbol[];
  /** De quién hereda o qué implementa. */
  inherits: ReferenceLink[];
  inheritedBy: ReferenceLink[];
  calls: ReferenceCalls;
  calledBy: ReferenceCalls;
}

export interface ReferenceEndpoint {
  endpoint: Endpoint;
  handler: ReferenceLink | null;
}

export interface ReferenceModule {
  id: ModuleId;
  path: FilePath;
  name: string;
  language: LanguageId;
  lineCount: number;
  doc: DocComment | null;
  imports: ReferenceLink[];
  importedBy: ReferenceLink[];
  endpoints: ReferenceEndpoint[];
  /** Los de primer nivel, con los exportados primero. */
  symbols: ReferenceSymbol[];
}

export interface Reference {
  modules: ReferenceModule[];
}

/** Las etiquetas cuyo texto describe el archivo. */
const OVERVIEW = new Set(["fileoverview", "file", "overview", "packagedocumentation"]);
const CONFIDENCE: readonly Confidence[] = ["ambiguous", "inferred", "exact"];

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Los de un mismo destino son uno, con la mayor seguridad vista. */
type Links = Map<string, ReferenceLink>;

interface Bucket {
  inherits: Links;
  inheritedBy: Links;
  calls: Links;
  calledBy: Links;
}

function add(links: Links, key: string, link: ReferenceLink): void {
  const same = links.get(key);
  if (!same) links.set(key, link);
  else if (CONFIDENCE.indexOf(link.confidence) > CONFIDENCE.indexOf(same.confidence)) {
    links.set(key, link);
  }
}

const calls = (links: Links): ReferenceCalls => {
  const all = [...links.values()];
  return {
    exact: all.filter(({ confidence }) => confidence === "exact"),
    possible: all.filter(({ confidence }) => confidence !== "exact"),
  };
};

/** El comentario de un archivo que solo dice de qué va con una etiqueta. */
function moduleDoc(doc: DocComment | null): DocComment | null {
  if (doc?.summary !== "" || doc.description !== "") return doc;
  const tag = doc.tags.find(({ name, text }) => OVERVIEW.has(name.toLowerCase()) && text !== "");
  if (!tag) return doc;
  const blank = tag.text.indexOf("\n\n");
  return {
    ...doc,
    summary: blank < 0 ? tag.text : tag.text.slice(0, blank),
    description: blank < 0 ? "" : tag.text.slice(blank + 2),
  };
}

const byAppearance = (a: ReferenceSymbol, b: ReferenceSymbol) => {
  const [first, other] = [a.declarations[0] as SymbolNode, b.declarations[0] as SymbolNode];
  const exported = (entry: ReferenceSymbol) => Number(entry.declarations.some((s) => s.exported));
  return (
    exported(b) - exported(a) ||
    first.span.startOffset - other.span.startOffset ||
    first.nameSpan.startOffset - other.nameSpan.startOffset
  );
};

const firstDeclaration = ({ declarations }: ReferenceSymbol) => declarations[0] as SymbolNode;

/**
 * Entre hermanos que solo se distinguen por sus genéricos, los que tienen más los llevan en el
 * título, y sus miembros detrás. El más simple conserva su nombre, y con él su ancla.
 */
function setTitles(roots: ReferenceSymbol[][]): void {
  /** Listas de hermanos, con el que las contiene. */
  const pending = roots.map((list) => ({ list, parent: null as ReferenceSymbol | null }));
  for (let item = pending.pop(); item; item = pending.pop()) {
    const { list, parent } = item;
    const keyOf = (symbol: ReferenceSymbol) => {
      const { qualifiedName, kind, modifiers } = firstDeclaration(symbol);
      return JSON.stringify([qualifiedName, kind, modifiers.includes("static")]);
    };
    const least = new Map<string, number>();
    for (const symbol of list) {
      const key = keyOf(symbol);
      const arity = arityOf(firstDeclaration(symbol));
      least.set(key, Math.min(least.get(key) ?? arity, arity));
    }
    for (const symbol of list) {
      const first = firstDeclaration(symbol);
      const outer = parent && firstDeclaration(parent).qualifiedName;
      let title = first.qualifiedName;
      if (parent?.title && title.startsWith(`${outer}.`)) {
        title = parent.title + title.slice((outer as string).length);
      }
      if (arityOf(first) > (least.get(keyOf(symbol)) as number)) {
        title += `<${first.typeParameters.join(", ")}>`;
      }
      if (title !== first.qualifiedName) symbol.title = title;
      if (symbol.children.length > 0) pending.push({ list: symbol.children, parent: symbol });
    }
  }
}

/** Junta las sobrecargas y monta el árbol de cada módulo. */
function buildTrees(symbols: readonly SymbolNode[]) {
  const ordered = [...symbols].sort(
    (a, b) =>
      a.span.startOffset - b.span.startOffset || a.nameSpan.startOffset - b.nameSpan.startOffset,
  );
  const keys = symbolKeys(symbols);
  const groups = new Map<string, ReferenceSymbol>();
  const groupOf = new Map<SymbolId, ReferenceSymbol>();
  for (const symbol of ordered) {
    const key = keys.get(symbol.id) as string;
    let group = groups.get(key);
    if (!group) {
      group = {
        declarations: [],
        children: [],
        inherits: [],
        inheritedBy: [],
        calls: { exact: [], possible: [] },
        calledBy: { exact: [], possible: [] },
      };
      groups.set(key, group);
    }
    group.declarations.push(symbol);
    groupOf.set(symbol.id, group);
  }

  const roots = new Map<ModuleId, ReferenceSymbol[]>();
  for (const group of groups.values()) {
    const { parentId, moduleId } = group.declarations[0] as SymbolNode;
    const parent = parentId === null ? undefined : groupOf.get(parentId);
    if (parent && parent !== group) parent.children.push(group);
    else {
      const list = roots.get(moduleId);
      if (list) list.push(group);
      else roots.set(moduleId, [group]);
    }
  }
  for (const group of groups.values()) group.children.sort(byAppearance);
  for (const list of roots.values()) list.sort(byAppearance);
  setTitles([...roots.values()]);
  return { roots, groups: [...groups.values()], groupOf };
}

export function buildReference(model: ProjectModel): Reference {
  const { roots, groups, groupOf } = buildTrees(model.symbols);
  const modules = new Map<ModuleId, ModuleNode>(model.modules.map((module) => [module.id, module]));
  const symbols = new Map(model.symbols.map((symbol) => [symbol.id, symbol]));

  const linkTo = (
    target: RelationTarget,
    confidence: Confidence,
  ): [string, ReferenceLink] | null => {
    if (target.kind === "external") {
      const { kind, name, packageName } = target;
      return [JSON.stringify([name, packageName]), { kind, name, packageName, confidence }];
    }
    if (target.kind === "module") {
      const module = modules.get(target.id);
      return module
        ? [target.id, { kind: "module", id: module.id, path: module.path, confidence }]
        : null;
    }
    const symbol = symbols.get(target.id);
    const module = symbol && modules.get(symbol.moduleId);
    if (!symbol || !module) return null;
    const { id } = symbol;
    const group = groupOf.get(id);
    const name = group?.title ?? symbol.qualifiedName;
    // Las sobrecargas de un destino son un solo enlace.
    const key = group?.declarations[0]?.id ?? id;
    return [key, { kind: "symbol", id, name, path: module.path, confidence }];
  };

  const buckets = new Map<ReferenceSymbol, Bucket>();
  const bucketOf = (id: string): Bucket | null => {
    const group = groupOf.get(id);
    if (!group) return null;
    let bucket = buckets.get(group);
    if (!bucket) {
      bucket = {
        inherits: new Map(),
        inheritedBy: new Map(),
        calls: new Map(),
        calledBy: new Map(),
      };
      buckets.set(group, bucket);
    }
    return bucket;
  };
  const imports = new Map<ModuleId, Links>();
  const importedBy = new Map<ModuleId, Links>();
  const linksOf = (all: Map<ModuleId, Links>, id: ModuleId): Links => {
    let links = all.get(id);
    if (!links) {
      links = new Map();
      all.set(id, links);
    }
    return links;
  };

  for (const { kind, from, targets, confidence } of model.relations) {
    const source: RelationTarget = modules.has(from)
      ? { kind: "module", id: from }
      : { kind: "symbol", id: from };
    const back = linkTo(source, confidence);
    for (const target of targets) {
      const found = linkTo(target, confidence);
      if (!found) continue;
      const targetId = target.kind === "external" ? null : target.id;
      if (kind === "imports") {
        add(linksOf(imports, from), ...found);
        if (targetId !== null && back) add(linksOf(importedBy, targetId), ...back);
        continue;
      }
      const isCall = kind === "calls" || kind === "instantiates";
      const own = bucketOf(from);
      if (own) add(isCall ? own.calls : own.inherits, ...found);
      const theirs = targetId === null ? null : bucketOf(targetId);
      if (theirs && back) add(isCall ? theirs.calledBy : theirs.inheritedBy, ...back);
    }
  }
  for (const group of groups) {
    const bucket = buckets.get(group);
    if (!bucket) continue;
    group.inherits = [...bucket.inherits.values()];
    group.inheritedBy = [...bucket.inheritedBy.values()];
    group.calls = calls(bucket.calls);
    group.calledBy = calls(bucket.calledBy);
  }

  const endpoints = new Map<FilePath, ReferenceEndpoint[]>();
  for (const endpoint of model.endpoints) {
    const { handlerId, confidence, at } = endpoint;
    const handler =
      handlerId === null
        ? null
        : (linkTo({ kind: "symbol", id: handlerId }, confidence)?.[1] ?? null);
    const list = endpoints.get(at.path);
    if (list) list.push({ endpoint, handler });
    else endpoints.set(at.path, [{ endpoint, handler }]);
  }

  return {
    modules: [...model.modules]
      .sort((a, b) => compare(a.path, b.path))
      .map(({ id, path, name, language, lineCount, doc }) => ({
        id,
        path,
        name,
        language,
        lineCount,
        doc: moduleDoc(doc),
        imports: [...(imports.get(id)?.values() ?? [])],
        importedBy: [...(importedBy.get(id)?.values() ?? [])],
        endpoints: (endpoints.get(path) ?? []).sort(
          (a, b) => a.endpoint.at.span.startOffset - b.endpoint.at.span.startOffset,
        ),
        symbols: roots.get(id) ?? [],
      })),
  };
}
