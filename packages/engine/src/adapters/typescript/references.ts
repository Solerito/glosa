// De lo apuntado en el recorrido a lo que sale del adaptador: qué es local (R7 de la 1.4), a qué
// símbolo pertenece cada referencia (R5) y sin repetidas (R9).
import type { ModuleId, SymbolId, SymbolKind } from "../../model/project";
import type { RawImport, RawReference } from "../types";
import { isBuiltinMethod } from "./builtins";
import type { Context, Draft } from "./context";
import type { Container, Use } from "./scopes";
import type { FoundImport, Usage } from "./usage";

/** Los símbolos que han salido, que son los únicos a los que se puede apuntar. */
export interface Kept {
  moduleId: ModuleId;
  /** El identificador, o `null` si el símbolo no ha salido. */
  idOf(draft: Draft): SymbolId | null;
}

/** Los imports del archivo y los que añade exportar algo importado, en orden (R3). */
export function rawImports(context: Context, { imports, moduleScope }: Usage): RawImport[] {
  // Lo que se pide dentro de una función con el nombre de algo del módulo se confundiría con él.
  const names = ({ nested, names }: FoundImport) =>
    names
      .filter(({ local }) => !nested || !moduleScope.names?.has(local))
      .map(({ imported, local }) => ({ imported, local }));
  const own = imports.map((found) => ({ found, start: found.start, end: found.end }));
  const again = context.reexports.map(({ from, imported, local, typeOnly, node }) => {
    const { startIndex: start, endIndex: end } = node;
    const clause = { specifier: from, typeOnly, names: [{ imported, local, typeOnly }] };
    return {
      found: { ...clause, kind: "reexport" as const, start, end, nested: false },
      start,
      end,
    };
  });
  return [...own, ...again]
    .sort((a, b) => a.start - b.start)
    .map(({ found, start, end }) => ({
      specifier: found.specifier,
      kind: found.kind,
      typeOnly: found.typeOnly,
      names: names(found),
      span: context.spanBetween({ start, end }),
    }));
}

/** Qué clases de símbolo hay de primer nivel, o en un `namespace`, con cada nombre. */
type Kinds = Map<string, Set<SymbolKind>>;

function symbolNames(context: Context, kept: Kept): Map<Draft | null, Kinds> {
  const all = new Map<Draft | null, Kinds>();
  for (const draft of context.drafts) {
    if (draft.parent && draft.parent.kind !== "namespace") continue;
    if (kept.idOf(draft) === null) continue;
    let kinds = all.get(draft.parent);
    if (!kinds) {
      kinds = new Map();
      all.set(draft.parent, kinds);
    }
    // `namespace A.B` se ve como `A`.
    const name = draft.kind === "namespace" ? (draft.name.split(".", 1)[0] ?? "") : draft.name;
    const found = kinds.get(name);
    if (found) found.add(draft.kind);
    else kinds.set(name, new Set([draft.kind]));
  }
  return all;
}

interface Owner {
  from: RawReference["from"];
  /** Lo que ya ha salido de él. */
  seen: Set<string>;
}

const VALUES: ReadonlySet<SymbolKind> = new Set(["constant", "variable"]);

export function rawReferences(
  context: Context,
  { scopes, imports }: Usage,
  kept: Kept,
  room: number,
): { references: RawReference[]; complete: boolean } {
  const symbols = symbolNames(context, kept);
  const moduleKinds = symbols.get(null);
  /** Nombres que da un `require` de dentro de una función: fuera de ella son otra cosa. */
  const elsewhere = new Set<string>();
  for (const { nested, names } of imports) {
    if (nested) for (const { local } of names) elsewhere.add(local);
  }

  const uses: Use[] = [];
  const isSymbol = ({ draft, lost }: Container, name: string) =>
    !lost && (symbols.get(draft)?.has(name) ?? false);
  scopes.resolve(isSymbol, (use, found) => {
    const { name, receiver, root } = use;
    if (root === null) uses.push(use);
    else if (found === "undeclared") {
      // `exports.a = function () {}` es un símbolo, pero `a()` no lo llama.
      if (!moduleKinds?.has(root) && !elsewhere.has(root)) uses.push(use);
    } else if (receiver.kind === "none") {
      if (found === "linkable") uses.push(use);
    } else if (found === "local") {
      if (!isBuiltinMethod(name)) uses.push({ ...use, receiver: { kind: "expression" } });
    } else {
      // De una constante no se sabe qué es: `list.push()` es como una expresión (R8).
      const kinds = context.imports.has(root) ? undefined : moduleKinds?.get(root);
      const isValue = kinds !== undefined && [...kinds].some((kind) => VALUES.has(kind));
      if (!isValue || !isBuiltinMethod(name)) uses.push(use);
    }
  });
  uses.sort((a, b) => a.start - b.start);

  const owners = new Map<Draft | null, Owner>();
  const ownerOf = (owner: Draft | null): Owner => {
    let found = owners.get(owner);
    if (!found) {
      let draft = owner;
      while (draft && kept.idOf(draft) === null) draft = draft.parent;
      const id = draft && kept.idOf(draft);
      // El de quien no ha salido es el mismo que el de quien lo contiene.
      found = draft === owner ? { from: id ?? kept.moduleId, seen: new Set() } : ownerOf(draft);
      owners.set(owner, found);
    }
    return found;
  };

  const references: RawReference[] = [];
  for (const { kind, name, receiver, owner, start, end, isOwn } of uses) {
    const { from, seen } = ownerOf(owner);
    const builtinName = isOwn === true || isBuiltinMethod(name);
    const on = receiver.kind === "name" || receiver.kind === "type" ? receiver.name : "";
    const key = `${kind} ${receiver.kind} ${on} ${name} ${builtinName}`;
    if (seen.has(key)) continue;
    if (references.length >= room) return { references, complete: false };
    seen.add(key);
    const span = context.spanBetween({ start, end });
    references.push({ kind, from, name, span, receiver, builtinName });
  }
  return { references, complete: true };
}
