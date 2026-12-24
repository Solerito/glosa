// Lo que se va juntando de un archivo, y los topes (R21).
import type { LanguageId, Span, SymbolNode, Visibility } from "../../model/project";
import { type Comment, docBefore, docInside, Gaps } from "./comments";
import { EMPTY_HASH, extendHash, type HashState, hashHex } from "./hash-text";
import { type ParsedDoc, parseJsDoc } from "./jsdoc";
import {
  firstIndex,
  oneLine,
  type Range,
  rangeOf,
  type SyntaxNode,
  spanOf,
  trimSignature,
  withoutHalfPair,
} from "./source";

export const MAX_SYMBOLS = 10_000;
export const MAX_DEPTH = 32;
/** Cada símbolo repite los nombres de quien lo contiene: sin tope, el resultado crece al cuadrado. */
const MAX_QUALIFIED_NAME = 500;
/** Lo que queda del nombre cuando no cabe: detrás van `…` y 16 caracteres de resumen (R23). */
const QUALIFIED_HEAD = MAX_QUALIFIED_NAME - 17;

export interface LanguageRules {
  id: LanguageId;
  /** `module.exports` y `exports.a`. */
  commonjs: boolean;
  /** Los tipos del JSDoc valen cuando el código no los escribe (R10). */
  jsDocTypes: boolean;
}

type Fields = Pick<
  SymbolNode,
  | "kind"
  | "name"
  | "modifiers"
  | "decorators"
  | "signature"
  | "typeParameters"
  | "callable"
  | "valueType"
  | "span"
  | "nameSpan"
>;

export interface SymbolInput extends Fields {
  parent: Draft | null;
  /** La visibilidad escrita de un miembro. `null` en una declaración: depende de si se exporta. */
  member: Visibility | null;
  exportKeyword: boolean;
  doc: ParsedDoc | null;
  /** El trozo que se resume, lo que va delante y si ese trozo lo comparten varios nombres. */
  hash: { range: Range; prefix: string; shared: boolean };
}

export interface Draft extends Omit<SymbolInput, "doc"> {
  doc: SymbolNode["doc"];
  qualifiedName: string;
  /** El resumen del nombre entero, que un miembro sigue sin volver a leerlo. */
  nameHash: HashState;
  /** El principio del nombre, si no cabe: el mismo para todo lo que contiene. */
  nameHead: string | null;
  depth: number;
  /** La pone una cláusula `export { … }` o `module.exports`. */
  exportedByName: boolean;
}

/** Una sentencia pendiente de mirar, con el `namespace` que la contiene. */
export interface Item {
  node: SyntaxNode;
  parent: Draft | null;
  /** Lo que tiene al lado está roto y forma parte de su cabecera. */
  broken: boolean;
  /** Va detrás de algo sin cerrar: puede ser una variable local, así que solo valen sus `export`. */
  hidden?: boolean;
}

export interface PendingExport {
  at: number;
  name: string;
  from: string | null;
  /** El nombre con el que se busca en el archivo. */
  local: string | null;
  draft: Draft | null;
  /** Sale de una declaración: `draft` es lo que declara esa sentencia. */
  declared: boolean;
  /** Donde está escrito, para el import que se añade si lo exportado es importado. */
  node: SyntaxNode;
  /** El `from` es de un `require("…")`, y no de un `export … from`. */
  required: boolean;
  /** Lleva `export type`. */
  typeOnly: boolean;
}

/** De dónde sale un nombre importado. `imported` `null`: de dentro de un patrón. */
export interface Binding {
  from: string;
  imported: string | null;
  typeOnly: boolean;
}

/** Algo importado que se exporta después (R3 de la 1.4). */
export interface Reexport extends Binding {
  imported: string;
  local: string;
  node: SyntaxNode;
}

export class Context {
  readonly drafts: Draft[] = [];
  readonly exports: PendingExport[] = [];
  readonly imports = new Map<string, Binding>();
  readonly reexports: Reexport[] = [];
  readonly limits = new Set<"symbols" | "depth" | "references" | "endpoints">();
  /** Sentencias que han aparecido al mirar otra. */
  readonly pending: Item[] = [];
  /** Cuerpos de `namespace`: sus sentencias se miran una a una. */
  readonly namespaceBodies = new Set<number>();
  /** El símbolo de cada función y de cada clase, por su nodo, y de cada `namespace`, por su cuerpo. */
  readonly owners = new Map<number, Draft>();
  /** `namespace` dentro de un `declare`. */
  readonly ambient = new Set<Draft>();
  /** Los de esos que exportan lo suyo sin escribirlo. */
  readonly open = new Set<Draft>();
  private readonly claimed = new Set<Comment>();
  private readonly gaps: Gaps;
  private readonly ends = new Map<number, number>();
  private readonly typeBlocks = new Map<Comment, boolean>();
  private readonly trailingComments = new Map<Comment, boolean>();

