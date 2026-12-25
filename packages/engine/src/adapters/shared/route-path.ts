// El texto de una ruta: cómo se juntan sus trozos y sus constantes, y cómo se normaliza (R6 y R7 de
// la 1.5). Cómo se lee de una expresión y cómo escribe los parámetros cada lenguaje, su adaptador.
import { type SyntaxNode, withoutHalfPair } from "./source";

/** Lo que mide como mucho lo escrito en una ruta. */
export const MAX_PATH = 500;
/** Cuánto del código se enseña de algo que no se sabe. */
const MAX_CODE = 60;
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

export interface PathValue {
  path: string;
  rawPath: string;
  isExact: boolean;
}

/**
 * Empieza por `/`, sin barras repetidas ni final. `normalize` pone los parámetros de cada lenguaje
 * como `:id`; lo que va entre llaves por no conocerse no se toca.
 */
export function pathOf(
  chunks: readonly Chunk[],
  normalize: (literal: string) => string = (literal) => literal,
): PathValue {
  let path = "/";
  let rawPath = "";
  let isExact = true;
  // Los textos seguidos se juntan antes: un patrón puede venir en dos.
  let literal = "";
  const flush = () => {
    for (const char of normalize(literal)) {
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
