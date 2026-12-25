// Qué declara un archivo (R3 a R5): las sentencias se miran en orden, desde una pila.
import type { SymbolKind, ThrownError, Visibility } from "../../model/project";
import type { CancelSignal } from "../../parsing/code-parser";
import { firstChildOf, namedChildren, type SyntaxNode, spanOf } from "../shared/source";
import {
  type Decorator,
  decoratorOf,
  modifiersOf,
  parametersOf,
  typeParameters,
  typeText,
} from "./callable";
import type { Context, Draft } from "./context";
import { docstringOf, literalValue } from "./docstring";

/** Algo que se trae con `from x import y`. */
export interface Imported {
  name: string;
  from: string;
  at: number;
}

export interface Declarations {
  /** Lo que dice `__all__`; `null` si no hay o no se entiende (R11). */
  all: string[] | null;
  imports: Imported[];
}

/** Las sentencias de un bloque, por dónde se va y de quién son. */
interface Frame {
  list: SyntaxNode[];
  at: number;
  parent: Draft | null;
  /** Vienen de algo que no se ha entendido: la columna es lo único que dice de quién son. */
  loose: boolean;
  /** Están en un `if` o en un `try`: puede que no lleguen a ejecutarse. */
  conditional?: boolean;
}

interface Statement {
  node: SyntaxNode;
  /** La que va detrás: puede ser su docstring. */
  next: SyntaxNode | undefined;
  parent: Draft | null;
  conditional?: boolean | undefined;
}

const ENUMS = new Set(["Enum", "IntEnum", "StrEnum", "Flag", "IntFlag"]);
const PROPERTIES = new Set(["property", "cached_property", "abstractproperty"]);
const ACCESSORS = new Set(["setter", "deleter", "getter"]);
const ALIAS_CALLS = new Set(["NewType", "TypeVar"]);
const VARIABLES: ReadonlySet<SymbolKind> = new Set([
  "variable",
  "constant",
  "field",
  "enum-member",
  "type-alias",
]);

export const isDunder = (name: string) =>
  name.length > 4 && name.startsWith("__") && name.endsWith("__");

/** Detrás de `__all__`: asignar, cambiar un elemento o llamar a un método que no sea de solo leer. */
const CHANGED =
  /(?:[ \t]{0,20}(?:[+*|]?=(?!=)|:[^\n=]{0,80}=(?!=))|[ \t]{0,4}\[[^\]\n]{0,80}\][ \t]{0,4}\+?=(?!=)|[ \t]{0,4}\.[ \t]{0,4}(?!(?:sort|reverse|index|count|copy)\b)\w{1,30}[ \t]{0,4}\()/y;
const DELETED = /(?:^|[;:\n])[ \t]{0,200}del[ \t]{1,20}$/;
/** Los métodos de una lista que no cambian lo que lleva. */
const HARMLESS: ReadonlySet<string> = new Set(["sort", "reverse", "index", "count", "copy"]);

function changesAll(source: string, at: number): boolean {
  CHANGED.lastIndex = at + "__all__".length;
  return CHANGED.test(source) || DELETED.test(source.slice(Math.max(0, at - 240), at));
}

/** Un nombre que empieza por `_` es suyo; en un módulo privado, lo demás es interno (R10). */
function visibilityOf(context: Context, name: string): Visibility {
  if (name.startsWith("_") && !isDunder(name)) return "private";
  return context.isPrivateModule ? "internal" : "public";
}

const statementsOf = (node: SyntaxNode | null): SyntaxNode[] => (node ? namedChildren(node) : []);
const blockOf = (node: SyntaxNode) => node.namedChildren.find((child) => child.type === "block");

/** El último tramo de `a.b.c`, de un nombre o de lo que se llama. */
function lastName(context: Context, node: SyntaxNode | null): string {
  const named = node?.type === "attribute" ? node.childForFieldName("attribute") : node;
  return named?.type === "identifier" ? context.text(named) : "";
}

/** ¿Empieza su línea? Una `def` o una `class` detrás de otra cosa es código roto. */
function startsLine(context: Context, node: SyntaxNode): boolean {
  let at = node.startIndex - 1;
  while (at >= 0 && (context.source[at] === " " || context.source[at] === "\t")) at -= 1;
  return at < 0 || "\n\f\uFEFF".includes(context.source[at] as string);
}

