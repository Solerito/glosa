// Lo que se va juntando de un archivo.
import type { DocComment, SymbolNode } from "../../model/project";
import type { HashSource } from "../shared/hash";
import { hasRoom, type Qualified, qualify } from "../shared/names";
import {
  firstIndex,
  oneLine,
  type Range,
  type SyntaxNode,
  spanBetween,
  spanOf,
  trimSignature,
} from "../shared/source";
import { docBefore, docText, obsoleteOf } from "./comments";
import type { Scan } from "./scan";
import { parseXmlDoc } from "./xml-doc";

export type Fields = Pick<
  SymbolNode,
  | "kind"
  | "name"
  | "visibility"
  | "modifiers"
  | "decorators"
  | "signature"
  | "typeParameters"
  | "callable"
  | "valueType"
  | "span"
  | "nameSpan"
>;

export interface Draft extends Fields, Qualified {
  parent: Draft | null;
  doc: DocComment | null;
  hash: HashSource;
  /** Una parte de un tipo que no dice su visibilidad. */
  isUnwritten?: boolean;
}

export class Context {
  readonly drafts: Draft[] = [];
  readonly limits = new Set<"symbols" | "depth" | "references" | "endpoints">();
  private namesObsolete: boolean | null = null;
  /** Los comentarios ya leídos, por dónde empieza lo que documentan. */
  private readonly comments = new Map<number, DocComment | null>();

  readonly source: string;
  readonly lineStarts: readonly number[];
  readonly scan: Scan;

  // Sin propiedades en los parámetros: Node no las admite al quitar los tipos.
  constructor(source: string, lineStarts: readonly number[], scan: Scan) {
    this.source = source;
    this.lineStarts = lineStarts;
    this.scan = scan;
  }

  text(node: SyntaxNode): string {
    return this.source.slice(node.startIndex, node.endIndex);
  }

  /** El código de `[start, end)` en una línea, sin comentarios, directivas ni atributos. */
  line(start: number, end: number): string {
    return trimSignature(oneLine(this.source, start, end, this.scan.cuts));
  }

  /**
   * Un tipo o un valor tal como está escrito; con comentarios dentro, sin ellos y en una línea. Lo
   * de dentro de sus textos no se toca, y no se recorta.
   */
  written(start: number, end: number): string {
    const { cuts, strings } = this.scan;
    const next = cuts[firstIndex(cuts, (cut) => cut.end > start)];
    if (!next || next.start >= end) return this.source.slice(start, end);
    return trimSignature(oneLine(this.source, start, end, cuts, strings, false));
  }

  spanBetween(range: Range) {
    return spanBetween(this.lineStarts, range);
  }

  hasRoom(parent: Qualified | null): boolean {
    return hasRoom(parent, this.drafts.length, this.limits);
  }

  /** `space`: el `namespace` que va delante del nombre, si el archivo tiene varios. */
  add(
    fields: Fields & { parent: Draft | null; hash: HashSource; doc: DocComment | null },
    space: Qualified | null = null,
  ): Draft {
    const draft: Draft = { ...fields, ...qualify(fields.parent ?? space, fields.name) };
    this.drafts.push(draft);
    return draft;
  }

  /** El comentario XML de lo que empieza en `start` y lo que diga su `[Obsolete]`. */
  doc(start: number, attributes: readonly SyntaxNode[]): DocComment | null {
    let doc = this.comments.get(start);
    if (doc === undefined) {
      doc = this.read(start, attributes);
      this.comments.set(start, doc);
    }
    return doc;
  }

  private read(start: number, attributes: readonly SyntaxNode[]): DocComment | null {
    const { source } = this;
    const { trivia } = this.scan;
    // Sin ningún comentario antes, no hay nada que buscar.
    const comments =
      firstIndex(trivia, (item) => item.end > start) === 0 ? [] : docBefore(source, trivia, start);
    // Mirar cada atributo cuesta: solo si el archivo lo nombra.
    this.namesObsolete ??= source.includes("Obsolete");
    const obsolete = this.namesObsolete ? obsoleteOf(source, attributes) : null;
    const first = comments[0];
    if (!first && !obsolete) return null;
    const written = first ? parseXmlDoc(docText(source, comments)) : null;
    const span = first
      ? this.spanBetween({ start: first.start, end: (comments.at(-1) as Range).end })
      : spanOf((obsolete as { node: SyntaxNode }).node);
    return {
      format: "xml",
      summary: "",
      description: "",
      params: [],
      returns: null,
      throws: [],
      examples: [],
      tags: [],
      ...written,
      deprecated: obsolete ? obsolete.message : null,
      span,
    };
  }
}
