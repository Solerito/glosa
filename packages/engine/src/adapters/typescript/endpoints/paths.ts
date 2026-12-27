// Cómo se lee una ruta de una expresión de JavaScript (R6 y R7 de la 1.5). Juntarla y normalizarla
// es común.
import {
  type Chunk,
  codeOf,
  pathOf as joinPath,
  MAX_PATH,
  type Part,
  type PathValue,
} from "../../shared/route-path";
import { literalText, namedChildren, type SyntaxNode, unwrap } from "../source";

export {
  type Chunk,
  codeOf,
  MAX_PATH,
  type Part,
  type PathValue,
  Texts,
} from "../../shared/route-path";

/** Nodos que se miran de una expresión: una concatenación puede tener cientos de miles. */
const MAX_NODES = 100;

/**
 * Los trozos de una expresión: textos, plantillas y sumas. `ask` apunta el nombre para saber después
 * qué es, y da la clave con la que se busca. En bucle: una suma se anida sin fin.
 */
export function partsOf(
  source: string,
  written: SyntaxNode,
  ask: (name: string) => number,
): Part[] {
  const parts: Part[] = [];
  const pending: (SyntaxNode | string)[] = [written];
  let looked = 0;
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    looked += 1;
    if (looked > MAX_NODES) return [{ kind: "code", code: codeOf(source, written) }];
    if (typeof next === "string") {
      parts.push({ kind: "text", text: next });
      continue;
    }
    const node = unwrap(next);
    const fixed = literalText(source, node);
    if (fixed !== null) parts.push({ kind: "text", text: fixed.slice(0, MAX_PATH + 1) });
    else if (node.type === "template_string") templateParts(source, node, pending);
    else if (node.type === "identifier" || node.type === "shorthand_property_identifier") {
      const name = source.slice(node.startIndex, node.endIndex);
      parts.push({ kind: "name", name, key: ask(name), code: codeOf(source, node) });
    } else if (node.type === "binary_expression") {
      const left = node.childForFieldName("left");
      const right = node.childForFieldName("right");
      const plus = node.childForFieldName("operator")?.type === "+";
      if (plus && left && right) pending.push(right, left);
      else parts.push({ kind: "code", code: codeOf(source, node) });
    } else parts.push({ kind: "code", code: codeOf(source, node) });
  }
  return parts;
}

/** Al revés, que es como se sacan de la pila. */
function templateParts(source: string, node: SyntaxNode, pending: (SyntaxNode | string)[]): void {
  const found: (SyntaxNode | string)[] = [];
  let at = node.startIndex + 1;
  for (const child of node.namedChildren) {
    if (child.type !== "template_substitution") continue;
    found.push(source.slice(at, Math.min(child.startIndex, at + MAX_PATH + 1)));
    const [inner] = namedChildren(child);
    if (inner) found.push(inner);
    at = child.endIndex;
    if (found.length > MAX_NODES) break;
  }
  found.push(source.slice(at, Math.max(at, Math.min(node.endIndex - 1, at + MAX_PATH + 1))));
  for (let i = found.length - 1; i >= 0; i -= 1) pending.push(found[i] as SyntaxNode | string);
}

/** `/users/:id(\\d+)` es `/users/:id`. Los paréntesis pueden ir anidados. */
function withoutPatterns(text: string): string {
  if (!text.includes("(")) return text;
  let out = "";
  let from = 0;
  const param = /:[\p{L}\p{N}_$]+\(/gu;
  for (let found = param.exec(text); found; found = param.exec(text)) {
    let depth = 0;
    let at = param.lastIndex - 1;
    for (; at < text.length; at += 1) {
      const char = text.charAt(at);
      if (char === "\\") at += 1;
      else if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
      if (depth === 0) break;
    }
    out += text.slice(from, param.lastIndex - 1);
    from = at + 1;
    param.lastIndex = from;
  }
  return out + text.slice(from);
}

/** Como `pathOf` de lo común, quitando el patrón de cada parámetro. */
export const pathOf = (chunks: readonly Chunk[]): PathValue => joinPath(chunks, withoutPatterns);
