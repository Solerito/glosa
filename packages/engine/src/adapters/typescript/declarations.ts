// Las declaraciones de primer nivel de un archivo o de un `namespace`.
import type { SymbolKind } from "../../model/project";
import { callableOf, modifiersOf, typeParameters, typeText } from "./callable";
import type { Comment } from "./comments";
import type { Context, Draft, SymbolInput } from "./context";
import { contaminated, headerBroken } from "./errors";
import { requiredPath, requireNames } from "./imports";
import { classMembers, enumMembers, typeMembers } from "./members";
import {
  namedChildren,
  nameSpanOf,
  type Range,
  rangeOf,
  type SyntaxNode,
  trimSignature,
  uncommented,
  unwrap,
  withoutHalfPair,
} from "./source";

/** Cómo llega una declaración: el nodo de fuera y lo que le añade. */
export interface Statement {
  outer: SyntaxNode;
  parent: Draft | null;
  broken: boolean;
  exportKeyword: boolean;
  /** A qué apunta `nameSpan` si no tiene nombre. `null`: sin nombre no es un símbolo. */
  anonymous: SyntaxNode | null;
  /** Los que cuelgan del `export`. */
  decorators: SyntaxNode[];
  /** Lleva `declare` delante. */
  ambient?: boolean;
  /** Lo que envuelve al valor por delante, como el `(` de `(() => 1) as Fn`: no va en la firma. */
  wrapper?: Range | undefined;
}

export interface Declared {
  name: string;
  draft: Draft | null;
}

const FUNCTIONS = new Set([
  "function_declaration",
  "generator_function_declaration",
  "function_signature",
  "function_expression",
  "generator_function",
  "arrow_function",
]);
const CLASSES = new Set(["class_declaration", "abstract_class_declaration", "class"]);

export const isFunction = (node: SyntaxNode) => FUNCTIONS.has(node.type);
export const isClass = (node: SyntaxNode) => CLASSES.has(node.type);

/** El trozo que hay que quitar para que `value` quede sin lo que lo envuelve. */
export const wrapperOf = (written: SyntaxNode, value: SyntaxNode): Range | undefined =>
  written.id === value.id ? undefined : { start: written.startIndex, end: value.startIndex };

/**
 * Donde acaba la cabecera de una función. El `=>` ya es del cuerpo (R8), salvo en `x => …`: sin
 * paréntesis ni flecha, `const f = x` se leería como una copia de `x`.
 */
const headerEndOf = (node: SyntaxNode, body: SyntaxNode | null) => {
  if (node.type !== "arrow_function") return body?.startIndex;
  const arrow = node.children.find((child) => child.type === "=>");
  return node.childForFieldName("parameter") ? arrow?.endIndex : arrow?.startIndex;
};

const decoratorsOf = (node: SyntaxNode) =>
  node.children.filter((child) => child.type === "decorator");

interface Parts {
  kind: SymbolKind;
  /** El nodo cuyo texto es el nombre, o la palabra a la que apunta si no tiene. */
  name: SyntaxNode | null;
  headerEnd?: number | undefined;
  extra?: Partial<Pick<Draft, "callable" | "typeParameters" | "valueType" | "modifiers">>;
}

/** Un símbolo que ocupa la sentencia entera. */
function addStatement(context: Context, statement: Statement, node: SyntaxNode, parts: Parts) {
  const { outer, parent } = statement;
  const nameNode = parts.name ?? statement.anonymous;
  if (!nameNode) return { declared: null, draft: null };
  const nameSpan = nameSpanOf(nameNode);
  const name = parts.name
    ? context.source.slice(nameSpan.startOffset, nameSpan.endOffset)
    : "default";
  if (!context.hasRoom(parent)) return { declared: name, draft: null };

  // Los del `export` ya vienen en la sentencia.
  const own = node.type === "export_statement" ? [] : decoratorsOf(node);
  const decorators = [...statement.decorators, ...own];
  const start = outer.startIndex;
  // La palabra clave: lo que va detrás de los decoradores de la propia declaración.
  const keyword = node.children.find(
    (child) => child.type !== "decorator" && child.type !== "comment",
  );
  const draft = context.add(
    {
      parent,
      member: null,
      exportKeyword: statement.exportKeyword,
      kind: parts.kind,
      name,
      nameSpan,
      span: context.spanOf(outer),
      modifiers: [],
      decorators: decorators.map((decorator) => context.text(decorator)),
      signature: context.line(start, parts.headerEnd ?? context.endOf(outer), [
        ...decorators.map(rangeOf),
        ...(statement.wrapper ? [statement.wrapper] : []),
      ]),
      typeParameters: [],
      callable: null,
      valueType: null,
      hash: { range: context.rangeOf(outer), prefix: "", shared: false },
      doc: null,
      ...parts.extra,
    },
    context.docAt(start, (keyword ?? node).startIndex, decorators),
  );
  return { declared: name, draft };
}

