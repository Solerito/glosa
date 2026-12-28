// Parámetros, decoradores y modificadores, siempre como texto del código; los tipos y los valores,
// sin sus comentarios.
import type { Modifier, Parameter, TypeText } from "../../model/project";
import { firstChildOf, namedChildren, type SyntaxNode } from "../shared/source";
import type { Context } from "./context";

const slice = (source: string, node: SyntaxNode) => source.slice(node.startIndex, node.endIndex);

export const typeText = (context: Context, node: SyntaxNode | null): TypeText | null =>
  node ? { text: context.written(node) } : null;

export function typeParameters(context: Context, node: SyntaxNode): string[] {
  const list = node.childForFieldName("type_parameters");
  return list ? namedChildren(list).map((parameter) => context.written(parameter)) : [];
}

const SPLATS = new Set(["list_splat_pattern", "dictionary_splat_pattern"]);
const SEPARATORS = new Set(["keyword_separator", "positional_separator"]);

function parameter(context: Context, node: SyntaxNode): Parameter {
  let pattern = node;
  let type: SyntaxNode | null = null;
  let value: SyntaxNode | null = null;
  if (node.type === "typed_parameter") {
    pattern = firstChildOf(node) ?? node;
    type = node.childForFieldName("type");
  } else if (node.type === "default_parameter" || node.type === "typed_default_parameter") {
    pattern = node.childForFieldName("name") ?? node;
    type = node.childForFieldName("type");
    value = node.childForFieldName("value");
  }
  const rest = SPLATS.has(pattern.type);
  if (rest) pattern = firstChildOf(pattern) ?? pattern;
  return {
    name: context.text(pattern),
    type: typeText(context, type),
    optional: value !== null,
    rest,
    defaultValue: value ? context.written(value) : null,
  };
}

/** Los separadores `/` y `*` no son parámetros. */
export function parametersOf(context: Context, list: SyntaxNode | null): Parameter[] {
  if (!list) return [];
  return namedChildren(list)
    .filter((node) => !SEPARATORS.has(node.type))
    .map((node) => parameter(context, node));
}

export interface Decorator {
  /** Como está escrito, sin `@`. */
  text: string;
  /** El último tramo de su nombre: `abc.abstractmethod` y `abstractmethod` son lo mismo. */
  name: string;
  /** `x.setter`: lleva algo delante. */
  isDotted: boolean;
}

export function decoratorOf(source: string, node: SyntaxNode): Decorator {
  const expression = namedChildren(node)[0];
  if (!expression) return { text: "", name: "", isDotted: false };
  let named: SyntaxNode | null = expression;
  while (named?.type === "call") named = named.childForFieldName("function");
  const last = named?.type === "attribute" ? named.childForFieldName("attribute") : named;
  return {
    text: slice(source, expression),
    name: last?.type === "identifier" ? slice(source, last) : "",
    isDotted: named?.type === "attribute",
  };
}

const MODIFIERS: ReadonlyMap<string, readonly Modifier[]> = new Map([
  ["staticmethod", ["static"]],
  ["classmethod", ["static"]],
  ["abstractmethod", ["abstract"]],
  ["abstractproperty", ["abstract"]],
  ["abstractstaticmethod", ["static", "abstract"]],
  ["abstractclassmethod", ["static", "abstract"]],
  ["final", ["sealed"]],
  ["override", ["override"]],
]);

/** En el orden en que están escritos, y sin repetir. */
export function modifiersOf(decorators: readonly Decorator[]): Modifier[] {
  return [...new Set(decorators.flatMap(({ name }) => MODIFIERS.get(name) ?? []))];
}
