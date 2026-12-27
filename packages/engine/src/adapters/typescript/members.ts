// Los miembros de una clase, de una interfaz o de un tipo objeto y de un enum.
import type { SymbolKind, Visibility } from "../../model/project";
import {
  callableOf,
  isAccessor,
  modifiersOf,
  parameterNodes,
  typeParameters,
  typeText,
} from "./callable";
import type { Context, Draft } from "./context";
import { contaminated, headerBroken } from "./errors";
import { namedChildren, nameSpanOf, rangeOf, type SyntaxNode, spanOf, unwrap } from "./source";

const NONE: ReadonlySet<number> = new Set();
const FUNCTION_VALUES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "generator_function",
]);
const flagsOf = (context: Context, body: SyntaxNode) =>
  body.hasError ? contaminated(context.source, body.children) : NONE;

const childOfType = (node: SyntaxNode, type: string) =>
  node.children.find((child) => child.type === type) ?? null;

function visibilityOf(context: Context, node: SyntaxNode, name: SyntaxNode): Visibility {
  const written = childOfType(node, "accessibility_modifier");
  if (written) return context.text(written) as Visibility;
  return name.type === "private_property_identifier" ? "private" : "public";
}

interface Member {
  node: SyntaxNode;
  owner: Draft;
  kind: SymbolKind;
  /** El nodo cuyo texto es el nombre. */
  name: SyntaxNode;
  visibility: Visibility;
  decorators: SyntaxNode[];
  /** Donde acaba la firma: el cuerpo o el valor. */
  headerEnd?: number | undefined;
  extra?: Partial<Pick<Draft, "callable" | "typeParameters" | "valueType" | "modifiers">>;
}

function addMember(context: Context, member: Member): void {
  const { node, owner, name, decorators } = member;
  const first = decorators[0] ?? node;
  const inner = node.children.find(
    (child) => child.type !== "decorator" && child.type !== "comment",
  );
  const declarationStart = decorators.length > 0 ? (inner ?? node).startIndex : node.startIndex;
  const nameSpan = nameSpanOf(name);
  const paramDecorators = parameterNodes(node).flatMap((param) =>
    childrenOfType(param, "decorator"),
  );
  const cut = [...decorators, ...paramDecorators];
  const start = first.startIndex;
  context.add(
    {
      parent: owner,
      member: member.visibility,
      exportKeyword: false,
      kind: member.kind,
      name: context.source.slice(nameSpan.startOffset, nameSpan.endOffset),
      nameSpan,
      span: { ...context.spanOf(node), ...startOf(first) },
      modifiers: [],
      decorators: decorators.map((decorator) => context.text(decorator)),
      signature: context.line(start, member.headerEnd ?? context.endOf(node), cut.map(rangeOf)),
      typeParameters: [],
      callable: null,
      valueType: null,
      hash: { range: { start, end: context.endOf(node) }, prefix: "", shared: false },
      doc: null,
      ...member.extra,
    },
    context.docAt(start, declarationStart, decorators),
  );
}

function startOf(node: SyntaxNode) {
  const { startLine, startColumn, startOffset } = spanOf(node);
  return { startLine, startColumn, startOffset };
}

const childrenOfType = (node: SyntaxNode, type: string) =>
  node.children.filter((child) => child.type === type);

/** Método, constructor, `get` o `set`, con cuerpo o solo firma. */
function method(
  context: Context,
  node: SyntaxNode,
  owner: Draft,
  decorators: SyntaxNode[],
  inClass: boolean,
): void {
  const name = node.childForFieldName("name");
  const body = node.childForFieldName("body");
  if (!name || headerBroken(node, body) || !context.hasRoom(owner)) return;

  const accessor = isAccessor(node);
  const modifiers = modifiersOf(node);
  const isConstructor =
    inClass && !accessor && !modifiers.includes("static") && context.text(name) === "constructor";
  const callable = callableOf(context, node);
  let valueType = null;
  if (accessor) valueType = callable.returnType ?? callable.parameters[0]?.type ?? null;
  addMember(context, {
    node,
    owner,
    kind: accessor ? "property" : isConstructor ? "constructor" : "method",
    name,
    visibility: visibilityOf(context, node, name),
    decorators,
    headerEnd: body?.startIndex,
    extra: {
      modifiers,
      typeParameters: typeParameters(context, node),
      callable: accessor ? null : callable,
      valueType,
    },
  });
  const draft = context.drafts.at(-1);
  if (draft?.callable) context.owners.set(node.id, draft);
  // TypeScript solo deja declarar campos en el constructor que tiene cuerpo.
  if (isConstructor && body) parameterProperties(context, node, owner);
}