function declared({ declared: name, draft }: { declared: string | null; draft: Draft | null }) {
  return name === null ? [] : [{ name, draft }];
}

/**
 * Crea los símbolos de una declaración y devuelve sus nombres, para exportarlos. `as` es el nombre
 * de `exports.a = function b`, que manda sobre el de la función.
 */
export function declare(
  context: Context,
  node: SyntaxNode,
  statement: Statement,
  as: SyntaxNode | null = null,
): Declared[] {
  const { type } = node;
  if (type === "lexical_declaration" || type === "variable_declaration") {
    return variables(context, node, statement);
  }
  if (type === "ambient_declaration") return ambient(context, node, statement);

  const name = as ?? node.childForFieldName("name");
  const body = node.childForFieldName("body");
  const value = type === "type_alias_declaration" ? node.childForFieldName("value") : null;
  const members = value?.type === "object_type" ? value : body;
  const broken = statement.broken || headerBroken(node, members);
  const names = name ? [{ name: context.text(name), draft: null }] : [];
  const isNamespace = type === "internal_module" || type === "module";
  if (isNamespace && body) context.namespaceBodies.add(body.id);
  if (broken) return names;

  if (FUNCTIONS.has(type)) {
    const added = addStatement(context, statement, node, {
      kind: "function",
      name,
      headerEnd: headerEndOf(node, body),
      extra: {
        modifiers: modifiersOf(node),
        typeParameters: typeParameters(context, node),
        callable: callableOf(context, node),
      },
    });
    if (added.draft) context.owners.set(node.id, added.draft);
    return declared(added);
  }

  if (CLASSES.has(type)) {
    const added = addStatement(context, statement, node, {
      kind: "class",
      name,
      headerEnd: body?.startIndex,
      extra: {
        modifiers: modifiersOf(node),
        typeParameters: typeParameters(context, node),
      },
    });
    if (added.draft) context.owners.set(node.id, added.draft);
    if (added.draft && body) classMembers(context, body, added.draft);
    return declared(added);
  }

  if (type === "interface_declaration" || type === "type_alias_declaration") {
    const added = addStatement(context, statement, node, {
      kind: type === "interface_declaration" ? "interface" : "type-alias",
      name,
      headerEnd: members?.startIndex,
      extra: {
        typeParameters: typeParameters(context, node),
        valueType: value ? { text: uncommented(context.source, value, context.comments) } : null,
      },
    });
    if (added.draft && members) typeMembers(context, members, added.draft);
    return declared(added);
  }

  if (type === "enum_declaration") {
    const added = addStatement(context, statement, node, {
      kind: "enum",
      name,
      headerEnd: body?.startIndex,
    });
    if (added.draft && body) enumMembers(context, body, added.draft);
    return declared(added);
  }

  if (isNamespace) {
    const added = addStatement(context, statement, node, {
      kind: "namespace",
      name,
      headerEnd: body?.startIndex,
    });
    // `declare module "x"`: lo de dentro se importa como `x`, así que se ve desde fuera (R11).
    if (added.draft && statement.ambient && name?.type === "string") {
      added.draft.exportedByName = true;
    }
    if (added.draft && body) namespace(context, body, added.draft, statement.ambient ?? false);
    return declared(added);
  }
  return [];
}

/**
 * Deja en la cola lo de un `namespace`. Dentro de un `declare`, lo que no dice `export` se exporta
 * igual, salvo que en el mismo cuerpo haya un `export {…}`, `export *` o `export =`: un `export`
 * delante de una declaración no cambia las demás.
 */
function namespace(context: Context, body: SyntaxNode, draft: Draft, declared: boolean): void {
  context.owners.set(body.id, draft);
  if (declared || (draft.parent && context.ambient.has(draft.parent))) {
    context.ambient.add(draft);
    const closed = body.children.some(
      (child) => child.type === "export_statement" && !child.childForFieldName("declaration"),
    );
    if (!closed) context.open.add(draft);
  }
  queue(context, body, draft);
}

/** `declare …`. `declare global` es un `namespace` sin nodo propio. */
function ambient(context: Context, node: SyntaxNode, statement: Statement): Declared[] {
  let current = node;
  let { broken } = statement;
  // En bucle: `declare declare declare …` se anida sin fin y no puede apilar llamadas.
  for (;;) {
    const global = current.children.find((child) => child.type === "global");
    const inner = global
      ? current.children.find((child) => child.type === "statement_block")
      : namedChildren(current).find((child) => child.type !== "decorator");
    if (!inner) return [];
    broken ||= headerBroken(current, inner);
    if (global) {
      context.namespaceBodies.add(inner.id);
      if (broken) return [];
      const { draft } = addStatement(context, statement, statement.outer, {
        kind: "namespace",
        name: global,
        headerEnd: inner.startIndex,
      });
      if (draft) namespace(context, inner, draft, true);
      return [];
    }
    if (inner.type !== "ambient_declaration") {
      return declare(context, inner, { ...statement, broken, ambient: true });
    }
    current = inner;
  }
}

