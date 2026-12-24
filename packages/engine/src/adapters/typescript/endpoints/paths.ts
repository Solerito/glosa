// El texto de una ruta: cómo se lee de una expresión, cómo se junta y cómo se normaliza (R6 y R7 de
// la 1.5).
import { literalText, namedChildren, type SyntaxNode, unwrap, withoutHalfPair } from "../source";

/** Lo que mide como mucho lo escrito en una ruta. */
export const MAX_PATH = 500;
/** Cuánto del código se enseña de algo que no se sabe. */
const MAX_CODE = 60;
/** Nodos que se miran de una expresión: una concatenación puede tener cientos de miles. */
const MAX_NODES = 100;
/** Constantes que se siguen, una dentro de otra. */
const MAX_DEPTH = 8;

/** Un trozo de una ruta, tal como está en el código. */
export type Part =
  | { kind: "text"; text: string }
  /** Un nombre, que quizá sea una constante de texto. */
  | { kind: "name"; name: string; key: number; code: string }
  | { kind: "code"; code: string };

/** Un trozo ya resuelto. `fixed`: se conoce; si no, es código entre llaves. */
export interface Chunk {
  text: string;
  fixed: boolean;
}

export function codeOf(source: string, node: SyntaxNode): string {
  const end = Math.min(node.endIndex, node.startIndex + MAX_CODE);
  return withoutHalfPair(source.slice(node.startIndex, end)).replace(/\s+/g, " ");
}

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
    else if (node.type === "identifier") {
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

/**
 * Sustituye las constantes por su valor. `valueOf` da los trozos de una, o `null` si no lo es. Lo
 * que ya se ha resuelto no se repite, y no pasa de `MAX_PATH`.
 */
export class Texts {
  private readonly known = new Map<number, Chunk[]>();
  private readonly constantOf: (name: string, key: number) => Part[] | null;

  constructor(constantOf: (name: string, key: number) => Part[] | null) {
    this.constantOf = constantOf;
  }

  resolve(parts: readonly Part[], depth = 0): Chunk[] {
    const chunks: Chunk[] = [];
    let length = 0;
    // Sin trozos vacíos y con los conocidos juntos: constantes que se nombran unas a otras los
    // multiplicarían sin alargar la ruta.
    const add = ({ text, fixed }: Chunk): boolean => {
      if (text === "") return true;
      const room = MAX_PATH - length;
      if (text.length > room) {
        chunks.push({ text: withoutHalfPair(text.slice(0, room)), fixed: false });
        return false;
      }
      const last = chunks.at(-1);
      if (fixed && last?.fixed) chunks[chunks.length - 1] = { text: last.text + text, fixed };
      else chunks.push({ text, fixed });
      length += text.length;
      return true;
    };
    for (const part of parts) {
      let found: Chunk[];
      if (part.kind === "text") found = [{ text: part.text, fixed: true }];
      else if (part.kind === "code") found = [{ text: `{${part.code}}`, fixed: false }];
      else found = this.constant(part, depth);
      if (!found.every(add)) break;
    }
    return chunks;
  }

  private constant(part: Extract<Part, { kind: "name" }>, depth: number): Chunk[] {
    const unknown = [{ text: `{${part.code}}`, fixed: false }];
    if (depth >= MAX_DEPTH) return unknown;
    const known = this.known.get(part.key);
    if (known) return known;
    // Mientras se resuelve, no se sabe: así `const a = a + "x"` termina.
    this.known.set(part.key, unknown);
    const value = this.constantOf(part.name, part.key);
    const found = value ? this.resolve(value, depth + 1) : unknown;
    this.known.set(part.key, found);
    return found;
  }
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

export interface PathValue {
  path: string;
  rawPath: string;
  isExact: boolean;
}

/** Empieza por `/`, sin barras repetidas ni final. Lo que va entre llaves no se toca. */
export function pathOf(chunks: readonly Chunk[]): PathValue {
  let path = "/";
  let rawPath = "";
  let isExact = true;
  // Los textos seguidos se juntan antes: un patrón puede venir en dos.
  let literal = "";
  const flush = () => {
    for (const char of withoutPatterns(literal)) {
      if (char !== "/" || !path.endsWith("/")) path += char;
    }
    literal = "";
  };
  for (const { text, fixed } of chunks) {
    rawPath += text;
    if (fixed) literal += text;
    else {
      flush();
      path += text;
      isExact = false;
    }
  }
  flush();
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return { path, rawPath, isExact };
}
