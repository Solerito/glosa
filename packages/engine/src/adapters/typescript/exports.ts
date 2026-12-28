// Las formas de exportar (R14) y a qué apunta cada una (R15).
import type { SymbolKind } from "../../model/project";
import type { Binding, Context, Draft, Item, PendingExport } from "./context";
import {
  declare,
  declareDefault,
  isClass,
  isFunction,
  type Statement,
  wrapperOf,
} from "./declarations";
import { headerBroken } from "./errors";
import { importClause, requiredPath } from "./imports";
import { hasToken, namedChildren, nameSpanOf, type SyntaxNode, unwrap } from "./source";

/** `a = b = c = …` sin tope repetiría el identificador de un símbolo miles de veces. */
const MAX_CHAIN = 32;

type Target = Omit<PendingExport, "at" | "name" | "node">;

const nameText = (context: Context, node: SyntaxNode) => {
  const span = nameSpanOf(node);
  return context.source.slice(span.startOffset, span.endOffset);
};

function push(context: Context, at: SyntaxNode, name: string, target: Partial<Target> = {}) {
  context.exports.push({
    at: at.startIndex,
    name,
    from: null,
    local: null,
    draft: null,
    declared: false,
    required: false,
    typeOnly: false,
    node: at,
    ...target,
  });
}

/** `import`: de dónde sale cada nombre, por si luego se exporta. */
export function recordImport(context: Context, node: SyntaxNode): void {
  const clause = importClause(context.source, node);
  for (const { imported, local, typeOnly } of clause?.names ?? []) {
    context.imports.set(local, { from: clause?.specifier ?? "", imported, typeOnly });
  }
}

/**
 * Lo que se exporta por su valor y no por su nombre: `export default …`, `export =` y CommonJS.
 * Devuelve a qué apunta, y crea el símbolo si es una función, una clase o algo sin nombre.
 */
function exportedValue(
  context: Context,
  written: SyntaxNode,
  statement: Statement,
): Partial<Target> {
  const value = unwrap(written);
  if (value.type === "identifier") return { local: context.text(value) };
  const from = requiredPath(context.source, value);
  if (from !== null) return { from, required: true };
  // Otra referencia, como `a.b`: no declara nada.
  if (value.type === "member_expression") return {};

  if (isFunction(value) || isClass(value)) {
    const body = value.childForFieldName("body");
    const broken = statement.broken || headerBroken(value, body);
    const inner = { ...statement, broken, wrapper: wrapperOf(written, value) };
    return { draft: declare(context, value, inner)[0]?.draft ?? null };
  }
  if (statement.broken || written.isError) return {};
  return { draft: declareDefault(context, statement, written) };
}

export function exportStatement(context: Context, item: Item): void {
  const { node, parent } = item;
  // `export as namespace X`, de UMD, no exporta nada de este archivo.
  if (hasToken(node, "namespace")) return;
  const declaration = node.childForFieldName("declaration");
  const value = node.childForFieldName("value");
  const source = node.childForFieldName("source");
  const clause = node.children.find((child) => child.type === "export_clause");
  const isDefault = hasToken(node, "default");
  const statement: Statement = {
    outer: node,
    parent,
    broken: item.broken || headerBroken(node, declaration, value),
    exportKeyword: true,
    anonymous: node.children.find((child) => ["default", "="].includes(child.type)) ?? null,
    decorators: node.children.filter((child) => child.type === "decorator"),
  };
  // Lo de un `namespace` o un `declare module` no sale del archivo.
  const out = (at: SyntaxNode, name: string, target?: Partial<Target>) => {
    if (!parent) push(context, at, name, target);
  };

  if (source || clause) {
    const from = source ? nameText(context, source) : null;
    for (const specifier of clause ? namedChildren(clause) : []) {
      const local = specifier.childForFieldName("name");
      if (!local) continue;
      const name = nameText(context, specifier.childForFieldName("alias") ?? local);
      const typeOnly = hasToken(node, "type") || hasToken(specifier, "type");
      const target = from === null ? { local: nameText(context, local), typeOnly } : { from };
      out(specifier, name, target);
    }
    const namespaced = node.children.find((child) => child.type === "namespace_export");
    const alias = namespaced && namedChildren(namespaced)[0];
    if (alias) out(node, nameText(context, alias), { from });
    else if (from !== null && hasToken(node, "*")) out(node, "*", { from });
    return;
  }

  if (hasToken(node, "=")) {
    const expression = namedChildren(node).find((child) => child.type !== "decorator");
    if (expression) out(node, "default", exportedValue(context, expression, statement));
  } else if (declaration?.type === "import_alias") {
    const alias = namedChildren(declaration)[0];
    if (alias) out(node, context.text(alias));
  } else if (declaration) {
    const declared = declare(context, declaration, statement);
    // A lo que declara esta sentencia, no a otro que se llame igual.
    for (const { name, draft } of declared) {
      out(node, isDefault ? "default" : name, { draft, declared: true });
    }
    if (isDefault && declared.length === 0) out(node, "default");
  } else if (value) {
    out(node, "default", exportedValue(context, value, statement));
  }
}