/** `export default 42`: lo que no es función ni clase ni remite a otro nombre. */
export function declareDefault(
  context: Context,
  statement: Statement,
  value: SyntaxNode,
): Draft | null {
  return addStatement(context, statement, value, {
    kind: "constant",
    name: null,
    headerEnd: value.startIndex,
  }).draft;
}

const CLOSERS = new Map([
  [")", "("],
  ["]", "["],
  ["}", "{"],
]);

/** Lleva la cuenta de lo que sigue abierto. Un cierre que no toca se ignora. */
function balance(open: string[], token: string): void {
  if (token === "(" || token === "[" || token === "{") open.push(token);
  else if (token === "${") open.push("{");
  else if (CLOSERS.has(token) && open.at(-1) === CLOSERS.get(token)) open.pop();
}

/** Sentencias que no pueden ser de dentro de una función. */
const MODULE_LEVEL = new Set(["export_statement", "import_statement"]);

/** Por dónde se va en los hijos de un bloque o de un `ERROR`. */
interface Frame {
  children: SyntaxNode[];
  at: number;
  /** Los que tienen roto lo de al lado. */
  broken: ReadonlySet<number> | null;
  /** Solo los signos sueltos de un `ERROR` pueden estar sin cerrar. */
  loose: boolean;
}

/**
 * Las sentencias de un bloque pasan a la cola, también las de dentro de sus `ERROR`: un `namespace`
 * dentro de otro no apila llamadas. Lo que va detrás de un `{`, `(` o `[` sin cerrar puede ser local
 * de una función (R4), y se marca.
 */
export function queue(context: Context, block: SyntaxNode, parent: Draft | null): void {
  const open: string[] = [];
  const frames: Frame[] = [];
  const expand = (node: SyntaxNode) => {
    // Sin nada con nombre dentro ni detrás no hay qué sacar: listar 1 MB de llaves cuesta 1 s.
    if (frames.length === 0 && node.namedChildCount === 0) return;
    const { children } = node;
    if (children.length === 0) return;
    const broken = node.hasError ? contaminated(context.source, children) : null;
    frames.push({ children, at: 0, broken, loose: node.type === "ERROR" });
  };

  expand(block);
  for (let frame = frames.at(-1); frame; frame = frames.at(-1)) {
    const node = frame.children[frame.at] as SyntaxNode;
    frame.at += 1;
    // El marco agotado sale ya: así se sabe si queda algo detrás.
    if (frame.at >= frame.children.length) frames.pop();
    const { type } = node;
    if (type === "ERROR") expand(node);
    else if (!node.isNamed) {
      if (frame.loose && !node.isMissing) balance(open, type);
    } else if (type !== "comment") {
      // Un `export` o un `import` es de primer nivel esté donde esté (R20).
      const hidden = open.length > 0 && !MODULE_LEVEL.has(type);
      context.pending.push({ node, parent, broken: frame.broken?.has(node.id) ?? false, hidden });
    }
  }
}

/** Los nombres que declara un patrón, en orden. */
export function bindings(pattern: SyntaxNode): SyntaxNode[] {
  const found: SyntaxNode[] = [];
  const stack = [pattern];
  for (let node = stack.pop(); node; node = stack.pop()) {
    const { type } = node;
    if (type === "identifier" || type === "shorthand_property_identifier_pattern") {
      found.push(node);
      continue;
    }
    // La clave de `{ a: b }` y el valor por defecto no declaran nada.
    let next: (SyntaxNode | null)[];
    if (type === "pair_pattern") next = [node.childForFieldName("value")];
    else if (type === "assignment_pattern" || type === "object_assignment_pattern") {
      next = [node.childForFieldName("left")];
    } else next = namedChildren(node);
    for (let at = next.length - 1; at >= 0; at -= 1) {
      const child = next[at];
      if (child) stack.push(child);
    }
  }
  return found;
}

/** Lo que dice una declaración de variables antes de su primer nombre: `export const`. */
interface Prefix {
  text: string;
  comment: Comment | null;
}

