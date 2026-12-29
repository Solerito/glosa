// Qué declara un archivo (R2 a R12): se miran en orden, desde una pila, los `namespace` y los
// cuerpos de los tipos. Dentro de un método no se entra.
import type {
  CallableInfo,
  DocComment,
  Parameter,
  SymbolKind,
  ThrownError,
} from "../../model/project";
import type { CancelSignal } from "../../parsing/code-parser";
import { digest } from "../shared/hash";
import { type Qualified, qualify } from "../shared/names";
import {
  capped,
  namedChildren,
  oneLine,
  type SyntaxNode,
  spanOf,
  withoutHalfPair,
} from "../shared/source";
import {
  bare,
  childOf,
  decoratorsOf,
  type Head,
  headOf,
  isExtra,
  modifiersOf,
  type Param,
  parametersOf,
  typeParametersOf,
  visibilityOf,
} from "./callable";
import type { Context, Draft } from "./context";
import { thrownValue } from "./scan";

const TYPES: ReadonlyMap<string, SymbolKind> = new Map([
  ["class_declaration", "class"],
  ["interface_declaration", "interface"],
  ["struct_declaration", "struct"],
  ["record_declaration", "record"],
  ["enum_declaration", "enum"],
  ["delegate_declaration", "delegate"],
]);
const METHODS: ReadonlySet<string> = new Set([
  "method_declaration",
  "operator_declaration",
  "conversion_operator_declaration",
  "destructor_declaration",
]);
const NAMESPACES: ReadonlySet<string> = new Set([
  "namespace_declaration",
  "file_scoped_namespace_declaration",
]);
/** Lo que se dice que es un tipo, una función local no lo lleva: es un método que se ha salido. */
const ACCESS = ["public", "private", "protected", "internal"];
const MAX_NAMESPACE = 1000;

const emptyDoc = (span: DocComment["span"]): DocComment => ({
  format: "xml",
  summary: "",
  description: "",
  params: [],
  returns: null,
  throws: [],
  examples: [],
  tags: [],
  deprecated: null,
  span,
});

/** Solo, como mucho, que está obsoleto. */
const saysNothing = (doc: DocComment | null): boolean =>
  doc === null ||
  (!doc.summary &&
    !doc.description &&
    !doc.returns &&
    doc.params.length + doc.throws.length + doc.examples.length + doc.tags.length === 0);

export interface Namespaces {
  /** El del módulo. */
  first: string | null;
  /** Los nombres cualificados llevan el suyo. */
  isMulti: boolean;
  /** El nombre entero de cada nodo que declara uno. */
  names: ReadonlyMap<number, string>;
}

function namespaceName(context: Context, node: SyntaxNode, outer: string | null): string | null {
  const name = node.childForFieldName("name");
  if (!name || name.hasError) return outer;
  const written = context.line(name.startIndex, name.endIndex).replace(/\s+/g, "");
  const full = outer === null ? written : `${outer}.${written}`;
  return full.length <= MAX_NAMESPACE ? full : withoutHalfPair(full.slice(0, MAX_NAMESPACE));
}

/** Los `namespace` del archivo, y de cuántos de ellos hay tipos. Antes de declarar nada. */
export function namespacesOf(context: Context, root: SyntaxNode): Namespaces {
  const names = new Map<number, string>();
  /** En los que hay tipos, por su resumen: pueden ser muy largos. */
  const used = new Set<string>();
  let first: string | null = null;
  let declared: string | null = null;
  const stack = [{ list: namedChildren(root), at: 0, space: null as string | null }];
  for (let frame = stack.at(-1); frame; frame = stack.at(-1)) {
    const node = frame.list[frame.at];
    if (!node) {
      stack.pop();
      continue;
    }
    frame.at += 1;
    if (node.type === "ERROR") {
      stack.push({ list: namedChildren(node), at: 0, space: frame.space });
    } else if (NAMESPACES.has(node.type)) {
      const space = namespaceName(context, node, frame.space);
      if (space === null) continue;
      names.set(node.id, space);
      declared ??= space;
      const body = node.childForFieldName("body");
      if (body) stack.push({ list: namedChildren(body), at: 0, space });
      else {
        // De archivo: vale para lo que lleva dentro y para lo que le siga.
        frame.space = space;
        stack.push({ list: namedChildren(node), at: 0, space });
      }
    } else if (TYPES.has(node.type)) {
      used.add(frame.space === null ? "" : digest(frame.space));
      first ??= frame.space;
    }
  }
  return { first: first ?? declared, isMulti: used.size > 1, names };
}