/** Con un error en la cabecera no sale: sus parámetros podrían ser falsos (R20 de la 1.3). */
function hasBrokenHeader(node: SyntaxNode): boolean {
  if (node.isError) return true;
  for (const child of node.children) {
    if (child.type === ":") return child.isMissing;
    if (child.isError || child.isMissing || child.hasError) return true;
  }
  return true;
}

/** `__name__ == "__main__"`, en cualquier orden. */
function isMainGuard(context: Context, condition: SyntaxNode | null): boolean {
  let node = condition;
  while (node?.type === "parenthesized_expression") node = firstChildOf(node);
  if (node?.type !== "comparison_operator" || !node.children.some((c) => c.type === "==")) {
    return false;
  }
  const sides = namedChildren(node);
  return (
    sides.length === 2 &&
    sides.some((side) => side.type === "identifier" && context.text(side) === "__name__") &&
    sides.some((side) => literalValue(context.source, side) === "__main__")
  );
}

/** El nombre de cada base: `enum.Enum` es `Enum` y `Protocol[T]`, `Protocol`. */
function kindOfClass(context: Context, node: SyntaxNode): SymbolKind {
  const bases = statementsOf(node.childForFieldName("superclasses")).map((base) =>
    lastName(context, base.type === "subscript" ? base.childForFieldName("value") : base),
  );
  if (bases.some((base) => ENUMS.has(base))) return "enum";
  return bases.includes("Protocol") ? "interface" : "class";
}

class Walk {
  private readonly context: Context;
  private readonly stack: Frame[] = [];
  private readonly imports: Imported[] = [];
  private all: string[] | null = null;
  private isAllUnderstood = true;
  /** Dónde está cada `__all__` que ya se ha leído. */
  private readonly seenAll = new Set<number>();
  private assignments = 0;
  private hasConditional = false;
  private readonly constructors: { node: SyntaxNode; owner: Draft }[] = [];
  /** Las propiedades, y las que tienen `setter`. */
  private readonly properties = new Set<Draft>();
  private readonly written = new Set<Draft>();

  constructor(context: Context) {
    this.context = context;
  }

  run(root: SyntaxNode, signal: CancelSignal): Declarations {
    this.push([{ list: statementsOf(root), parent: null, loose: root.isError }]);
    for (let frame = this.stack.at(-1); frame && !signal.aborted; frame = this.stack.at(-1)) {
      const node = frame.list[frame.at];
      if (!node) {
        this.stack.pop();
        continue;
      }
      frame.at += 1;
      if (this.context.scan.misplaced.has(node.id)) continue;
      const { parent } = frame;
      // En lo roto, solo lo que está en la columna de su sitio.
      const column = node.startPosition.column;
      if (frame.loose && (parent ? column <= parent.span.startColumn : column !== 0)) continue;
      const { conditional } = frame;
      this.statement({ node, next: frame.list[frame.at], parent, conditional }, frame.loose);
    }
    for (const found of this.constructors) if (!signal.aborted) this.selfFields(found);
    for (const property of this.properties) {
      if (!this.written.has(property)) property.modifiers.push("readonly");
    }
    return { all: this.understoodAll(), imports: this.imports };
  }

  /**
   * `null` también si algo lo cambia donde no se ha leído (un bucle, una función) o si lo asignan dos
   * ramas distintas: no se sabe cuál vale.
   */
  private understoodAll(): string[] | null {
    if (!this.isAllUnderstood || (this.assignments > 1 && this.hasConditional)) return null;
    const { source, scan } = this.context;
    const isHidden = scan.allUses.some((at) => !this.seenAll.has(at) && changesAll(source, at));
    return isHidden ? null : this.all;
  }

  /** En orden: el primero queda arriba. */
  private push(frames: Omit<Frame, "at">[]): void {
    for (let at = frames.length - 1; at >= 0; at -= 1) {
      this.stack.push({ ...(frames[at] as Omit<Frame, "at">), at: 0 });
    }
  }