type AssignmentTarget = { left: SyntaxNode; name: SyntaxNode | null };

const isModuleExports = (context: Context, node: SyntaxNode | null) =>
  node?.type === "member_expression" &&
  context.text(node.childForFieldName("object") ?? node) === "module" &&
  context.text(node.childForFieldName("property") ?? node) === "exports";

/** `module.exports` (sin nombre) o `exports.a`. `null`: no exporta. */
function targetOf(context: Context, left: SyntaxNode): AssignmentTarget | null {
  if (isModuleExports(context, left)) return { left, name: null };
  const object = left.childForFieldName("object");
  let name: SyntaxNode | null = null;
  if (left.type === "member_expression") name = left.childForFieldName("property");
  else if (left.type === "subscript_expression") {
    const index = left.childForFieldName("index");
    name = index?.type === "string" ? index : null;
  }
  if (!name || !object) return null;
  const onExports = object.type === "identifier" && context.text(object) === "exports";
  return onExports || isModuleExports(context, object) ? { left, name } : null;
}

/** El nombre con el que sale lo que se asigna a `left`; `null` si no es una exportación. */
export function commonJsName(context: Context, left: SyntaxNode): string | null {
  const target = targetOf(context, left);
  if (!target) return null;
  return target.name ? nameText(context, target.name) : "default";
}

/** `module.exports = { a, b: c }` es como `export { a, c as b }`. */
function objectEntries(context: Context, object: SyntaxNode): void {
  for (const child of namedChildren(object)) {
    if (child.isError) continue;
    if (child.type === "shorthand_property_identifier") {
      push(context, child, context.text(child), { local: context.text(child) });
    } else if (child.type === "pair") {
      const key = child.childForFieldName("key");
      const written = child.childForFieldName("value");
      if (!key || !written) continue;
      const value = unwrap(written);
      let target: Partial<Target> = {};
      if (value.type === "identifier") target = { local: context.text(value) };
      else target = { from: requiredPath(context.source, value), required: true };
      push(context, child, nameText(context, key), target);
    } else if (child.type === "method_definition") {
      const name = child.childForFieldName("name");
      if (name) push(context, child, nameText(context, name));
    } else if (child.type === "spread_element") {
      const [spread] = namedChildren(child);
      const from = spread ? requiredPath(context.source, spread) : null;
      if (from !== null) push(context, child, "*", { from, required: true });
    }
  }
}

/** `var app = module.exports = express()`: lo declarado es además lo que se exporta. */
export function chainedExports(context: Context, declaration: SyntaxNode): void {
  for (const declarator of namedChildren(declaration)) {
    const name = declarator.childForFieldName("name");
    let value = declarator.childForFieldName("value");
    if (name?.type !== "identifier") continue;
    for (let length = 0; length < MAX_CHAIN; length += 1) {
      if (value?.type !== "assignment_expression") break;
      const left = value.childForFieldName("left");
      const target = left && targetOf(context, left);
      if (target) {
        const exported = target.name ? nameText(context, target.name) : "default";
        push(context, target.left, exported, { local: context.text(name) });
      }
      value = value.childForFieldName("right");
    }
  }
}

export function commonJs(context: Context, item: Item, assignment: SyntaxNode): void {
  const targets: AssignmentTarget[] = [];
  let broken = item.broken || headerBroken(item.node, assignment);
  let value = assignment;
  /** La variable de `app = module.exports = express()`. */
  let local: string | null = null;
  for (let length = 0; value.type === "assignment_expression"; length += 1) {
    const left = value.childForFieldName("left");
    const right = value.childForFieldName("right");
    if (length === MAX_CHAIN || !left || !right) return;
    broken ||= headerBroken(value, right);
    const target = targetOf(context, left);
    if (target) targets.push(target);
    else if (left.type === "identifier" && context.text(left) !== "exports") {
      local ??= context.text(left);
    }
    value = right;
  }
  const whole = targets.find((target) => target.name === null);
  const named = targets.filter((target) => target.name !== null);
  const statement: Statement = {
    outer: item.node,
    parent: null,
    broken,
    exportKeyword: true,
    anonymous: whole?.left ?? null,
    decorators: [],
  };
  const [first] = named;
  const called = unwrap(value);
  // Lo que da una llamada se exporta por la variable que lo recibe.
  const byName =
    local !== null &&
    called.type === "call_expression" &&
    requiredPath(context.source, called) === null;
  const whatIs = (written: Statement) =>
    byName ? { local } : exportedValue(context, value, written);

  if (first?.name) {
    const bare = unwrap(value);
    let target: Partial<Target>;
    if (isFunction(bare) || isClass(bare)) {
      const body = bare.childForFieldName("body");
      const inner = {
        ...statement,
        broken: broken || headerBroken(bare, body),
        wrapper: wrapperOf(value, bare),
      };
      // `exports.a = function b` se llama como la propiedad.
      target = { draft: declare(context, bare, inner, first.name)[0]?.draft ?? null };
    } else {
      target = whatIs({ ...statement, anonymous: null });
    }
    for (const { left, name } of targets) {
      push(context, left, name ? nameText(context, name) : "default", target);
    }
  } else if (whole) {
    if (value.type === "object") objectEntries(context, value);
    else push(context, whole.left, "default", whatIs(statement));
  }
}