type Scope = "space" | "type" | "enum";

interface Frame {
  list: SyntaxNode[];
  at: number;
  scope: Scope;
  parent: Draft | null;
  /** El `namespace` en el que se está. */
  space: string | null;
  /** El que va delante de los nombres de primer nivel, si hay que ponerlo. */
  prefix: Qualified | null;
  /** Es la unidad de compilación: solo ahí hay sentencias de primer nivel. */
  isTop: boolean;
  /** Lo que un `record` dice de sus propiedades escritas aparte, por el nodo de cada una. */
  given?: ReadonlyMap<number, DocComment> | undefined;
}

class Walk {
  private readonly context: Context;
  private readonly namespaces: Namespaces;
  private readonly stack: Frame[] = [];

  constructor(context: Context, namespaces: Namespaces) {
    this.context = context;
    this.namespaces = namespaces;
  }

  run(root: SyntaxNode, signal: CancelSignal): void {
    this.push({
      list: namedChildren(root),
      scope: "space",
      parent: null,
      space: null,
      prefix: null,
      isTop: !root.isError,
    });
    for (let frame = this.stack.at(-1); frame && !signal.aborted; frame = this.stack.at(-1)) {
      const node = frame.list[frame.at];
      if (!node) {
        this.stack.pop();
        continue;
      }
      frame.at += 1;
      this.declaration(node, frame);
    }
  }

  private push(frame: Omit<Frame, "at">): void {
    this.stack.push({ ...frame, at: 0 });
  }

  private declaration(node: SyntaxNode, frame: Frame): void {
    const { type } = node;
    if (type === "ERROR") {
      this.push({ ...frame, list: namedChildren(node), isTop: false });
      return;
    }
    if (frame.scope === "enum") {
      if (type === "enum_member_declaration") this.enumMember(node, frame);
      return;
    }
    const kind = TYPES.get(type);
    if (kind) {
      this.typeDeclaration(node, kind, frame);
      return;
    }
    if (frame.scope === "space") {
      if (NAMESPACES.has(type)) this.namespace(node, frame);
      else if (type === "global_statement" && frame.isTop) this.localFunction(node, frame);
      return;
    }
    if (METHODS.has(type)) this.method(node, frame);
    else if (type === "constructor_declaration") this.method(node, frame);
    else if (type === "property_declaration" || type === "indexer_declaration") {
      this.property(node, frame);
    } else if (type === "event_declaration") this.property(node, frame);
    else if (type === "field_declaration") this.fields(node, frame);
    else if (type === "event_field_declaration") this.fields(node, frame);
    else if (type === "extension_declaration") {
      const body = childOf(node, "extension_body");
      if (body) this.push({ ...frame, list: namedChildren(body) });
    }
  }

  private namespace(node: SyntaxNode, frame: Frame): void {
    const space = this.namespaces.names.get(node.id);
    if (space === undefined) return;
    const prefix = this.namespaces.isMulti ? { ...qualify(null, space), depth: 0 } : null;
    const body = node.childForFieldName("body");
    if (!body) Object.assign(frame, { space, prefix });
    const list = namedChildren(body ?? node);
    this.push({ ...frame, list, space, prefix, isTop: false });
  }

