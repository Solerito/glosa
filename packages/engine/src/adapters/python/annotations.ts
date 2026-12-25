// De qué tipo dice el código que es algo (R9 de la 3.2): solo lo escrito, y con una sola opción.
// Nada es recursivo: una unión o unos corchetes pueden anidarse miles de veces.
import { firstChildOf, namedChildren, type SyntaxNode } from "../shared/source";
import { isBuiltinType } from "./builtins";
import { literalValue } from "./docstring";

/** El nombre del tipo, con puntos; `NONE` si es `None`, y `null` si no se sabe. */
export type TypeName = string | null;
export const NONE = "None";

/** Ramas de una unión y capas de corchetes que se miran. */
const MAX_PARTS = 20;
/** Tramos de `a.b.c` y largo de un nombre: más no es un tipo. */
const MAX_MEMBERS = 16;
const MAX_NAME = 500;
/** Un texto más largo no es una anotación. */
const MAX_WRITTEN = 200;

/** Dicen que puede ser cualquier cosa. */
const ANYTHING = new Set(["Any", "object"]);
/** Envuelven un tipo sin cambiarlo: se mira lo primero que llevan. */
const WRAPPERS = new Set([
  "Annotated",
  "ClassVar",
  "Final",
  "Required",
  "NotRequired",
  "Type",
  "type",
]);

/** Los tramos de `a`, o de `a.b.c`; `null` si es otra cosa o es demasiado largo. */
export function chainOf(source: string, node: SyntaxNode): string[] | null {
  const parts: string[] = [];
  let at: SyntaxNode | null = node;
  let length = 0;
  while (at && at.type === "attribute") {
    const name: SyntaxNode | null = at.childForFieldName("attribute");
    if (!name || parts.length >= MAX_MEMBERS) return null;
    parts.push(source.slice(name.startIndex, name.endIndex));
    length += name.endIndex - name.startIndex + 1;
    at = at.childForFieldName("object");
  }
  if (at?.type !== "identifier") return null;
  if (length + at.endIndex - at.startIndex > MAX_NAME) return null;
  parts.push(source.slice(at.startIndex, at.endIndex));
  return parts.reverse();
}

const lastOf = (name: string) => name.slice(name.lastIndexOf(".") + 1);

const NAME = /^[\p{L}_][\p{L}\p{N}_.]*$/u;

/** Una anotación escrita como texto: `"Repo"`, `"Repo | None"`, `"Optional[Repo]"`. */
function fromText(written: string): TypeName {
  let text = written.trim();
  if (text.length > MAX_WRITTEN) return null;
  for (let layer = 0; layer < MAX_PARTS; layer += 1) {
    const branches = text.split("|").map((part) => part.trim());
    const others = branches.filter((part) => part !== NONE);
    if (others.length === 0) return NONE;
    const [only = ""] = others;
    if (others.length > 1) return null;
    const bracket = only.indexOf("[");
    const head = (bracket < 0 ? only : only.slice(0, bracket)).trim();
    if (!NAME.test(head)) return null;
    const last = lastOf(head);
    if (bracket >= 0 && (last === "Optional" || last === "Union" || WRAPPERS.has(last))) {
      const inner = only.slice(bracket + 1, only.lastIndexOf("]"));
      // Con comas, `Union` tiene varias ramas; en `Annotated` solo vale la primera.
      const comma = inner.indexOf(",");
      if (last === "Union" && comma >= 0) {
        text = inner.split(",").join("|");
      } else text = comma < 0 ? inner : inner.slice(0, comma);
      continue;
    }
    return ANYTHING.has(last) || last === "Self" ? null : head;
  }
  return null;
}

/** Lo que va entre los corchetes de `x[a, b]`. */
function argumentsOf(node: SyntaxNode): SyntaxNode[] {
  if (node.type === "subscript") return node.childrenForFieldName("subscript");
  const list = node.namedChildren.find((child) => child.type === "type_parameter");
  return list ? namedChildren(list) : [];
}

export function typeOfAnnotation(source: string, written: SyntaxNode): TypeName {
  const pending: SyntaxNode[] = [written];
  const found = new Set<string>();
  let looked = 0;
  for (let node = pending.pop(); node; node = pending.pop()) {
    looked += 1;
    if (looked > MAX_PARTS) return null;
    const { type } = node;
    if (type === "type" || type === "parenthesized_expression") {
      const inner = firstChildOf(node);
      if (!inner) return null;
      pending.push(inner);
    } else if (type === "none") found.add(NONE);
    else if (type === "string") {
      const value = literalValue(source, node);
      const name = value === null ? null : fromText(value);
      if (name === null) return null;
      found.add(name);
    } else if (type === "binary_operator" || type === "union_type") {
      const sides = namedChildren(node);
      const isUnion = type === "union_type" || node.children.some((child) => child.type === "|");
      if (!isUnion || sides.length !== 2) return null;
      pending.push(...sides);
    } else if (type === "generic_type" || type === "subscript") {
      const head =
        type === "subscript" ? node.childForFieldName("value") : (firstChildOf(node) ?? null);
      const chain = head && chainOf(source, head);
      if (!chain) return null;
      const last = chain.at(-1) as string;
      const items = argumentsOf(node);
      if (last === "Union") pending.push(...items);
      else if (last === "Optional" || WRAPPERS.has(last)) {
        const [first] = items;
        if (!first) return null;
        pending.push(first);
      } else found.add(chain.join("."));
    } else {
      const chain = chainOf(source, node);
      if (!chain) return null;
      const last = chain.at(-1) as string;
      if (ANYTHING.has(last) || last === "Self") return null;
      found.add(chain.join("."));
    }
  }
  found.delete(NONE);
  if (found.size === 0) return NONE;
  const [only = null] = found;
  return found.size === 1 ? only : null;
}

const LITERALS: ReadonlyMap<string, string> = new Map([
  ["list", "list"],
  ["list_comprehension", "list"],
  ["dictionary", "dict"],
  ["dictionary_comprehension", "dict"],
  ["set", "set"],
  ["set_comprehension", "set"],
  ["tuple", "tuple"],
  ["expression_list", "tuple"],
  ["string", "str"],
  ["concatenated_string", "str"],
  ["integer", "int"],
  ["float", "float"],
  ["true", "bool"],
  ["false", "bool"],
]);

/** De un literal, su tipo integrado; si no lo es, `null`. */
export const literalType = (node: SyntaxNode): TypeName => LITERALS.get(node.type) ?? null;

/** ¿Por el nombre, es una clase? `Repo`, `_Repo`, `HTTPClient`. */
function looksLikeClass(name: string): boolean {
  let at = 0;
  while (name[at] === "_") at += 1;
  const initial = name.charAt(at);
  return initial !== initial.toLowerCase();
}

/** Lo que crea `Repo(…)` o `modulo.Repo(…)`; `null` si la llamada puede devolver cualquier cosa. */
export function typeOfCall(source: string, call: SyntaxNode): TypeName {
  const written = call.childForFieldName("function");
  const chain = written && chainOf(source, written);
  if (!chain) return null;
  const last = chain.at(-1) as string;
  const isType = looksLikeClass(last) || (chain.length === 1 && isBuiltinType(last));
  return isType ? chain.join(".") : null;
}

/** El tipo de un valor que se asigna. */
export function typeOfValue(source: string, value: SyntaxNode): TypeName {
  let node: SyntaxNode | null = value;
  while (node?.type === "parenthesized_expression") node = firstChildOf(node);
  if (!node) return null;
  if (node.type === "none") return NONE;
  return node.type === "call" ? typeOfCall(source, node) : literalType(node);
}
