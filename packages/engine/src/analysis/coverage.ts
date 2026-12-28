// Qué falta por documentar y en qué orden importa (R14 a R18 de la 1.5).
import type {
  CoverageReason,
  CoverageReport,
  DocComment,
  ModuleId,
  ProjectModel,
  SymbolId,
  SymbolKind,
  SymbolNode,
} from "../model/project";

/** No se documentan por su cuenta. */
const UNCOUNTED: ReadonlySet<SymbolKind> = new Set([
  "enum-member",
  "property",
  "field",
  "constructor",
  "namespace",
]);
/** Etiquetas, en minúsculas, con las que se dice que algo no es para documentar. */
const HIDDEN = new Set(["internal", "hidden", "ignore", "private"]);
const COMPLEX = 10;

/** De `generators/identity`, que `analysis` no puede importar: se la pasa quien une las piezas. */
export interface Identity {
  symbolKeys: (symbols: readonly SymbolNode[]) => ReadonlyMap<SymbolId, string>;
  shownDeclarations: (declarations: readonly SymbolNode[]) => readonly SymbolNode[];
}

/** Las sobrecargas de un símbolo, que son una sola cosa. */
interface Entry {
  /** El primero de ellos en el archivo. */
  first: SymbolNode;
  path: string;
  exported: boolean;
  handles: boolean;
  documented: boolean;
  hidden: boolean;
  calls: number;
  complexity: number;
}

/** El texto de `@remarks` es descripción: la ficha y la web lo enseñan con ella (1.5, R15). */
const isDocumented = (doc: DocComment | null) =>
  doc !== null &&
  (doc.summary !== "" ||
    doc.description !== "" ||
    doc.tags.some(({ name, text }) => {
      const tag = name.toLowerCase();
      return tag === "inheritdoc" || (tag === "remarks" && text.trim() !== "");
    }));

const isHidden = (doc: DocComment | null) =>
  doc?.tags.some(({ name }) => HIDDEN.has(name.toLowerCase())) ?? false;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

type Model = Pick<ProjectModel, "files" | "modules" | "symbols" | "relations" | "endpoints">;