  private add(
    node: SyntaxNode,
    frame: Frame,
    head: Head,
    fields: {
      kind: SymbolKind;
      from: number;
      to: number;
      signature: string;
      callable?: CallableInfo | null;
      valueType?: { text: string } | null;
      typeParameters?: string[];
      isExplicit?: boolean;
      /** Uno de varios nombres de la misma declaración. */
      shared?: boolean;
      modifiers?: Draft["modifiers"];
    },
  ): Draft {
    const { context } = this;
    const { from, to, isExplicit } = fields;
    const written = context.source.slice(from, to);
    // Partido en líneas o con espacios, como `I . P`: el punto va pegado (R3).
    const joined = /[\s/]/.test(written)
      ? oneLine(context.source, from, to, context.scan.cuts).replace(/ ?\. ?/g, ".")
      : written;
    const name = joined.replace(/(^|\.)@/g, "$1");
    const visibility = isExplicit
      ? "private"
      : visibilityOf(head.modifiers, frame.parent?.kind ?? null);
    return context.add(
      {
        parent: frame.parent,
        kind: fields.kind,
        name,
        visibility,
        modifiers: fields.modifiers ?? modifiersOf(head.modifiers),
        decorators: decoratorsOf(context, head.attributes),
        signature: fields.signature,
        typeParameters: fields.typeParameters ?? [],
        callable: fields.callable ?? null,
        valueType: fields.valueType ?? null,
        span: spanOf(node),
        nameSpan: context.spanBetween({ start: from, end: to }),
        doc: context.doc(node.startIndex, head.attributes),
        hash: {
          range: { start: node.startIndex, end: node.endIndex },
          prefix: "",
          shared: fields.shared ?? false,
        },
      },
      frame.parent ? null : frame.prefix,
    );
  }

  private typeDeclaration(node: SyntaxNode, kind: SymbolKind, frame: Frame): void {
    const { context } = this;
    const name = node.childForFieldName("name");
    const head = headOf(context, node);
    if (!name || head.isBroken || !context.hasRoom(frame.parent)) return;
    const draft = this.add(node, frame, head, {
      kind,
      from: name.startIndex,
      to: name.endIndex,
      signature: context.line(head.start, head.end),
      typeParameters: typeParametersOf(context, node),
    });
    const { modifiers } = head;
    const isWritten = modifiers.some((word) => ACCESS.includes(word) || word === "file");
    if (modifiers.includes("partial") && !isWritten) draft.isUnwritten = true;
    const inside: Frame = {
      ...frame,
      at: 0,
      parent: draft,
      isTop: false,
      scope: "type",
      given: undefined,
    };
    const list = kind === "delegate" ? null : childOf(node, "parameter_list");
    const body = node.childForFieldName("body");
    const members = body ? namedChildren(body) : [];
    if (list && !list.hasError) {
      if (kind === "record") inside.given = this.recordProperties(list, members, draft, inside);
      else if (kind === "class" || kind === "struct") {
        this.primaryConstructor(name, list, draft, inside);
      }
    }
    if (body) {
      this.push({ ...inside, list: members, scope: kind === "enum" ? "enum" : "type" });
    }
  }

  /** `class A(int x)`: un constructor que no tiene declaración propia. */
  private primaryConstructor(name: SyntaxNode, list: SyntaxNode, type: Draft, frame: Frame): void {
    const { context } = this;
    if (!context.hasRoom(frame.parent)) return;
    const range = { start: name.startIndex, end: list.endIndex };
    const span = context.spanBetween(range);
    const written = bare(context.text(name));
    const parameters = parametersOf(context, list).map(({ parameter }) => parameter);
    context.add({
      parent: frame.parent,
      kind: "constructor",
      name: written,
      visibility: "public",
      modifiers: [],
      decorators: [],
      signature: context.line(range.start, range.end),
      typeParameters: [],
      callable: {
        parameters,
        returnType: null,
        throws: [],
        complexity: 1,
        lineCount: span.endLine - span.startLine + 1,
      },
      valueType: null,
      span,
      nameSpan: spanOf(name),
      doc: this.takeParams(type, parameters),
      hash: { range, prefix: "", shared: false },
    });
  }

  /**
   * Los `<param>` de una clase describen los parámetros de su constructor principal: pasan a él, con
   * el resto del comentario vacío.
   */
  private takeParams(type: Draft, parameters: readonly Parameter[]): DocComment | null {
    const { doc } = type;
    if (!doc || doc.params.length === 0) return null;
    const names = new Set(parameters.map(({ name }) => name));
    const taken = doc.params.filter(({ name }) => names.has(name));
    if (taken.length === 0) return null;
    type.doc = { ...doc, params: doc.params.filter(({ name }) => !names.has(name)) };
    return { ...emptyDoc(doc.span), params: taken };
  }

