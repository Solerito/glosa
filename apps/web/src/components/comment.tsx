import type { DocComment } from "@glosa/engine";
import type { ReactNode } from "react";
import { type Inline, parseComment, parseInline } from "../project/comment";

/** Dónde lleva un `{@link X}`; `null` si no hay un único símbolo con ese nombre. */
export type Resolve = (name: string, label: ReactNode) => ReactNode | null;

function parts(list: Inline[], resolve?: Resolve): ReactNode[] {
  return list.map((part, index) => {
    // biome-ignore-start lint/suspicious/noArrayIndexKey: salen de un texto que no cambia.
    if (part.kind === "text") return <span key={index}>{part.text}</span>;
    if (part.kind === "code") {
      return (
        <code key={index} className="font-mono text-sm" translate="no">
          {part.text}
        </code>
      );
    }
    if (part.kind === "block") return <CodeSample key={index} text={part.text} />;
    if (part.kind === "sublist") {
      return (
        <ul key={index} className="list-disc pl-5">
          {part.items.map((item, at) => (
            <li key={at} className="whitespace-pre-line">
              {parts(item, resolve)}
            </li>
          ))}
        </ul>
      );
    }
    const label = <span translate="no">{part.label}</span>;
    return <span key={index}>{resolve?.(part.target, label) ?? label}</span>;
    // biome-ignore-end lint/suspicious/noArrayIndexKey: salen de un texto que no cambia.
  });
}

function CodeSample({ text }: { text: string }) {
  return (
    <pre className="code-sample" translate="no">
      {text}
    </pre>
  );
}

/** Una sola línea: la descripción de un parámetro o de un error. */
export function InlineText({ text, resolve }: { text: string; resolve?: Resolve }) {
  return <>{parts(parseInline(text), resolve)}</>;
}

export function Comment({
  text,
  resolve,
  format,
}: {
  text: string;
  resolve?: Resolve;
  /** El del comentario: en los XML, el código pegado a un elemento de lista es suyo. */
  format?: DocComment["format"];
}) {
  return (
    <div className="space-y-3 [overflow-wrap:anywhere]">
      {parseComment(text, format === "xml").map((block, index) => {
        // biome-ignore-start lint/suspicious/noArrayIndexKey: salen de un texto que no cambia.
        if (block.kind === "paragraph") return <p key={index}>{parts(block.parts, resolve)}</p>;
        if (block.kind === "code") {
          return <CodeSample key={index} text={block.text} />;
        }
        const List = block.ordered ? "ol" : "ul";
        return (
          <List
            key={index}
            start={block.start}
            className={`pl-5 ${block.ordered ? "list-decimal" : "list-disc"}`}
          >
            {block.items.map((item, at) => (
              <li key={at} className="whitespace-pre-line">
                {parts(item, resolve)}
              </li>
            ))}
          </List>
        );
        // biome-ignore-end lint/suspicious/noArrayIndexKey: salen de un texto que no cambia.
      })}
    </div>
  );
}