/** `constructor(private a: string)` declara un campo. */
function parameterProperties(context: Context, method: SyntaxNode, owner: Draft): void {
  for (const node of parameterNodes(method)) {
    const written = node.children.some((child) =>
      ["accessibility_modifier", "readonly", "override_modifier"].includes(child.type),
    );
    const name = written ? node.childForFieldName("pattern") : null;
    if (name?.type !== "identifier" || !context.hasRoom(owner)) continue;
    const decorators = childrenOfType(node, "decorator");
    const value = node.childForFieldName("value");
    addMember(context, {
      node,
      owner,
      kind: "field",
      name,
      visibility: visibilityOf(context, node, name),
      decorators,
      headerEnd: value?.startIndex,
      extra: {
        modifiers: modifiersOf(node),
        valueType: typeText(context, node.childForFieldName("type")),
      },
    });
  }
}

function field(context: Context, node: SyntaxNode, owner: Draft, outer: SyntaxNode[]): void {
  const name = node.childForFieldName("name") ?? node.childForFieldName("property");
  const value = node.childForFieldName("value");
  if (!name || headerBroken(node, value) || value?.isError || !context.hasRoom(owner)) return;
  addMember(context, {
    node,
    owner,
    kind: "field",
    name,
    visibility: visibilityOf(context, node, name),
    // En un campo van dentro del nodo.
    decorators: [...outer, ...childrenOfType(node, "decorator")],
    headerEnd: value?.startIndex,
    extra: {
      modifiers: modifiersOf(node),
      valueType: typeText(context, node.childForFieldName("type")),
    },
  });
  const draft = context.drafts.at(-1);
  if (draft && value && FUNCTION_VALUES.has(unwrap(value).type)) draft.holdsFunction = true;
}

const CLASS_METHODS = new Set([
  "method_definition",
  "method_signature",
  "abstract_method_signature",
]);
const CLASS_FIELDS = new Set(["public_field_definition", "field_definition"]);

export function classMembers(context: Context, body: SyntaxNode, owner: Draft): void {
  const broken = flagsOf(context, body);
  let decorators: SyntaxNode[] = [];
  for (const node of body.children) {
    const { type } = node;
    if (type === "comment") continue;
    if (type === "decorator") {
      decorators.push(node);
      continue;
    }
    if (!broken.has(node.id)) {
      // En JavaScript van dentro del método y en TypeScript, delante.
      if (CLASS_METHODS.has(type)) {
        const all = [...decorators, ...childrenOfType(node, "decorator")];
        method(context, node, owner, all, true);
      } else if (CLASS_FIELDS.has(type)) field(context, node, owner, decorators);
    }
    decorators = [];
  }
}

/** Las firmas sin nombre, `(a): b` y `[k: string]: T`, no son símbolos (R4). */
export function typeMembers(context: Context, body: SyntaxNode, owner: Draft): void {
  const broken = flagsOf(context, body);
  for (const node of body.children) {
    if (broken.has(node.id)) continue;
    if (node.type === "method_signature") method(context, node, owner, [], false);
    else if (node.type === "property_signature") {
      const name = node.childForFieldName("name");
      if (!name || headerBroken(node) || !context.hasRoom(owner)) continue;
      addMember(context, {
        node,
        owner,
        kind: "property",
        name,
        visibility: "public",
        decorators: [],
        extra: {
          modifiers: modifiersOf(node),
          valueType: typeText(context, node.childForFieldName("type")),
        },
      });
    } else if (node.type === "construct_signature") {
      const keyword = childOfType(node, "new");
      if (!keyword || headerBroken(node) || !context.hasRoom(owner)) continue;
      addMember(context, {
        node,
        owner,
        kind: "constructor",
        name: keyword,
        visibility: "public",
        decorators: [],
        extra: {
          typeParameters: typeParameters(context, node),
          callable: callableOf(context, node),
        },
      });
    }
  }
}

export function enumMembers(context: Context, body: SyntaxNode, owner: Draft): void {
  const broken = flagsOf(context, body);
  for (const node of namedChildren(body)) {
    if (broken.has(node.id) || node.isError || headerBroken(node)) continue;
    const name = node.type === "enum_assignment" ? node.childForFieldName("name") : node;
    if (!name || !context.hasRoom(owner)) continue;
    addMember(context, {
      node,
      owner,
      kind: "enum-member",
      name,
      visibility: "public",
      decorators: [],
    });
  }
}