  /**
   * Cada parámetro de un `record` es una propiedad, salvo que el cuerpo ya la declare. Lo que el
   * comentario del tipo dice de él es también de su propiedad; de una escrita aparte, solo si se ve
   * y no dice nada de sí misma. Devuelve lo que les toca a esas. El tipo lo conserva.
   */
  private recordProperties(
    list: SyntaxNode,
    members: readonly SyntaxNode[],
    type: Draft,
    frame: Frame,
  ): ReadonlyMap<number, DocComment> {
    const { context } = this;
    const given = new Map<number, DocComment>();
    const params = parametersOf(context, list);
    if (params.length === 0) return given;
    const declared = this.declaredNames(members);
    const { doc } = type;
    const texts = new Map<string, string[]>();
    for (const { name, text } of doc?.params ?? []) {
      if (!text) continue;
      const same = texts.get(name);
      if (same) same.push(text);
      else texts.set(name, [text]);
    }
    /** Cada texto se copia una sola vez: con nombres repetidos, miles de copias. */
    const take = (name: string): DocComment | null => {
      const found = texts.get(name);
      if (!doc || !found) return null;
      texts.delete(name);
      return { ...emptyDoc(doc.span), summary: found.join("\n\n") };
    };
    for (const param of params) {
      const { name } = param.parameter;
      const key = digest(name);
      if (declared.has(key)) {
        const property = declared.get(key);
        const said = property && texts.has(name) && this.isBlank(property) ? take(name) : null;
        if (property && said) given.set(property.id, said);
      } else {
        if (!context.hasRoom(frame.parent)) break;
        this.recordProperty(param, take(name), frame);
      }
    }
    return given;
  }

  /** Una propiedad que va a salir, que se ve y de la que su comentario no dice nada. */
  private isBlank(node: SyntaxNode): boolean {
    const { context } = this;
    const head = headOf(context, node);
    return (
      !head.isBroken &&
      node.childForFieldName("type") !== null &&
      visibilityOf(head.modifiers, "record") !== "private" &&
      saysNothing(context.doc(node.startIndex, head.attributes))
    );
  }

  private recordProperty(param: Param, doc: DocComment | null, frame: Frame): void {
    const { context } = this;
    const { name, type, start, end, typeStart, attributes } = param;
    context.add({
      parent: frame.parent,
      kind: "property",
      name: param.parameter.name,
      visibility: "public",
      modifiers: [],
      decorators: decoratorsOf(context, attributes),
      signature: context.line(typeStart, name.endIndex),
      typeParameters: [],
      callable: null,
      valueType: { text: context.written(type.startIndex, type.endIndex) },
      span: context.spanBetween({ start, end }),
      nameSpan: spanOf(name),
      doc,
      hash: { range: { start, end }, prefix: "", shared: false },
    });
  }

  /**
   * Las propiedades y los campos que un cuerpo declara, por el resumen de su nombre; de una
   * propiedad, además, su nodo.
   */
  private declaredNames(members: readonly SyntaxNode[]): Map<string, SyntaxNode | null> {
    const found = new Map<string, SyntaxNode | null>();
    const add = (node: SyntaxNode | null, property: SyntaxNode | null) => {
      if (node) found.set(digest(bare(this.context.text(node))), property);
    };
    for (const member of members) {
      if (member.type === "property_declaration") add(member.childForFieldName("name"), member);
      else if (member.type === "field_declaration") {
        const declaration = childOf(member, "variable_declaration");
        for (const one of declaration?.namedChildren ?? []) {
          if (one.type === "variable_declarator") add(one.childForFieldName("name"), null);
        }
      }
    }
    return found;
  }