  private statement(statement: Statement, loose: boolean): void {
    const { node, parent } = statement;
    const isBranch = node.type === "if_statement" || node.type === "try_statement";
    const conditional = statement.conditional || isBranch;
    const blocks = (...nodes: (SyntaxNode | null | undefined)[]) => {
      this.push(
        nodes.map((block) => ({
          list: statementsOf(block ?? null),
          parent,
          loose,
          conditional,
        })),
      );
    };
    switch (node.type) {
      case "function_definition":
      case "class_definition":
        this.definition(statement, node, []);
        break;
      case "decorated_definition": {
        const definition = node.childForFieldName("definition");
        const decorators = node.namedChildren.filter((child) => child.type === "decorator");
        if (definition && !decorators.some((decorator) => decorator.hasError)) {
          this.definition(statement, definition, decorators);
        }
        break;
      }
      case "expression_statement":
        this.expression(statement);
        break;
      case "type_alias_statement":
        this.typeAlias(statement);
        break;
      case "if_statement": {
        // Lo de `if __name__ == "__main__"` no es del módulo (R4).
        const guarded = (clause: SyntaxNode) =>
          !parent && isMainGuard(this.context, clause.childForFieldName("condition"));
        const clauses = [node, ...node.childrenForFieldName("alternative")];
        blocks(
          ...clauses
            .filter((clause) => clause.type === "else_clause" || !guarded(clause))
            .map((clause) =>
              clause.childForFieldName(clause.type === "else_clause" ? "body" : "consequence"),
            ),
        );
        break;
      }
      case "try_statement":
        blocks(
          node.childForFieldName("body"),
          ...node.namedChildren
            .filter((child) => child.type.endsWith("_clause"))
            .map((clause) => blockOf(clause)),
        );
        break;
      case "with_statement":
        blocks(node.childForFieldName("body"));
        break;
      case "import_from_statement":
        if (!parent) this.importFrom(node);
        break;
      case "ERROR":
        this.push([{ list: statementsOf(node), parent, loose: true }]);
        break;
    }
  }

  private definition(statement: Statement, node: SyntaxNode, decorators: SyntaxNode[]): void {
    const { context } = this;
    const name = node.childForFieldName("name");
    const outer = statement.node;
    if (!name || hasBrokenHeader(node) || !startsLine(context, outer)) return;
    const found = decorators.map((decorator) => decoratorOf(context.source, decorator));
    if (node.type === "class_definition") this.classDefinition(statement, node, name, found);
    else this.functionDefinition(statement, node, name, found);
  }

  /** Lo que comparten las funciones, las clases y las propiedades. */
  private shared(statement: Statement, node: SyntaxNode, name: SyntaxNode, found: Decorator[]) {
    const { context } = this;
    const outer = statement.node;
    const colon = node.children.find((child) => child.type === ":");
    return {
      parent: statement.parent,
      name: context.text(name),
      visibility: visibilityOf(context, context.text(name)),
      nameSpan: spanOf(name),
      span: context.spanOf(outer),
      decorators: found.map(({ text }) => text),
      signature: context.line(node.startIndex, colon?.startIndex ?? node.startIndex),
      hash: {
        range: { start: outer.startIndex, end: context.endOf(outer) },
        prefix: "",
        shared: false,
      },
    };
  }

  private docBody(draft: Draft, node: SyntaxNode): void {
    const first = statementsOf(node.childForFieldName("body"))[0];
    const docstring = docstringOf(this.context.source, first);
    if (docstring) this.context.applyDocstring(draft, docstring);
  }

  private classDefinition(
    statement: Statement,
    node: SyntaxNode,
    name: SyntaxNode,
    found: Decorator[],
  ): void {
    const { context } = this;
    if (!context.hasRoom(statement.parent)) return;
    const draft = context.add({
      ...this.shared(statement, node, name, found),
      kind: kindOfClass(context, node),
      modifiers: modifiersOf(found),
      typeParameters: typeParameters(context.source, node),
      callable: null,
      valueType: null,
    });
    this.docBody(draft, node);
    const body = node.childForFieldName("body");
    this.push([{ list: statementsOf(body), parent: draft, loose: false }]);
  }

