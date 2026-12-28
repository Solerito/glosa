// Parámetros, atributos, modificadores y visibilidad, siempre como texto del código.
import type { Modifier, Parameter, SymbolKind, Visibility } from "../../model/project";
import { namedChildren, type SyntaxNode } from "../shared/source";
import type { Context } from "./context";

/** Lo que la gramática cuelga de cualquier sitio. */
export const isExtra = (node: SyntaxNode): boolean =>
  node.type === "comment" ||
  node.type === "documentation_comment" ||
  node.type === "#" ||
  node.type.startsWith("preproc_");

/** Con lo que empieza lo que ya no es la cabecera de una declaración. */
const BODIES: ReadonlySet<string> = new Set([
  "declaration_list",
  "enum_member_declaration_list",
  "extension_body",
  "block",
  "arrow_expression_clause",
  "accessor_list",
  "constructor_initializer",
  ";",
  "=",
]);

export interface Head {
  children: SyntaxNode[];
  /** Dónde empieza y acaba lo que se enseña como firma. */
  start: number;
  end: number;
  attributes: SyntaxNode[];
  modifiers: string[];
  /** Con un error en la cabecera no sale: podría ser otra cosa (R20 de la 1.3). */
  isBroken: boolean;
}

export function headOf(context: Context, node: SyntaxNode): Head {
  const children = node.children.filter((child) => !isExtra(child));
  const attributes: SyntaxNode[] = [];
  const modifiers: string[] = [];
  let start: number | null = null;
  let end = node.endIndex;
  let isBroken = node.isError;
  for (const child of children) {
    if (BODIES.has(child.type)) {
      end = child.startIndex;
      break;
    }
    isBroken ||= child.isError || child.isMissing || child.hasError;
    if (child.type === "attribute_list") attributes.push(child);
    else {
      start ??= child.startIndex;
      if (child.type === "modifier") modifiers.push(context.text(child));
    }
  }
  return { children, start: start ?? node.startIndex, end, attributes, modifiers, isBroken };
}

/** Uno por atributo, aunque compartan corchetes; los dirigidos a otra cosa, con su destino. */
export function decoratorsOf(context: Context, lists: readonly SyntaxNode[]): string[] {
  const found: string[] = [];
  for (const list of lists) {
    let prefix = "";
    // El destino va el primero.
    for (const child of list.namedChildren) {
      if (child.type === "attribute_target_specifier") prefix = `${context.text(child)} `;
      else if (child.type === "attribute") found.push(prefix + context.text(child));
    }
  }
  return found;
}

export interface Param {
  parameter: Parameter;
  name: SyntaxNode;
  /** Sin los atributos, desde sus modificadores. */
  typeStart: number;
  type: SyntaxNode;
  attributes: SyntaxNode[];
  /** El nodo entero, con sus atributos. */
  start: number;
  end: number;
}

export const bare = (name: string): string => (name.startsWith("@") ? name.slice(1) : name);

function param(
  context: Context,
  name: SyntaxNode,
  type: SyntaxNode,
  found: Omit<Param, "parameter" | "name" | "type">,
  value: SyntaxNode | null,
  rest: boolean,
): Param {
  return {
    ...found,
    name,
    type,
    parameter: {
      name: bare(context.text(name)),
      type: { text: context.written(found.typeStart, type.endIndex) },
      optional: value !== null,
      rest,
      defaultValue: value ? context.written(value.startIndex, value.endIndex) : null,
    },
  };
}

function single(context: Context, node: SyntaxNode): Param | null {
  const name = node.childForFieldName("name");
  const type = node.childForFieldName("type");
  if (!name || !type) return null;
  const attributes: SyntaxNode[] = [];
  let typeStart: number | null = null;
  let value: SyntaxNode | null = null;
  let isDefault = false;
  for (const child of node.children) {
    if (isExtra(child)) continue;
    if (child.type === "attribute_list") attributes.push(child);
    else typeStart ??= child.startIndex;
    if (child.type === "=") isDefault = true;
    else if (isDefault) value ??= child;
  }
  const found = {
    typeStart: typeStart ?? type.startIndex,
    attributes,
    start: node.startIndex,
    end: node.endIndex,
  };
  return param(context, name, type, found, value, false);
}

/** De una lista, también el `params`, que la gramática no envuelve en un parámetro. */
export function parametersOf(context: Context, list: SyntaxNode | null): Param[] {
  if (!list) return [];
  const found: Param[] = [];
  let attributes: SyntaxNode[] = [];
  let params: SyntaxNode | null = null;
  let type: SyntaxNode | null = null;
  for (const child of list.children) {
    if (isExtra(child)) continue;
    if (child.type === "parameter") {
      const one = single(context, child);
      if (one) found.push(one);
      attributes = [];
    } else if (child.type === "attribute_list") attributes.push(child);
    else if (child.type === "params") params = child;
    else if (params && child.isNamed) {
      if (!type) type = child;
      else {
        const start = attributes[0]?.startIndex ?? params.startIndex;
        const rest = { typeStart: type.startIndex, attributes, start, end: child.endIndex };
        found.push(param(context, child, type, rest, null, true));
        params = null;
        type = null;
        attributes = [];
      }
    }
  }
  return found;
}

export const childOf = (node: SyntaxNode, type: string): SyntaxNode | null =>
  node.namedChildren.find((child) => child.type === type) ?? null;

export function typeParametersOf(context: Context, node: SyntaxNode): string[] {
  const list = childOf(node, "type_parameter_list");
  if (!list) return [];
  return namedChildren(list)
    .filter((child) => child.type === "type_parameter")
    .map((child) => context.line(child.startIndex, child.endIndex));
}

const MODIFIERS: ReadonlySet<string> = new Set<Modifier>([
  "static",
  "abstract",
  "async",
  "readonly",
  "override",
  "sealed",
  "virtual",
  "partial",
]);

/** En el orden en que están escritos, y sin repetir. */
export const modifiersOf = (written: readonly string[]): Modifier[] => [
  ...new Set(written.filter((word): word is Modifier => MODIFIERS.has(word))),
];

/** La escrita y, sin ella, la que le toca por dónde está (R10). */
export function visibilityOf(written: readonly string[], parent: SymbolKind | null): Visibility {
  const has = (word: string) => written.includes(word);
  if (has("protected")) return has("private") ? "private" : "protected";
  if (has("public")) return "public";
  if (has("internal")) return "internal";
  if (has("private") || has("file")) return "private";
  if (parent === null) return "internal";
  return parent === "interface" || parent === "enum" ? "public" : "private";
}