  /** De dónde a dónde va el nombre, con la interfaz que implementa si la nombra. */
  private nameOf(node: SyntaxNode, head: Head): { from: number; to: number; isExplicit: boolean } {
    const explicit = head.children.find((child) => child.type === "explicit_interface_specifier");
    const named = node.childForFieldName("name");
    const first = (type: string) => head.children.find((child) => child.type === type);
    let from = named?.startIndex;
    let to = named?.endIndex;
    if (node.type === "operator_declaration") {
      from = first("operator")?.startIndex;
      to = node.childForFieldName("operator")?.endIndex;
    } else if (node.type === "conversion_operator_declaration") {
      from = first("operator")?.startIndex;
      to = node.childForFieldName("type")?.endIndex;
    } else if (node.type === "destructor_declaration") from = first("~")?.startIndex;
    else if (node.type === "indexer_declaration") {
      const word = first("this");
      from = word?.startIndex;
      to = word?.endIndex;
    }
    if (from === undefined || to === undefined) return { from: 0, to: 0, isExplicit: false };
    return { from: explicit?.startIndex ?? from, to, isExplicit: explicit !== undefined };
  }

  private callableOf(node: SyntaxNode, head: Head, returns: SyntaxNode | null): CallableInfo {
    const { context } = this;
    const facts = context.scan.functions.get(node.id);
    const list = node.childForFieldName("parameters") ?? childOf(node, "parameter_list");
    const lines = context.spanBetween({ start: head.start, end: node.endIndex });
    return {
      parameters: parametersOf(context, list).map(({ parameter }) => parameter),
      returnType: returns ? { text: context.written(returns.startIndex, returns.endIndex) } : null,
      throws: (facts?.throws ?? []).map((thrown) => this.thrown(thrown)),
      complexity: facts?.complexity ?? 1,
      lineCount: lines.endLine - lines.startLine + 1,
    };
  }

  /** `throw new X(…)`; de un `throw new(…)` no está escrito el tipo. */
  private thrown(node: SyntaxNode): ThrownError {
    const { context } = this;
    const type = thrownValue(node)?.childForFieldName("type");
    return {
      type: type ? context.line(type.startIndex, type.endIndex) : null,
      span: spanOf(node),
    };
  }

  private modifiersWith(node: SyntaxNode, head: Head): Draft["modifiers"] {
    const modifiers = modifiersOf(head.modifiers);
    if (this.context.scan.functions.get(node.id)?.isGenerator) modifiers.push("generator");
    return modifiers;
  }

  private method(node: SyntaxNode, frame: Frame): void {
    const { context } = this;
    const head = headOf(context, node);
    const { from, to, isExplicit } = this.nameOf(node, head);
    if (to <= from || head.isBroken || !context.hasRoom(frame.parent)) return;
    const returns =
      node.type === "method_declaration"
        ? node.childForFieldName("returns")
        : node.childForFieldName("type");
    this.add(node, frame, head, {
      kind: node.type === "constructor_declaration" ? "constructor" : "method",
      from,
      to,
      isExplicit,
      signature: context.line(head.start, head.end),
      typeParameters: typeParametersOf(context, node),
      callable: this.callableOf(node, head, returns),
      modifiers: this.modifiersWith(node, head),
    });
  }

  /** Una función local de las sentencias de primer nivel. */
  private localFunction(statement: SyntaxNode, frame: Frame): void {
    const { context } = this;
    const node = childOf(statement, "local_function_statement");
    if (!node) return;
    const head = headOf(context, node);
    const name = node.childForFieldName("name");
    const isMethod = head.modifiers.some((word) => ACCESS.includes(word));
    if (!name || head.isBroken || isMethod || !context.hasRoom(null)) return;
    this.add(node, frame, head, {
      kind: "function",
      from: name.startIndex,
      to: name.endIndex,
      isExplicit: true,
      signature: context.line(head.start, head.end),
      typeParameters: typeParametersOf(context, node),
      callable: this.callableOf(node, head, node.childForFieldName("type")),
      modifiers: this.modifiersWith(node, head),
    });
  }

  /** `get; init;`, o `get;` si es una expresión. */
  private accessorsOf(node: SyntaxNode): string[] | null {
    const list = node.childForFieldName("accessors");
    if (!list) return childOf(node, "arrow_expression_clause") ? ["get"] : null;
    return list.namedChildren
      .filter((child) => child.type === "accessor_declaration")
      .map((accessor) => {
        const words = accessor.children
          .filter((child) => child.type === "modifier")
          .map((child) => this.context.text(child));
        const name = accessor.childForFieldName("name");
        return name ? [...words, this.context.text(name)].join(" ") : "";
      })
      .filter(Boolean);
  }

