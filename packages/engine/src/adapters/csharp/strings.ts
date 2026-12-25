// El texto de una ruta tal como está escrito: literales, concatenaciones, huecos y constantes. Los
// parámetros salen como `:id` y `*ruta` (R17); el valor de una constante lo pone el enlazador.

import { codeOf, MAX_PATH } from "../shared/route-path";
import type { SyntaxNode } from "../shared/source";
import type { PathPiece, RouteTemplate } from "../types";
import { argumentsOf, childrenOf, textOf, unwrap, valueNodeOf } from "./nodes";

/** Trozos que se miran de una ruta. */
const MAX_PIECES = 100;

const isName = (text: string) => /^[\p{L}\p{N}_@]+(\.[\p{L}\p{N}_@]+)*$/u.test(text);

/** `{id:int}`, `{id?}` e `{id=1}` son `:id`; `{*r}` y `{**r}`, `*r`. Una pasada. */
function normalize(text: string): string {
  let out = "";
  let from = 0;
  for (let open = text.indexOf("{"); open >= 0; open = text.indexOf("{", from)) {
    let depth = 1;
    let at = open + 1;
    for (; at < text.length && depth > 0; at += 1) {
      if (text[at] === "{") depth += 1;
      else if (text[at] === "}") depth -= 1;
    }
    if (depth > 0) break;
    let inner = open + 1;
    let isRest = false;
    while (text[inner] === "*") {
      isRest = true;
      inner += 1;
    }
    let end = inner;
    while (end < at - 1 && !":?=".includes(text[end] as string)) end += 1;
    out += text.slice(from, open) + (isRest ? "*" : ":") + text.slice(inner, end);
    from = at;
  }
  return out + text.slice(from);
}

type Part = { text: string } | { ref: string; code: string } | { code: string };

/** Lo que hay entre las comillas de una cadena sin huecos. */
function literal(source: string, node: SyntaxNode): string {
  let text = "";
  for (const child of node.namedChildren) {
    const written = textOf(source, child);
    if (child.type === "string_literal_content" || child.type === "raw_string_content") {
      text += written;
    } else if (child.type === "escape_sequence") {
      text += written === '""' ? '"' : written.slice(1);
    }
    if (text.length > MAX_PATH) break;
  }
  return text;
}

const LITERALS: ReadonlySet<string> = new Set([
  "string_literal",
  "verbatim_string_literal",
  "raw_string_literal",
]);

export const isText = (node: SyntaxNode): boolean =>
  LITERALS.has(node.type) || node.type === "interpolated_string_expression";

/** `nameof(A.B)` vale `B`; `null`: no es un `nameof` que se pueda leer. */
function nameofOf(source: string, node: SyntaxNode): string | null {
  if (node.type !== "invocation_expression") return null;
  const called = node.childForFieldName("function");
  if (called?.type !== "identifier" || textOf(source, called) !== "nameof") return null;
  const [argument] = argumentsOf(node.childForFieldName("arguments"));
  const value = argument && valueNodeOf(argument);
  if (!value || value.endIndex - value.startIndex > MAX_PATH) return null;
  const text = textOf(source, value).replaceAll("@", "");
  return isName(text) ? text.slice(text.lastIndexOf(".") + 1) : null;
}

function partsOf(source: string, node: SyntaxNode): Part[] {
  const parts: Part[] = [];
  const named = (at: SyntaxNode): Part => {
    const text = at.endIndex - at.startIndex > MAX_PATH ? "" : textOf(source, at);
    const code = codeOf(source, at);
    return isName(text) ? { ref: text.replaceAll("@", ""), code } : { code };
  };
  const pending: SyntaxNode[] = [node];
  for (let at = pending.pop(); at; at = pending.pop()) {
    if (parts.length >= MAX_PIECES) {
      parts.push({ code: "…" });
      break;
    }
    const inner = unwrap(at);
    if (!inner) continue;
    const word = nameofOf(source, inner);
    if (word !== null) parts.push({ text: word });
    else if (LITERALS.has(inner.type)) parts.push({ text: literal(source, inner) });
    else if (inner.type === "interpolated_string_expression") {
      for (const child of childrenOf(inner)) {
        if (child.type === "string_content") {
          const written = textOf(source, child).slice(0, MAX_PATH);
          parts.push({ text: written.replaceAll("{{", "{").replaceAll("}}", "}") });
        } else if (child.type === "interpolation") {
          const value = childrenOf(child).find((one) => one.type !== "interpolation_brace");
          if (!value) continue;
          const word = nameofOf(source, value);
          parts.push(word === null ? named(value) : { text: word });
        }
        if (parts.length >= MAX_PIECES) break;
      }
    } else if (inner.type === "binary_expression") {
      const left = inner.childForFieldName("left");
      const right = inner.childForFieldName("right");
      const isSum = inner.children.some((child) => child.type === "+");
      if (isSum && left && right) pending.push(right, left);
      else parts.push({ code: codeOf(source, inner) });
    } else parts.push(named(inner));
  }
  return parts;
}

/** `isHidden`: el nombre lo tapa algo local, y lo que valga la constante no se sabe. */
export function templateOf(
  source: string,
  node: SyntaxNode,
  isHidden: (name: string) => boolean = () => false,
): RouteTemplate {
  const pieces: PathPiece[] = [];
  let raw = "";
  let text = "";
  const flush = () => {
    if (text !== "") pieces.push({ text: normalize(text) });
    text = "";
  };
  for (const part of partsOf(source, node)) {
    if ("text" in part) {
      text += part.text;
      raw += part.text;
    } else {
      flush();
      // Sin nombre que buscar: un trozo que no se conoce.
      const ref = "ref" in part ? part.ref : "";
      pieces.push({ ref: isHidden(ref.split(".", 1)[0] as string) ? "" : ref, code: part.code });
      raw += `{${part.code}}`;
    }
    if (raw.length > MAX_PATH) {
      text = text.slice(0, MAX_PATH);
      break;
    }
  }
  flush();
  return { pieces, raw: raw.slice(0, MAX_PATH) };
}