  readonly source: string;
  readonly comments: readonly Comment[];
  readonly rules: LanguageRules;

  // Sin propiedades en los parámetros: Node no las admite al quitar los tipos.
  constructor(source: string, comments: readonly Comment[], rules: LanguageRules) {
    this.source = source;
    this.comments = comments;
    this.rules = rules;
    this.gaps = new Gaps(source);
  }

  text(node: SyntaxNode): string {
    return this.source.slice(node.startIndex, node.endIndex);
  }

  /**
   * Hasta dónde llega el código de un nodo. La gramática le mete a veces el comentario que le sigue
   * en la misma línea, y ni el `span` ni el `hashText` son suyos.
   */
  endOf(node: SyntaxNode): number {
    const known = this.ends.get(node.id);
    if (known !== undefined) return known;
    let end = node.endIndex;
    let at = firstIndex(this.comments, (comment) => comment.end > end) - 1;
    for (; at >= 0; at -= 1) {
      const comment = this.comments[at] as Comment;
      if (comment.start <= node.startIndex || this.gaps.after(comment) < end) break;
      end = this.gaps.before(comment);
    }
    // Se guarda: con un patrón lo preguntan miles de nombres.
    this.ends.set(node.id, end);
    return end;
  }

  rangeOf(node: SyntaxNode): Range {
    return { start: node.startIndex, end: this.endOf(node) };
  }

  spanOf(node: SyntaxNode): Span {
    const span = spanOf(node);
    const end = this.endOf(node);
    if (end === span.endOffset) return span;
    const { endLine, endColumn, endOffset } = this.spanBetween({ start: span.startOffset, end });
    return { ...span, endLine, endColumn, endOffset };
  }

  /** `false` si ya no cabe otro símbolo: se mira antes de leer nada de él. */
  hasRoom(parent: Draft | null): boolean {
    if (parent && parent.depth >= MAX_DEPTH) this.limits.add("depth");
    else if (this.drafts.length >= MAX_SYMBOLS) this.limits.add("symbols");
    else return true;
    return false;
  }

  /** El código de `[start, end)` en una línea, sin comentarios ni lo que haya en `skip`. */
  line(start: number, end: number, skip: readonly Range[] = []): string {
    let cuts: readonly Range[] = this.comments;
    if (skip.length > 0) {
      // Solo los de este trozo: copiar los del archivo en cada símbolo sería cuadrático.
      const from = firstIndex(this.comments, (comment) => comment.end > start);
      const to = firstIndex(this.comments, (comment) => comment.start >= end);
      cuts = [...this.comments.slice(from, to), ...skip].sort((a, b) => a.start - b.start);
    }
    return trimSignature(oneLine(this.source, start, end, cuts));
  }

  claim(comment: Comment): void {
    this.claimed.add(comment);
  }

  isClaimed(comment: Comment): boolean {
    return this.claimed.has(comment);
  }

  /**
   * `false` si el comentario no es de nadie (R16): describe un tipo, o va detrás de código en su
   * línea y lo que empieza en `start` está en otra. `start` `null` es el módulo.
   */
  belongs(comment: Comment, start: number | null): boolean {
    let typeBlock = this.typeBlocks.get(comment);
    if (typeBlock === undefined) {
      typeBlock = this.read(comment).isTypeBlock;
      this.typeBlocks.set(comment, typeBlock);
    }
    if (typeBlock) return false;
    if (start !== null) {
      const edge = start < comment.end ? comment.start : comment.end;
      if (this.lineOf(edge) === this.lineOf(start)) return true;
    }
    return !this.followsCode(comment);
  }

  /** ¿Hay código delante en su misma línea? Otros comentarios no cuentan. */
  private followsCode(comment: Comment): boolean {
    let found = this.trailingComments.get(comment);
    if (found !== undefined) return found;
    let current = comment;
    for (;;) {
      const from = this.gaps.before(current);
      found = from > 0 && this.lineOf(from) === this.lineOf(current.start);
      if (!found) break;
      const previous = this.comments[firstIndex(this.comments, (item) => item.end >= from)];
      if (previous?.end !== from) {
        // Un `export` es de lo que viene detrás, aunque la gramática lo lea suelto si hay salto.
        found = this.source.slice(from - 6, from) !== "export";
        break;
      }
      found = false;
      // Uno de varias líneas se lleva el principio de esta.
      if (this.lineOf(previous.start) !== this.lineOf(previous.end)) break;
      current = previous;
    }
    this.trailingComments.set(comment, found);
    return found;
  }