  private functionDefinition(
    statement: Statement,
    node: SyntaxNode,
    nameNode: SyntaxNode,
    found: Decorator[],
  ): void {
    const { context } = this;
    const { parent } = statement;
    const name = context.text(nameNode);
    if (parent) {
      const accessor = found.find((item) => item.isDotted && ACCESSORS.has(item.name));
      if (accessor || found.some((item) => PROPERTIES.has(item.name))) {
        this.property(statement, node, nameNode, found, accessor?.name ?? null);
        return;
      }
    }
    if (!context.hasRoom(parent)) return;

    const facts = context.scan.functions.get(node.id);
    const modifiers = modifiersOf(found);
    if (node.children.some((child) => child.type === "async")) modifiers.push("async");
    if (facts?.isGenerator) modifiers.push("generator");

    const parameters = parametersOf(context.source, node.childForFieldName("parameters"));
    const isStatic = found.some((item) => item.name === "staticmethod");
    const [first] = parameters;
    if (parent && !isStatic && first && !first.rest && ["self", "cls"].includes(first.name)) {
      parameters.shift();
    }

    let kind: SymbolKind = "function";
    if (parent) kind = name === "__init__" ? "constructor" : "method";
    const fields = this.shared(statement, node, nameNode, found);
    const draft = context.add({
      ...fields,
      kind,
      modifiers,
      typeParameters: typeParameters(context.source, node),
      callable: {
        parameters,
        returnType: typeText(context.source, node.childForFieldName("return_type")),
        throws: (facts?.raises ?? []).map((raise) => this.thrown(raise)),
        complexity: facts?.complexity ?? 1,
        lineCount: context.spanOf(node).endLine - node.startPosition.row,
      },
      valueType: null,
    });
    this.docBody(draft, node);
    if (parent && kind === "constructor") this.constructors.push({ node, owner: parent });
  }

  /** `raise X(…)` o `raise X`: un nombre con mayúscula es un tipo; lo demás no se sabe (R9). */
  private thrown(node: SyntaxNode): ThrownError {
    const { context } = this;
    let value: SyntaxNode | null = namedChildren(node)[0] ?? null;
    if (value?.id === node.childForFieldName("cause")?.id) value = null;
    // `raise (⏎ ValueError("x") ⏎)`.
    while (value?.type === "parenthesized_expression") value = firstChildOf(value);
    if (value?.type === "call") value = value.childForFieldName("function");
    const name = lastName(context, value);
    let at = 0;
    while (name[at] === "_") at += 1;
    const initial = name.charAt(at);
    const isType = initial !== initial.toLowerCase();
    const type = isType && value ? context.line(value.startIndex, value.endIndex) : null;
    return { type, span: context.spanOf(node) };
  }

  /** `@property` y sus `setter`: un solo símbolo. */
  private property(
    statement: Statement,
    node: SyntaxNode,
    nameNode: SyntaxNode,
    found: Decorator[],
    accessor: string | null,
  ): void {
    const { context } = this;
    const { parent } = statement;
    const known = context.member(parent, context.text(nameNode));
    let draft = known && this.properties.has(known) ? known : null;
    if (draft) {
      const outer = statement.node;
      draft.hash.more ??= [];
      draft.hash.more.push({ start: outer.startIndex, end: context.endOf(outer) });
    } else {
      if (!context.hasRoom(parent)) return;
      const modifiers = modifiersOf(found);
      if (node.children.some((child) => child.type === "async")) modifiers.push("async");
      draft = context.add({
        ...this.shared(statement, node, nameNode, found),
        kind: "property",
        modifiers,
        typeParameters: [],
        callable: null,
        valueType:
          accessor === "setter"
            ? null
            : typeText(context.source, node.childForFieldName("return_type")),
      });
      this.properties.add(draft);
    }
    if (accessor === "setter") this.written.add(draft);
    if (!draft.doc) this.docBody(draft, node);
  }

  private typeAlias({ node, next, parent }: Statement): void {
    const { context } = this;
    const written = node.childForFieldName("left");
    let left = written && firstChildOf(written);
    const right = node.childForFieldName("right");
    let parameters: string[] = [];
    if (left?.type === "generic_type") {
      const list = left.namedChildren.find((child) => child.type === "type_parameter");
      parameters = statementsOf(list ?? null).map((item) => context.text(item));
      left = firstChildOf(left);
    }
    if (left?.type !== "identifier" || !right || node.hasError) return;
    const name = context.text(left);
    if (context.member(parent, name) || !context.hasRoom(parent)) return;
    const draft = context.add({
      parent,
      kind: "type-alias",
      name,
      visibility: visibilityOf(context, name),
      nameSpan: spanOf(left),
      span: context.spanOf(node),
      modifiers: [],
      decorators: [],
      signature: context.line(node.startIndex, context.endOf(node)),
      typeParameters: parameters,
      callable: null,
      valueType: typeText(context.source, right),
      hash: {
        range: { start: node.startIndex, end: context.endOf(node) },
        prefix: "",
        shared: false,
      },
    });
    const docstring = docstringOf(context.source, next);
    if (docstring) context.applyDocstring(draft, docstring);
  }