  /** Propiedades, indexadores y eventos con sus accesos. */
  private property(node: SyntaxNode, frame: Frame): void {
    const { context } = this;
    const head = headOf(context, node);
    const { from, to, isExplicit } = this.nameOf(node, head);
    const type = node.childForFieldName("type");
    if (to <= from || !type || head.isBroken || !context.hasRoom(frame.parent)) return;
    const isEvent = node.type === "event_declaration";
    const accessors = isEvent ? null : this.accessorsOf(node);
    const modifiers = modifiersOf(head.modifiers);
    const isReadonly = accessors?.length === 1 && accessors[0]?.split(" ").at(-1) === "get";
    if (isReadonly && !modifiers.includes("readonly")) modifiers.push("readonly");
    let signature = context.line(head.start, head.end);
    if (accessors) {
      signature = capped(`${signature} { ${accessors.map((one) => `${one};`).join(" ")} }`);
    }
    const draft = this.add(node, frame, head, {
      kind: isEvent ? "event" : "property",
      from,
      to,
      isExplicit,
      signature,
      valueType: { text: context.written(type.startIndex, type.endIndex) },
      modifiers,
    });
    const said = frame.given?.get(node.id);
    if (said) draft.doc = draft.doc ? { ...draft.doc, summary: said.summary } : said;
  }

  /** Un campo o un evento por nombre. */
  private fields(node: SyntaxNode, frame: Frame): void {
    const { context } = this;
    const head = headOf(context, node);
    const declaration = childOf(node, "variable_declaration");
    const type = declaration?.childForFieldName("type");
    if (!declaration || !type || head.isBroken) return;
    const declarators = declaration.namedChildren.filter(
      (child) => child.type === "variable_declarator",
    );
    let kind: SymbolKind = head.modifiers.includes("const") ? "constant" : "field";
    if (node.type === "event_field_declaration") kind = "event";
    // Una sola vez: una declaración puede tener miles de nombres.
    const start = context.line(head.start, type.endIndex);
    const modifiers = modifiersOf(head.modifiers);
    const decorators = decoratorsOf(context, head.attributes);
    const valueType = { text: context.written(type.startIndex, type.endIndex) };
    for (const declarator of declarators) {
      const name = declarator.childForFieldName("name");
      if (!name || declarator.children.some((child) => child.isError || child.isMissing)) continue;
      if (!context.hasRoom(frame.parent)) return;
      // El tamaño de un `fixed` es parte de lo que se declara.
      const size = childOf(declarator, "bracketed_argument_list");
      const rest = context.line(name.startIndex, (size ?? name).endIndex);
      context.add({
        parent: frame.parent,
        kind,
        name: bare(context.text(name)),
        visibility: visibilityOf(head.modifiers, frame.parent?.kind ?? null),
        modifiers: [...modifiers],
        decorators,
        signature: capped(`${start} ${rest}`),
        typeParameters: [],
        callable: null,
        valueType,
        span: spanOf(node),
        nameSpan: spanOf(name),
        doc: context.doc(node.startIndex, head.attributes),
        hash: {
          range: { start: node.startIndex, end: node.endIndex },
          prefix: "",
          shared: declarators.length > 1,
        },
      });
    }
  }

  private enumMember(node: SyntaxNode, frame: Frame): void {
    const { context } = this;
    const head = headOf(context, node);
    const name = node.childForFieldName("name");
    const isBroken =
      head.isBroken || node.children.some((child) => !isExtra(child) && child.isError);
    if (!name || isBroken || !context.hasRoom(frame.parent)) return;
    this.add(node, frame, head, {
      kind: "enum-member",
      from: name.startIndex,
      to: name.endIndex,
      signature: context.line(name.startIndex, name.endIndex),
    });
  }
}

export const declare = (
  context: Context,
  root: SyntaxNode,
  namespaces: Namespaces,
  signal: CancelSignal,
): void => new Walk(context, namespaces).run(root, signal);
