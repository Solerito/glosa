// Lo que se lee de un nodo de C#: nombres de tipo, argumentos y cadenas.

import { namedChildren, type SyntaxNode } from "../shared/source";
import type { TypeRef } from "../types";
import { bare, isExtra } from "./callable";

/** Un nombre más largo no se busca: repetido, llenaría la memoria y las claves de los `Map`. */
export const MAX_NAME = 500;
/** Tramos de un nombre con puntos o de una cadena de miembros. */
export const MAX_PARTS = 64;

export const childrenOf = (node: SyntaxNode): SyntaxNode[] =>
  namedChildren(node).filter((child) => !isExtra(child));

export const textOf = (source: string, node: SyntaxNode): string =>
  source.slice(node.startIndex, node.endIndex);

/** Un identificador, sin su `@`; `null` si es demasiado largo. */
export function nameOf(source: string, node: SyntaxNode): string | null {
  if (node.endIndex - node.startIndex > MAX_NAME) return null;
  return bare(textOf(source, node));
}

/** El nombre de `F` o `F<T>`, y cuántos argumentos genéricos lleva. */
export function simpleName(source: string, node: SyntaxNode): TypeRef | null {
  if (node.type === "identifier") {
    const name = nameOf(source, node);
    return name === null ? null : { name, arity: 0 };
  }
  if (node.type !== "generic_name") return null;
  const parts = childrenOf(node);
  const first = parts.find((child) => child.type === "identifier");
  const list = parts.find((child) => child.type === "type_argument_list");
  const name = first ? nameOf(source, first) : null;
  if (name === null) return null;
  return { name, arity: Math.max(list ? childrenOf(list).length : 0, 1) };
}

/** `A.B.C<T>` entero; `null` si no es el nombre de un tipo escrito. */
export function typeRefOf(source: string, written: SyntaxNode | null): TypeRef | null {
  let node = written;
  while (node?.type === "nullable_type" || node?.type === "ref_type") {
    node = node.childForFieldName("type");
  }
  if (!node) return null;
  const parts: string[] = [];
  let arity: number | null = null;
  for (let at: SyntaxNode | null = node; at; ) {
    if (parts.length >= MAX_PARTS) return null;
    if (at.type === "qualified_name") {
      const last = at.childForFieldName("name");
      const simple = last ? simpleName(source, last) : null;
      if (!simple) return null;
      parts.push(simple.name);
      arity ??= simple.arity;
      at = at.childForFieldName("qualifier");
    } else if (at.type === "alias_qualified_name") {
      const [alias, last] = childrenOf(at);
      const simple = last ? simpleName(source, last) : null;
      if (!alias || !simple || textOf(source, alias) !== "global") return null;
      parts.push(simple.name);
      arity ??= simple.arity;
      parts.push("global::");
      at = null;
    } else {
      const simple = simpleName(source, at);
      if (!simple) return null;
      parts.push(simple.name);
      arity ??= simple.arity;
      at = null;
    }
  }
  parts.reverse();
  const isGlobal = parts[0] === "global::";
  const name = isGlobal ? `global::${parts.slice(1).join(".")}` : parts.join(".");
  if (name === "dynamic" || name === "var" || name.length > MAX_NAME * 2) return null;
  return { name, arity: arity ?? 0 };
}

/** Los argumentos de una lista, sin los comentarios. */
export const argumentsOf = (list: SyntaxNode | null): SyntaxNode[] =>
  list ? childrenOf(list).filter((child) => child.type === "argument") : [];

/** El valor de un argumento, sin su `nombre:`. */
export const valueNodeOf = (argument: SyntaxNode): SyntaxNode | null =>
  childrenOf(argument).at(-1) ?? null;

/** Sin paréntesis ni `!`. */
export function unwrap(node: SyntaxNode | null): SyntaxNode | null {
  let at = node;
  while (at?.type === "parenthesized_expression" || at?.type === "postfix_unary_expression") {
    at = childrenOf(at)[0] ?? null;
  }
  return at;
}
