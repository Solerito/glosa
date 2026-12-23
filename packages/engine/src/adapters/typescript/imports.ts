// Qué importa un archivo y con qué nombres (R1 a R3 de la 1.4).
import {
  hasToken,
  literalText,
  namedChildren,
  nameSpanOf,
  type SyntaxNode,
  unwrap,
} from "./source";

export interface ImportedName {
  imported: string;
  local: string;
  typeOnly: boolean;
}

export interface ImportClause {
  specifier: string;
  /** Todo lo que trae es de tipo. */
  typeOnly: boolean;
  names: ImportedName[];
}

const text = (source: string, node: SyntaxNode) => source.slice(node.startIndex, node.endIndex);

const nameText = (source: string, node: SyntaxNode) => {
  const { startOffset, endOffset } = nameSpanOf(node);
  return source.slice(startOffset, endOffset);
};

function clause(specifier: string, typeOnly: boolean, names: ImportedName[]): ImportClause {
  const all = typeOnly || (names.length > 0 && names.every((name) => name.typeOnly));
  return { specifier, typeOnly: all, names };
}

/** `{ a as b, type C }`, de un `import` o de un `export`. */
function specifiers(source: string, list: SyntaxNode, typeOnly: boolean): ImportedName[] {
  const names: ImportedName[] = [];
  for (const specifier of namedChildren(list)) {
    const name = specifier.childForFieldName("name");
    if (!name) continue;
    const alias = specifier.childForFieldName("alias") ?? name;
    names.push({
      imported: nameText(source, name),
      local: nameText(source, alias),
      typeOnly: typeOnly || hasToken(specifier, "type"),
    });
  }
  return names;
}

/** Un `import`, también `import a = require("…")`. */
export function importClause(source: string, node: SyntaxNode): ImportClause | null {
  const required = node.children.find((child) => child.type === "import_require_clause");
  const path = (required ?? node).childForFieldName("source");
  if (!path) return null;
  const specifier = nameText(source, path);
  const typeOnly = hasToken(node, "type") || hasToken(node, "typeof");
  let names: ImportedName[] = [];
  const add = (imported: string, local: SyntaxNode | undefined) => {
    if (local) names.push({ imported, local: text(source, local), typeOnly });
  };

  if (required) add("*", namedChildren(required)[0]);
  const list = node.children.find((child) => child.type === "import_clause");
  for (const part of list ? namedChildren(list) : []) {
    if (part.type === "identifier") add("default", part);
    else if (part.type === "namespace_import") add("*", namedChildren(part)[0]);
    else names = names.concat(specifiers(source, part, typeOnly));
  }
  return clause(specifier, typeOnly, names);
}

/** `export … from "…"`. `null` si no lleva `from`. */
export function reexportClause(source: string, node: SyntaxNode): ImportClause | null {
  const path = node.childForFieldName("source");
  if (!path) return null;
  const specifier = nameText(source, path);
  const { children } = node;
  // La gramática lee como un error el `type` de `export type * from`.
  const typeOnly = children.some(
    (child) => child.type === "type" || (child.isError && text(source, child) === "type"),
  );
  const list = children.find((child) => child.type === "export_clause");
  if (list) return clause(specifier, typeOnly, specifiers(source, list, typeOnly));
  const namespaced = children.find((child) => child.type === "namespace_export");
  const alias = namespaced && namedChildren(namespaced)[0];
  const local = alias ? nameText(source, alias) : "*";
  return clause(specifier, typeOnly, [{ imported: "*", local, typeOnly }]);
}

/**
 * Los nombres de `const a = require("…")` y de `const { b: c } = require("…")`. Lo que está más
 * adentro de un patrón no es un nombre del módulo, y el resto, `...r`, no es ninguno.
 */
export function requireNames(source: string, name: SyntaxNode): ImportedName[] {
  if (name.type === "identifier") {
    return [{ imported: "*", local: text(source, name), typeOnly: false }];
  }
  if (name.type !== "object_pattern") return [];
  const names: ImportedName[] = [];
  for (const child of namedChildren(name)) {
    let key: SyntaxNode | null = child;
    let local: SyntaxNode | null = child;
    if (child.type === "pair_pattern") {
      key = child.childForFieldName("key");
      local = child.childForFieldName("value");
    } else if (child.type === "object_assignment_pattern") key = null;
    if (local?.type === "assignment_pattern" || local?.type === "object_assignment_pattern") {
      local = local.childForFieldName("left");
    }
    key ??= local;
    if (!key || !local || key.type === "computed_property_name") continue;
    if (local.type !== "identifier" && local.type !== "shorthand_property_identifier_pattern") {
      continue;
    }
    names.push({ imported: nameText(source, key), local: text(source, local), typeOnly: false });
  }
  return names;
}

/** El texto fijo de `require("…")` o de `import("…")`. `import` admite más argumentos. */
export function callPath(source: string, call: SyntaxNode, single: boolean): string | null {
  const list = call.childForFieldName("arguments");
  if (list?.type !== "arguments") return null;
  const [argument, second] = namedChildren(list);
  if (!argument || (single && second)) return null;
  return literalText(source, argument);
}

/** La ruta, si el nodo es `require("…")` con un texto fijo. */
export function requiredPath(source: string, node: SyntaxNode): string | null {
  if (node.type !== "call_expression") return null;
  const callee = node.childForFieldName("function");
  if (!callee || text(source, callee) !== "require") return null;
  return callPath(source, node, true);
}

/** El nodo `require("…")` que hay detrás de los paréntesis y los `as` de un valor. */
export function requireCall(
  source: string,
  written: SyntaxNode | null,
): { node: SyntaxNode; path: string } | null {
  const node = written && unwrap(written);
  const path = node && requiredPath(source, node);
  return node && path !== null ? { node, path } : null;
}
