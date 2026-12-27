// Parámetros, tipos y modificadores, siempre como texto del código, sin sus comentarios (R9).
import type { CallableInfo, Modifier, Parameter, TypeText } from "../../model/project";
import type { Context } from "./context";
import { hasToken, namedChildren, type SyntaxNode, uncommented } from "./source";

const text = ({ source, comments }: Context, node: SyntaxNode) =>
  uncommented(source, node, comments);

/** El tipo que sigue a los dos puntos. */
export function typeText(context: Context, annotation: SyntaxNode | null): TypeText | null {
  const type = annotation && namedChildren(annotation)[0];
  return type ? { text: text(context, type) } : null;
}

export function typeParameters(context: Context, node: SyntaxNode): string[] {
  const list = node.childForFieldName("type_parameters");
  return list ? namedChildren(list).map((parameter) => text(context, parameter)) : [];
}

/** Los nodos de cada parámetro: `x => x` no lleva paréntesis. */
export function parameterNodes(node: SyntaxNode): SyntaxNode[] {
  const single = node.childForFieldName("parameter");
  if (single) return [single];
  const list = node.childForFieldName("parameters");
  return list ? namedChildren(list) : [];
}

function parameter(context: Context, node: SyntaxNode): Parameter {
  let pattern = node;
  let value: SyntaxNode | null = null;
  let annotation: SyntaxNode | null = null;
  let optional = false;
  if (node.type === "required_parameter" || node.type === "optional_parameter") {
    pattern = node.childForFieldName("pattern") ?? node;
    value = node.childForFieldName("value");
    annotation = node.childForFieldName("type");
    optional = node.type === "optional_parameter";
  } else if (node.type === "assignment_pattern") {
    pattern = node.childForFieldName("left") ?? node;
    value = node.childForFieldName("right");
  }
  const rest = pattern.type === "rest_pattern";
  if (rest) pattern = namedChildren(pattern)[0] ?? pattern;
  return {
    name: text(context, pattern),
    type: typeText(context, annotation),
    optional: optional || value !== null,
    rest,
    defaultValue: value ? text(context, value) : null,
  };
}

/** Las líneas van por el nodo de la función. La complejidad y lo que lanza los suma `usage.ts`. */
export function callableOf(context: Context, node: SyntaxNode): CallableInfo {
  // Una firma de construcción lleva su tipo en `type`.
  const returns = node.childForFieldName("return_type") ?? node.childForFieldName("type");
  return {
    parameters: parameterNodes(node).map((child) => parameter(context, child)),
    returnType: typeText(context, returns),
    throws: [],
    complexity: 1,
    lineCount: node.endPosition.row - node.startPosition.row + 1,
  };
}

const MODIFIER_TOKENS: Record<string, Modifier> = {
  static: "static",
  abstract: "abstract",
  async: "async",
  readonly: "readonly",
  "*": "generator",
  override_modifier: "override",
};

/** En el orden en que están escritos. */
export function modifiersOf(node: SyntaxNode): Modifier[] {
  const found: Modifier[] = [];
  for (const child of node.children) {
    // `Object.hasOwn`: el tipo de un nodo anónimo es el texto del código.
    if (!Object.hasOwn(MODIFIER_TOKENS, child.type)) continue;
    found.push(MODIFIER_TOKENS[child.type] as Modifier);
  }
  return found;
}

export const isAccessor = (node: SyntaxNode): boolean =>
  hasToken(node, "get") || hasToken(node, "set");