export interface Resolved {
  name: string;
  draft: Draft | null;
  from: string | null;
  /** Donde está escrito. */
  node: SyntaxNode;
  typeOnly: boolean;
}

/** Lo que solo es un tipo va detrás de lo que tiene valor. */
const RANK = new Map<SymbolKind, number>([
  ["namespace", 1],
  ["interface", 2],
  ["type-alias", 2],
]);
const rank = (draft: Draft) => RANK.get(draft.kind) ?? 0;

/** Los símbolos de primer nivel que se llaman igual, con el que manda ya elegido. */
interface Group {
  best: Draft;
  all: Draft[];
  marked: boolean;
}

function group(groups: Map<string, Group>, draft: Draft): void {
  const found = groups.get(draft.name);
  if (!found) groups.set(draft.name, { best: draft, all: [draft], marked: false });
  else {
    found.all.push(draft);
    if (rank(draft) < rank(found.best)) found.best = draft;
  }
}

/** Una vez por grupo: con miles de sobrecargas y de `export`, sería cuadrático. */
function mark(found: Group): void {
  if (found.marked) return;
  found.marked = true;
  for (const draft of found.all) draft.exportedByName = true;
}

/**
 * A qué apunta cada entrada, sin repetidas, y marca lo exportado. Va antes de repartir los
 * identificadores a los símbolos, porque de aquí sale cuáles son públicos.
 */
export function resolveExports(context: Context): Resolved[] {
  // Por nombre, para lo que se exporta nombrándolo: TypeScript exporta todo lo que se llame así.
  const byName = new Map<string, Group>();
  // Por clase de símbolo y nombre, para las sobrecargas y las interfaces que se suman.
  const byKind = new Map<SymbolKind, Map<string, Group>>();
  for (const draft of context.drafts) {
    if (draft.parent) continue;
    group(byName, draft);
    let sameKind = byKind.get(draft.kind);
    if (!sameKind) {
      sameKind = new Map();
      byKind.set(draft.kind, sameKind);
    }
    group(sameKind, draft);
  }

  const entries: Resolved[] = [];
  /** La entrada de cada nombre declarado con `export`. */
  const declarations = new Map<string, Resolved>();
  // Números y no los textos: un `from` enorme repetido en cada clave llenaría la memoria.
  const numbers = new Map<Draft | string | null, number>();
  const numberOf = (value: Draft | string | null) => {
    let found = numbers.get(value);
    if (found === undefined) {
      found = numbers.size;
      numbers.set(value, found);
    }
    return found;
  };
  const seen = new Set<string>();
  const add = (entry: Resolved): boolean => {
    const key = `${numberOf(entry.draft)} ${numberOf(entry.from)} ${entry.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    entries.push(entry);
    return true;
  };

  for (const pending of context.exports.sort((a, b) => a.at - b.at)) {
    const { name, local, declared } = pending;
    let { draft, from } = pending;
    /** Lo importado que se exporta aquí. Un `export … from` ya es un import él mismo. */
    let binding: Binding | null = null;
    if (pending.required && from !== null) binding = { from, imported: "*", typeOnly: false };
    if (declared) {
      const found = draft && byKind.get(draft.kind)?.get(draft.name);
      if (found) {
        mark(found);
        draft = found.best;
      }
      // Un nombre declarado varias veces es una sola exportación.
      const entry = declarations.get(name);
      if (!entry) {
        const { node, typeOnly } = pending;
        const added = { name, draft, from, node, typeOnly };
        declarations.set(name, added);
        add(added);
      } else if (draft && (!entry.draft || rank(draft) < rank(entry.draft))) {
        entry.draft = draft;
      }
      continue;
    }
    if (!draft && local !== null) {
      // Lo que viene de un `require` se enlaza como lo importado: la constante no se exporta.
      binding = context.imports.get(local) ?? null;
      from = binding?.from ?? null;
      const found = from === null ? byName.get(local) : undefined;
      if (found) {
        mark(found);
        draft = found.best;
      }
    }
    if (draft) draft.exportedByName = true;
    const { node, typeOnly } = pending;
    const isNew = add({ name, draft, from, node, typeOnly });
    if (isNew && binding && binding.imported !== null) {
      const { from: specifier, imported } = binding;
      context.reexports.push({
        from: specifier,
        imported,
        local: name,
        typeOnly: binding.typeOnly || typeOnly,
        node,
      });
    }
  }
  return entries;
}