function variables(context: Context, node: SyntaxNode, statement: Statement): Declared[] {
  const { outer } = statement;
  const declarators = node.children.filter((child) => child.type === "variable_declarator");
  const first = declarators[0];
  if (!first) return [];
  const constant = node.children.some((child) => child.type === "const");
  const flags = node.hasError ? contaminated(context.source, node.children) : null;
  const keyword = node.children.find((child) => child.type !== "comment") ?? node;
  const prefix: Prefix = {
    text: context.line(outer.startIndex, first.startIndex, statement.decorators.map(rangeOf)),
    comment: context.docAt(outer.startIndex, keyword.startIndex, statement.decorators),
  };

  const found: Declared[] = [];
  for (const [index, declarator] of declarators.entries()) {
    const name = declarator.childForFieldName("name");
    if (!name) continue;
    const broken = statement.broken || (flags?.has(declarator.id) ?? false);
    declareVariable(context, statement, {
      declarator,
      name,
      constant,
      broken,
      prefix,
      isFirst: index === 0,
      found,
    });
  }
  return found;
}

interface Declarator {
  declarator: SyntaxNode;
  name: SyntaxNode;
  constant: boolean;
  broken: boolean;
  prefix: Prefix;
  isFirst: boolean;
  found: Declared[];
}

/** El prefijo más lo propio de un nombre, sin pasar de los 1.000 caracteres. */
function joinSignature(prefix: string, own: string): string {
  const full = prefix === "" ? own : `${prefix} ${own}`;
  if (full.length <= 1000) return trimSignature(full);
  return `${withoutHalfPair(full.slice(0, 999))}…`;
}

function declareVariable(context: Context, statement: Statement, input: Declarator): void {
  const { declarator, name, constant, prefix, isFirst, found } = input;
  const { outer, parent } = statement;
  const written = declarator.childForFieldName("value");
  const value = written && unwrap(written);
  const simple = name.type === "identifier";
  const fn = simple && value && isFunction(value) ? value : null;
  const cls = simple && value && isClass(value) ? value : null;
  const body = (fn ?? cls)?.childForFieldName("body") ?? null;

  const broken =
    input.broken ||
    headerBroken(declarator, written) ||
    written?.isError === true ||
    ((fn ?? cls) !== null && headerBroken((fn ?? cls) as SyntaxNode, body));

  const names = simple ? [name] : bindings(name);
  // `const { a } = require("./x")` es como importar `a`.
  const from = !parent && !broken && value ? requiredPath(context.source, value) : null;
  if (from !== null) {
    const known = new Map(requireNames(context.source, name).map((item) => [item.local, item]));
    for (const binding of names) {
      const local = context.text(binding);
      const imported = known.get(local)?.imported ?? null;
      context.imports.set(local, { from, imported, typeOnly: false });
    }
  }
  const source = fn ?? cls;
  // `const A = @x class {}`.
  const decorators = cls ? decoratorsOf(cls) : [];
  const skip = decorators.map(rangeOf);
  const wrapper = written && source ? wrapperOf(written, source) : undefined;
  if (wrapper) skip.push(wrapper);
  let headerEnd = body?.startIndex;
  if (fn) headerEnd = headerEndOf(fn, body);
  else if (!cls) headerEnd = written?.startIndex;
  let signature: string | undefined;
  let kind: SymbolKind = constant ? "constant" : "variable";
  if (fn) kind = "function";
  else if (cls) kind = "class";

  for (const [index, binding] of names.entries()) {
    const text = context.text(binding);
    found.push({ name: text, draft: null });
    const entry = found[found.length - 1] as Declared;
    if (broken || !context.hasRoom(parent)) continue;

    // Una sola vez por declarador: con un patrón lo comparten miles de nombres.
    signature ??= joinSignature(
      prefix.text,
      context.line(declarator.startIndex, headerEnd ?? context.endOf(declarator), skip),
    );
    let comment: Comment | null = null;
    if (isFirst && index === 0 && prefix.comment) comment = prefix.comment;
    else if (simple) comment = context.docAt(declarator.startIndex);
    else comment = context.docAt(binding.startIndex);

    const symbol: SymbolInput = {
      parent,
      member: null,
      exportKeyword: statement.exportKeyword,
      kind,
      name: text,
      nameSpan: nameSpanOf(binding),
      span: context.spanOf(outer),
      modifiers: fn ? modifiersOf(fn) : [],
      decorators: decorators.map((decorator) => context.text(decorator)),
      signature,
      typeParameters: source ? typeParameters(context, source) : [],
      callable: fn ? callableOf(context, fn) : null,
      valueType: simple && !source ? typeText(context, declarator.childForFieldName("type")) : null,
      hash: {
        range: context.rangeOf(declarator),
        prefix: `${prefix.text} `,
        shared: names.length > 1,
      },
      doc: null,
    };
    entry.draft = context.add(symbol, comment);
    // El `@type` de un desestructurado es el del objeto entero, no el de cada nombre.
    if (!simple) entry.draft.valueType = null;
    if (source) context.owners.set(source.id, entry.draft);
    if (cls && body) classMembers(context, body, entry.draft);
  }
}