  /**
   * El comentario de lo que empieza en `start`: el que haya entre los decoradores o el `export`
   * hasta `declarationStart`, o el de justo delante (R16). Cada comentario se da una sola vez.
   */
  docAt(
    start: number,
    declarationStart: number = start,
    decorators: readonly SyntaxNode[] = [],
  ): Comment | null {
    const range = { start, end: declarationStart };
    const inside = docInside(this.comments, range, decorators.map(rangeOf));
    const found =
      inside && this.belongs(inside, start) ? inside : docBefore(this.gaps, this.comments, start);
    return found && !this.claimed.has(found) && this.belongs(found, start) ? found : null;
  }

  add(input: SymbolInput, comment: Comment | null): Draft {
    const { parent, name } = input;
    const nameHash = extendHash(parent?.nameHash ?? EMPTY_HASH, parent ? `.${name}` : name);
    let nameHead = parent?.nameHead ?? null;
    let qualifiedName = "";
    if (nameHead === null) {
      const full = parent ? `${parent.qualifiedName}.${name}` : name;
      if (full.length <= MAX_QUALIFIED_NAME) qualifiedName = full;
      else nameHead = withoutHalfPair(full.slice(0, QUALIFIED_HEAD));
    }
    if (nameHead !== null) qualifiedName = `${nameHead}…${hashHex(nameHash)}`;
    const parsed = comment ? this.read(comment) : null;
    if (comment) this.claim(comment);
    const draft: Draft = {
      ...input,
      qualifiedName,
      nameHash,
      nameHead,
      depth: parent ? parent.depth + 1 : 1,
      exportedByName: false,
      doc: parsed?.doc ?? null,
    };
    if (parsed && this.rules.jsDocTypes) applyTypes(draft, parsed);
    this.drafts.push(draft);
    return draft;
  }

  read(comment: Comment): ParsedDoc {
    const span = this.spanBetween(comment);
    return parseJsDoc(this.source.slice(comment.start, comment.end), span);
  }

  private lineStarts: number[] | undefined;

  private lineOf(position: number): number {
    this.lineStarts ??= lineStartsOf(this.source);
    return lineAt(this.lineStarts, position);
  }

  spanBetween({ start, end }: Range): Span {
    this.lineStarts ??= lineStartsOf(this.source);
    const from = lineAt(this.lineStarts, start);
    const to = lineAt(this.lineStarts, end);
    return {
      startLine: from + 1,
      startColumn: start - (this.lineStarts[from] ?? 0),
      endLine: to + 1,
      endColumn: end - (this.lineStarts[to] ?? 0),
      startOffset: start,
      endOffset: end,
    };
  }
}

export function lineStartsOf(source: string): number[] {
  const starts = [0];
  for (let at = source.indexOf("\n"); at >= 0; at = source.indexOf("\n", at + 1)) {
    starts.push(at + 1);
  }
  return starts;
}

function lineAt(starts: readonly number[], position: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] ?? 0) <= position) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Rellena con el JSDoc lo que el código no dice. Cada `@param` sirve para un solo parámetro. */
function applyTypes(draft: Draft, parsed: ParsedDoc): void {
  const { callable } = draft;
  if (callable) {
    for (const parameter of callable.parameters) {
      const type = parsed.paramTypes.get(parameter.name);
      if (parameter.type || !type) continue;
      parameter.type = { text: type };
      parsed.paramTypes.delete(parameter.name);
    }
    if (!callable.returnType && parsed.returnType)
      callable.returnType = { text: parsed.returnType };
  } else if (
    !draft.valueType &&
    ["constant", "variable", "field", "property"].includes(draft.kind)
  ) {
    // Un `get` dice su tipo con `@returns` y un `set`, con su único `@param`.
    const accessor = draft.kind === "property" ? (parsed.returnType ?? firstOf(parsed)) : null;
    const type = parsed.type ?? accessor;
    if (type) draft.valueType = { text: type };
  }
}

const firstOf = (parsed: ParsedDoc): string | null =>
  parsed.paramTypes.values().next().value ?? null;
