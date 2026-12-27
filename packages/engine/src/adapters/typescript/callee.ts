// A quién llama una llamada, un `new` o un `extends`: su nombre y su receptor (R6 de la 1.4).
import type { RawReference } from "../types";
import { type SyntaxNode, unwrap } from "./source";

export interface Callee {
  name: string;
  receiver: RawReference["receiver"];
  /** El primer nombre: `a` en `f` de `a.b.f()`. `null` si no empieza por un nombre. */
  root: string | null;
  /** El nodo del nombre: es la posición de la referencia. */
  node: SyntaxNode;
}

const NAMES = new Set([
  "identifier",
  "type_identifier",
  "property_identifier",
  // `{ handler }` es `handler`.
  "shorthand_property_identifier",
]);
const EXPRESSION = { receiver: { kind: "expression" }, root: null } as const;

/** Si `this` y `super` son los de una clase. Dentro de una `function` o de un objeto, ninguno. */
export interface ClassWords {
  this: boolean;
  super: boolean;
}

/** `null` si no se llama por un nombre: `a[0]()`, `(() => 1)()`. */
export function calleeOf(source: string, written: SyntaxNode, inClass: ClassWords): Callee | null {
  const text = (node: SyntaxNode) => source.slice(node.startIndex, node.endIndex);
  const node = unwrap(written);
  if (NAMES.has(node.type)) {
    const name = text(node);
    return { name, receiver: { kind: "none" }, root: name, node };
  }
  if (node.type === "generic_type") {
    const name = node.childForFieldName("name");
    return name && calleeOf(source, name, inClass);
  }
  // Los tipos con puntos son otro nodo: `implements a.B`.
  const isType = node.type === "nested_type_identifier";
  if (!isType && node.type !== "member_expression") return null;
  const last = node.childForFieldName(isType ? "name" : "property");
  const object = node.childForFieldName(isType ? "module" : "object");
  if (!last || !object) return null;
  const name = text(last);

  const path: string[] = [];
  // En bucle: un receptor puede tener miles de tramos.
  for (let current: SyntaxNode | null = object; current; ) {
    current = unwrap(current);
    const { type } = current;
    // En JSX, `this` es un identificador más.
    const word = type === "identifier" || type === "this" || type === "super" ? text(current) : "";
    if (word === "this" || word === "super") {
      if (!inClass[word] || path.length > 0) break;
      return {
        name,
        receiver: { kind: word === "this" ? "self" : "super" },
        root: null,
        node: last,
      };
    }
    if (word !== "") {
      path.push(word);
      const receiver = { kind: "name", name: path.reverse().join(".") } as const;
      return { name, receiver, root: word, node: last };
    }
    if (type !== "member_expression" && type !== "nested_identifier") break;
    const property = current.childForFieldName("property");
    if (!property) break;
    path.push(text(property));
    current = current.childForFieldName("object");
  }
  return { ...EXPRESSION, name, node: last };
}
