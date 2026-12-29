// Lo que se va juntando de un archivo, y cómo se le pone a algo su docstring.
import type { DocComment, Span, SymbolNode } from "../../model/project";
import type { HashSource } from "../shared/hash";
import { hasRoom, type Qualified, qualify } from "../shared/names";
import {
  isSpace,
  oneLine,
  type Range,
  type SyntaxNode,
  spanBetween,
  spanOf,
  trimSignature,
} from "../shared/source";
import { type DocText, parseDocstring } from "./doc-format";
import type { Docstring } from "./docstring";
import { cutAfter, type Scan } from "./scan";
import { readSphinx } from "./sphinx";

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
  /** Lo que declara por dentro una clase, por su nombre: cada uno sale una vez. */
  members: Map<string, Draft> | null;
}

export class Context {
  readonly drafts: Draft[] = [];
  readonly limits = new Set<"symbols" | "depth" | "references" | "endpoints">();
  /** Lo de primer nivel, por su nombre. */
  readonly top = new Map<string, Draft>();
  private readonly ends = new Map<number, number>();

  readonly source: string;
  readonly lineStarts: readonly number[];
  readonly scan: Scan;
  /** El módulo o alguna de sus carpetas empiezan por `_`: nada suyo es público (R10). */
  readonly isPrivateModule: boolean;

  // Sin propiedades en los parámetros: Node no las admite al quitar los tipos.
  constructor(source: string, lineStarts: readonly number[], scan: Scan, isPrivateModule: boolean) {
    this.source = source;
    this.lineStarts = lineStarts;
    this.scan = scan;
    this.isPrivateModule = isPrivateModule;
  }

  text(node: SyntaxNode): string {
    return this.source.slice(node.startIndex, node.endIndex);
  }

  /**
   * Un tipo o un valor tal como está escrito; con comentarios dentro, sin ellos y en una línea, sin
   * recortar y sin tocar lo de dentro de sus textos.
   */
  written(node: SyntaxNode): string {
    const { cuts } = this.scan;
    const cut = cuts[cutAfter(cuts, node.startIndex)];
    if (!cut || cut.start >= node.endIndex) return this.text(node);
    const strings = node
      .descendantsOfType("string")
      .flatMap((text) => (text ? [{ start: text.startIndex, end: text.endIndex }] : []));
    return oneLine(this.source, node.startIndex, node.endIndex, cuts, strings, false);
  }

  /** El código de `[start, end)` en una línea, sin comentarios. */
  line(start: number, end: number): string {
    return trimSignature(oneLine(this.source, start, end, this.scan.cuts));
  }

  /** Hasta dónde llega el código de un nodo: la gramática le mete el comentario que le sigue. */
  endOf(node: SyntaxNode): number {
    const written = node.endIndex;
    const known = this.ends.get(written);
    if (known !== undefined) return known;
    const { cuts } = this.scan;
    let end = written;
    for (;;) {
      while (end > node.startIndex && isSpace(this.source, end - 1)) end -= 1;
      const cut = cuts[cutAfter(cuts, end - 1)];
      if (!cut || cut.start >= end || cut.start <= node.startIndex) break;
      end = cut.start;
    }
    // Se guarda: una clase, su último método y el último de este acaban en el mismo sitio.
    this.ends.set(written, end);
    return end;
  }

  spanBetween(range: Range): Span {
    return spanBetween(this.lineStarts, range);
  }

  spanOf(node: SyntaxNode): Span {
    const span = spanOf(node);
    const end = this.endOf(node);
    if (end === span.endOffset) return span;
    const { endLine, endColumn, endOffset } = spanBetween(this.lineStarts, {
      start: span.startOffset,
      end,
    });
    return { ...span, endLine, endColumn, endOffset };
  }

  hasRoom(parent: Draft | null): boolean {
    return hasRoom(parent, this.drafts.length, this.limits);
  }

  /** Lo que hay declarado con ese nombre en el módulo o en una clase. */
  member(parent: Draft | null, name: string): Draft | undefined {
    return (parent ? parent.members : this.top)?.get(name);
  }

  add(fields: Fields & { parent: Draft | null; hash: HashSource }): Draft {
    const { parent, name } = fields;
    const draft: Draft = { ...fields, ...qualify(parent, name), doc: null, members: null };
    this.drafts.push(draft);
    if (parent) {
      parent.members ??= new Map();
      parent.members.set(name, draft);
    } else this.top.set(name, draft);
    return draft;
  }

  comment({ lines, node }: Docstring, parse = parseDocstring): { text: DocText; doc: DocComment } {
    const text = readSphinx(lines, parse);
    const { summary, description, params, returns, throws, examples, deprecated } = text;
    return {
      text,
      doc: {
        format: "docstring",
        summary,
        description,
        params: params.map((param) => ({ name: param.name, text: param.text })),
        returns: returns || null,
        throws,
        examples,
        deprecated,
        tags: [],
        span: spanOf(node),
      },
    };
  }

  /**
   * Le pone su docstring. El tipo que este diga solo vale donde el código no lo lleva (R14); si el
   * código dice otro, se queda en el texto.
   */
  applyDocstring(draft: Draft, docstring: Docstring): void {
    const { text, doc } = this.comment(docstring);
    applyParamTypes(draft, text, doc);
    applyReturnType(draft, text, doc);
    draft.doc = doc;
  }
}

const SUFFIX = /^\s{0,20}(?:optional|default)\b/;

/** Sin `, optional` ni `, default …`, que no son del tipo. Las comas de `Union[a, b]` sí lo son. */
function coreType(written: string): string {
  let depth = 0;
  for (let at = 0; at < written.length; at += 1) {
    const char = written[at] as string;
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    else if (char === "," && depth <= 0 && SUFFIX.test(written.slice(at + 1, at + 30))) {
      return written.slice(0, at).trim();
    }
  }
  return written.trim();
}

function applyParamTypes(draft: Draft, text: DocText, doc: DocComment): void {
  const byName = new Map(draft.callable?.parameters.map((param) => [param.name, param]));
  for (const [at, { name, type }] of text.params.entries()) {
    const written = doc.params[at];
    if (!written || type === null) continue;
    const target = byName.get(name);
    const core = coreType(type);
    if (target && target.type === null && core !== "") target.type = { text: core };
    // Solo sobra lo que ya se ve: un `optional` sin valor por defecto, o el valor que diga un
    // `default`, no salen en ningún otro sitio.
    const isSeen =
      target?.type?.text === core &&
      (type === core || (target.optional && type === `${core}, optional`));
    if (!isSeen) written.text = `(${type}) ${written.text}`.trimEnd();
  }
}

function applyReturnType(draft: Draft, text: DocText, doc: DocComment): void {
  const { returnType, returnTypeInText } = text;
  const found = returnType ?? returnTypeInText;
  if (found === null) return;
  const { callable } = draft;
  let current = draft.kind === "property" ? draft.valueType : (callable?.returnType ?? null);
  const takes = draft.kind === "property" || (callable !== null && draft.kind !== "constructor");
  if (takes && current === null) {
    current = { text: found };
    if (callable) callable.returnType = current;
    else draft.valueType = current;
  }
  // Lo que se había sacado del texto y no se ha usado, vuelve a él.
  if (returnType !== null && current?.text !== returnType) {
    doc.returns = doc.returns === null ? returnType : `${returnType}: ${doc.returns}`;
  }
}