/** Los marcados para no documentarse y lo que cuelga de ellos. Cada símbolo se mira una vez. */
function hiddenSymbols(symbols: readonly SymbolNode[]): ReadonlySet<SymbolId> {
  const byId = new Map(symbols.map((symbol) => [symbol.id, symbol]));
  const known = new Map<SymbolId, boolean>();
  for (const symbol of symbols) {
    /** Los que van a heredar lo que se averigüe. */
    const chain = new Set<SymbolId>();
    let hidden = false;
    let current: SymbolNode | undefined = symbol;
    while (current && !chain.has(current.id)) {
      const found = known.get(current.id);
      if (found !== undefined) {
        hidden = found;
        break;
      }
      chain.add(current.id);
      if (isHidden(current.doc)) {
        hidden = true;
        break;
      }
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
    for (const id of chain) known.set(id, hidden);
  }
  return new Set([...known].flatMap(([id, hidden]) => (hidden ? [id] : [])));
}

/** Las llamadas seguras o probables a cada símbolo que no salen de una prueba. */
function incomingCalls(model: Model, tests: ReadonlySet<string>): Map<SymbolId, number> {
  const calls = new Map<SymbolId, number>();
  for (const { kind, confidence, targets, at } of model.relations) {
    if (kind !== "calls" && kind !== "instantiates") continue;
    if (confidence === "ambiguous" || tests.has(at.path)) continue;
    for (const target of targets) {
      if (target.kind === "symbol") calls.set(target.id, (calls.get(target.id) ?? 0) + 1);
    }
  }
  return calls;
}

function entries(model: Model, identity: Identity): Entry[] {
  const tests = new Set(model.files.filter((file) => file.isTest).map((file) => file.path));
  const paths = new Map(model.modules.map(({ id, path }) => [id, path]));
  const handlers = new Set(model.endpoints.map(({ handlerId }) => handlerId));
  const calls = incomingCalls(model, tests);
  const concealed = hiddenSymbols(model.symbols);
  const keys = identity.symbolKeys(model.symbols);
  const found = new Map<string, { path: string; declarations: SymbolNode[] }>();
  for (const symbol of model.symbols) {
    const path = paths.get(symbol.moduleId);
    if (path === undefined || tests.has(path) || UNCOUNTED.has(symbol.kind)) continue;
    const key = keys.get(symbol.id) as string;
    const group = found.get(key);
    if (group) group.declarations.push(symbol);
    else found.set(key, { path, declarations: [symbol] });
  }
  return [...found.values()]
    .map(({ path, declarations }): Entry => {
      // Lo que no sale en la página no la documenta ni decide su línea.
      const shown = identity.shownDeclarations(declarations);
      const entry = {
        first: shown[0] as SymbolNode,
        path,
        exported: false,
        handles: false,
        documented: false,
        hidden: false,
        calls: 0,
        complexity: 0,
      };
      for (const symbol of shown) {
        if (symbol.span.startOffset < entry.first.span.startOffset) entry.first = symbol;
        entry.exported ||= symbol.exported;
        entry.documented ||= isDocumented(symbol.doc);
        entry.hidden ||= concealed.has(symbol.id);
      }
      // Quien la llama y quien la atiende cuentan para todas.
      for (const symbol of declarations) {
        entry.handles ||= handlers.has(symbol.id);
        entry.calls += calls.get(symbol.id) ?? 0;
        entry.complexity = Math.max(entry.complexity, symbol.callable?.complexity ?? 0);
      }
      return entry;
    })
    .filter(({ exported, handles, hidden }) => (exported || handles) && !hidden);
}

/** La fórmula de `PLAN.md` 4.2, con un decimal. */
function importanceOf({ exported, handles, calls, complexity }: Entry): number {
  const value =
    (exported ? 3 : 0) +
    (handles ? 3 : 0) +
    0.5 * Math.min(calls, 10) +
    0.1 * Math.min(complexity, 20);
  return Math.round(value * 10) / 10;
}

function reasonsOf({ exported, handles, calls, complexity }: Entry): CoverageReason[] {
  const reasons: [boolean, CoverageReason][] = [
    [exported, "exported"],
    [handles, "endpoint"],
    [calls > 0, "called"],
    [complexity >= COMPLEX, "complex"],
  ];
  return reasons.flatMap(([applies, reason]) => (applies ? [reason] : []));
}

export function measureCoverage(model: Model, identity: Identity): CoverageReport {
  const counted = entries(model, identity);
  const modules = new Map<ModuleId, { path: string; documented: number; total: number }>();
  for (const { first, path, documented } of counted) {
    const module = modules.get(first.moduleId) ?? { path, documented: 0, total: 0 };
    module.total += 1;
    if (documented) module.documented += 1;
    modules.set(first.moduleId, module);
  }
  const missing = counted
    .filter(({ documented }) => !documented)
    .map((entry) => ({ entry, importance: importanceOf(entry) }))
    .sort(
      (a, b) =>
        b.importance - a.importance ||
        compare(a.entry.path, b.entry.path) ||
        a.entry.first.span.startOffset - b.entry.first.span.startOffset ||
        // Los nombres de un mismo patrón comparten `span`.
        a.entry.first.nameSpan.startOffset - b.entry.first.nameSpan.startOffset,
    )
    .map(({ entry, importance }) => ({
      symbolId: entry.first.id,
      importance,
      reasons: reasonsOf(entry),
    }));
  return {
    documented: counted.length - missing.length,
    total: counted.length,
    byModule: [...modules]
      .sort(([, a], [, b]) => compare(a.path, b.path))
      .map(([moduleId, { documented, total }]) => ({ moduleId, documented, total })),
    missing,
  };
}