  /** `self`, el nombre del primer parámetro del constructor, o `null` fuera de él. */
  private expression(statement: Statement, self: string | null = null): void {
    const nodes = statementsOf(statement.node);
    let sentence: Sentence | null = null;
    for (const node of nodes) {
      if (node.type === "assignment") {
        sentence ??= this.sentence(statement, nodes.length > 1);
        this.assignment(sentence, node, self);
      } else if (self !== null || statement.parent) continue;
      else if (node.type === "augmented_assignment") this.extendAll(node);
      else if (node.type === "call") this.callAll(node);
    }
  }

  private sentence(statement: Statement, isCrowded: boolean): Sentence {
    const range = { start: statement.node.startIndex, end: this.context.endOf(statement.node) };
    let written: string | null = null;
    let docstring = docstringOf(this.context.source, statement.next);
    return {
      statement,
      range,
      isCrowded,
      signature: () => {
        written ??= this.context.line(range.start, range.end);
        return written;
      },
      // El docstring es solo del primer nombre.
      takeDocstring: () => {
        const taken = docstring;
        docstring = null;
        return taken;
      },
    };
  }

  private importFrom(node: SyntaxNode): void {
    const { context } = this;
    const module = node.childForFieldName("module_name");
    if (!module || node.hasError) return;
    const from = context.text(module);
    const names = node
      .childrenForFieldName("name")
      .map((name) => context.text(name.childForFieldName("alias") ?? name));
    if (node.namedChildren.some((child) => child.type === "wildcard_import")) names.push("*");
    for (const name of names) this.imports.push({ name, from, at: node.startIndex });
  }

  private isAll(node: SyntaxNode | null): boolean {
    return node?.type === "identifier" && this.context.text(node) === "__all__";
  }

  /** Las cadenas de una lista o una tupla, con o sin paréntesis, o `null` si hay algo más. */
  private strings(node: SyntaxNode | null): string[] | null {
    const type = node?.type;
    if (!node || (type !== "list" && type !== "tuple" && type !== "expression_list")) return null;
    const found: string[] = [];
    for (const item of statementsOf(node)) {
      const value = literalValue(this.context.source, item);
      if (value === null) return null;
      found.push(value);
    }
    return found;
  }

  /** Lo que se le añade a un `__all__` que ya se entiende. */
  private append(names: readonly (string | null)[] | null): void {
    if (!this.all || !names || names.includes(null)) this.isAllUnderstood = false;
    else for (const name of names) this.all.push(name as string);
  }

  private extendAll(node: SyntaxNode): void {
    const left = node.childForFieldName("left");
    if (!left || !this.isAll(left)) return;
    this.seenAll.add(left.startIndex);
    const adds = node.children.some((child) => child.type === "+=");
    this.append(adds ? this.strings(node.childForFieldName("right")) : null);
  }

  private callAll(node: SyntaxNode): void {
    const written = node.childForFieldName("function");
    const object = written?.type === "attribute" ? written.childForFieldName("object") : null;
    if (!written || !object || !this.isAll(object)) return;
    this.seenAll.add(object.startIndex);
    const method = lastName(this.context, written);
    if (HARMLESS.has(method)) return;
    const [argument, other] = statementsOf(node.childForFieldName("arguments"));
    if (!argument || other) this.append(null);
    else if (method === "append") this.append([literalValue(this.context.source, argument)]);
    else if (method === "extend") this.append(this.strings(argument));
    else this.append(null);
  }

  /** `a = b = v`, `a, b = v`, `a: T` y, con `self`, `self.a = v`. */
  private assignment(sentence: Sentence, node: SyntaxNode, self: string | null): void {
    const targets: { left: SyntaxNode; type: SyntaxNode | null }[] = [];
    let value: SyntaxNode | null = node;
    // En bucle: `a=a=a=…` se anida sin fin.
    while (value?.type === "assignment") {
      const left: SyntaxNode | null = value.childForFieldName("left");
      const type: SyntaxNode | null = value.childForFieldName("type");
      const isBroken =
        left?.hasError ||
        type?.hasError ||
        value.children.some((child) => child.isError || child.isMissing);
      if (left && !isBroken) targets.push({ left, type });
      value = value.childForFieldName("right");
    }

    const names = targets.flatMap(({ left, type }) => {
      const single = left.type === "identifier" || left.type === "attribute";
      return this.namesIn(left, self).map((name) => ({
        name,
        left: single ? left : null,
        type: single && type ? (firstChildOf(type) ?? type) : null,
        annotation: single ? type : null,
      }));
    });
    const called =
      value?.type === "call" ? lastName(this.context, value.childForFieldName("function")) : "";
    const hash = {
      range: sentence.range,
      prefix: "",
      shared: names.length > 1 || sentence.isCrowded,
    };

    let isAll = false;
    for (const found of names) {
      if (this.isAll(found.name)) {
        this.seenAll.add(found.name.startIndex);
        // `x, __all__ = y`: no se sabe qué le toca.
        if (found.left === null) this.isAllUnderstood = false;
        else isAll = true;
      }
      this.variable({
        ...found,
        sentence,
        value,
        self,
        hash: { ...hash },
        isAliasCall: ALIAS_CALLS.has(called),
        // Con varios nombres, una lambda no es de ninguno: sus parámetros se repetirían en todos.
        isLambda: value?.type === "lambda" && names.length === 1,
      });
    }
    // Una sola vez por sentencia: la lista puede ser enorme.
    if (isAll && value && self === null && !sentence.statement.parent) {
      this.all = this.strings(value);
      this.isAllUnderstood = this.all !== null;
      this.assignments += 1;
      this.hasConditional ||= sentence.statement.conditional === true;
    }
  }

  /** Los nombres que declara lo que va a la izquierda de un `=`. */
  private namesIn(left: SyntaxNode, self: string | null): SyntaxNode[] {
    const found: SyntaxNode[] = [];
    const stack = [left];
    for (let node = stack.pop(); node; node = stack.pop()) {
      if (node.type === "identifier") {
        if (self === null) found.push(node);
      } else if (node.type === "attribute") {
        const object = node.childForFieldName("object");
        const name = node.childForFieldName("attribute");
        const isOwn = object?.type === "identifier" && self !== null;
        if (name && isOwn && this.context.text(object) === self) found.push(name);
      } else if (node.type !== "subscript") {
        const children = statementsOf(node);
        for (let at = children.length - 1; at >= 0; at -= 1) stack.push(children[at] as SyntaxNode);
      }
    }
    return found;
  }

  private variable(input: Variable): void {
    const { context } = this;
    const { sentence, name: nameNode, value, type, self } = input;
    const { statement } = sentence;
    const { parent } = statement;
    const name = context.text(nameNode);
    const known = context.member(parent, name);
    if (known) {
      const last = known.hash.more?.at(-1) ?? known.hash.range;
      // `a = a = 1` es una sola sentencia: apuntarla otra vez repetiría su texto.
      if (self === null && last.start !== sentence.range.start) {
        known.hash.more ??= [];
        known.hash.more.push(sentence.range);
      }
      // `x = None` y, más abajo, `x: int = 1`: el tipo es el que se escriba.
      if (known.valueType === null && input.annotation && VARIABLES.has(known.kind) && input.left) {
        known.valueType = typeText(context.source, type);
        known.signature = context.line(input.left.startIndex, input.annotation.endIndex);
      }
      const docstring = sentence.takeDocstring();
      if (!known.doc && docstring && VARIABLES.has(known.kind))
        context.applyDocstring(known, docstring);
      return;
    }
    if (!context.hasRoom(parent)) return;

    const kind = this.kindOf(input, name);
    const lambda = kind === "function" ? value : null;
    const docstring = sentence.takeDocstring();
    let signature = name;
    let valueType = typeText(context.source, type);
    if (kind === "type-alias") {
      signature = sentence.signature();
      if (value) valueType = typeText(context.source, value);
    } else if (lambda) {
      const colon = lambda.children.find((child) => child.type === ":");
      signature = context.line(statement.node.startIndex, colon?.startIndex ?? lambda.startIndex);
    } else if (input.left) {
      const end = input.annotation?.endIndex ?? input.left.endIndex;
      signature = context.line(input.left.startIndex, end);
    }
    const facts = lambda ? context.scan.functions.get(lambda.id) : undefined;
    const draft = context.add({
      parent,
      kind,
      name,
      visibility: visibilityOf(context, name),
      nameSpan: spanOf(nameNode),
      span: context.spanOf(statement.node),
      modifiers: [],
      decorators: [],
      signature,
      typeParameters: [],
      callable: lambda
        ? {
            parameters: parametersOf(context.source, lambda.childForFieldName("parameters")),
            returnType: null,
            throws: [],
            complexity: facts?.complexity ?? 1,
            lineCount: context.spanOf(lambda).endLine - lambda.startPosition.row,
          }
        : null,
      valueType: lambda ? null : valueType,
      hash: input.hash,
    });
    if (docstring) context.applyDocstring(draft, docstring);
  }

  private kindOf(input: Variable, name: string): SymbolKind {
    const { context } = this;
    const { sentence, value, type, left, self, isAliasCall, isLambda } = input;
    const { parent } = sentence.statement;
    if (self !== null) return "field";
    // `Final`, `typing.Final[int]`: el nombre, sin lo que va entre corchetes.
    const head = type ? context.text(type).split("[", 1)[0]?.trim() : "";
    const annotation = head?.slice(head.lastIndexOf(".") + 1);
    if (annotation === "TypeAlias" || isAliasCall) return "type-alias";
    if (parent) {
      const isValue = parent.kind === "enum" && value !== null && !name.startsWith("_");
      return isValue ? "enum-member" : "field";
    }
    if (isLambda && left?.type === "identifier") return "function";
    const isShouting = name === name.toUpperCase() && name !== name.toLowerCase();
    return isShouting || annotation === "Final" ? "constant" : "variable";
  }

  /** Los `self.x` de `__init__` que no están ya en el cuerpo de la clase. */
  private selfFields({ node, owner }: { node: SyntaxNode; owner: Draft }): void {
    const { context } = this;
    let first = statementsOf(node.childForFieldName("parameters"))[0];
    if (first?.type === "typed_parameter") first = firstChildOf(first) ?? undefined;
    if (first?.type !== "identifier") return;
    const self = context.text(first);

    // En el orden del código: el primero que declara un atributo es el que manda.
    const stack: { node: SyntaxNode; next: SyntaxNode | undefined }[] = [];
    const enter = (block: SyntaxNode | null) => {
      const children = statementsOf(block);
      for (let at = children.length - 1; at >= 0; at -= 1) {
        stack.push({ node: children[at] as SyntaxNode, next: children[at + 1] });
      }
    };
    enter(node.childForFieldName("body"));
    for (let item = stack.pop(); item; item = stack.pop()) {
      const { node: child, next } = item;
      // Lo de `if`, `for`, `try` o `match`, pero no lo de una función o una clase de dentro.
      if (child.type === "expression_statement") {
        if (context.scan.misplaced.has(child.id)) continue;
        this.expression({ node: child, next, parent: owner }, self);
      } else if (child.type === "block" || child.type.endsWith("_clause")) enter(child);
      else if (child.type.endsWith("_statement")) enter(child);
    }
  }
}

/** Lo que es de la sentencia entera, para calcularlo una sola vez aunque declare miles de nombres. */
interface Sentence {
  statement: Statement;
  range: { start: number; end: number };
  /** Lleva más de una cosa separada por comas. */
  isCrowded: boolean;
  signature: () => string;
  takeDocstring: () => ReturnType<typeof docstringOf>;
}

interface Variable {
  sentence: Sentence;
  name: SyntaxNode;
  /** Lo de la izquierda, si es solo ese nombre. */
  left: SyntaxNode | null;
  type: SyntaxNode | null;
  annotation: SyntaxNode | null;
  value: SyntaxNode | null;
  self: string | null;
  hash: { range: { start: number; end: number }; prefix: string; shared: boolean };
  isAliasCall: boolean;
  isLambda: boolean;
}

export const declare = (context: Context, root: SyntaxNode, signal: CancelSignal): Declarations =>
  new Walk(context).run(root, signal);
