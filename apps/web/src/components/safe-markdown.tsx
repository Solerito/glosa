/**
 * Único sitio que convierte Markdown en HTML. `markdown-it` sin HTML y, después, DOMPurify con una
 * lista cerrada. El resultado se mete como nodos, sin volver a interpretar texto. No hay imágenes, y
 * los enlaces relativos no se pueden seguir: abrirlos mandaría el nombre al servidor.
 */
"use client";

import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { markdownTexts } from "../texts/es-readme";
import { Button } from "./button";

const texts = markdownTexts;

const TAGS = [
  // `span` solo lo escribe la regla de las imágenes: sin HTML, el texto no puede.
  ..."h1 h2 h3 h4 h5 h6 p a ul ol li blockquote pre code em strong s span".split(" "),
  ..."table thead tbody tr th td hr br".split(" "),
];
const ATTRIBUTES = ["href", "title", "start", "align"];
/** Con `//`: `https:archivo` sería relativo a esta web. */
const OUTSIDE = /^(?:https?:\/\/|mailto:)/i;
const FOLLOWABLE = /^(?:https?:\/\/|mailto:|#)/i;

type Render = (source: string, headingOffset: number) => DocumentFragment;

export interface Heading {
  /** En qué línea del texto empieza. */
  line: number;
  /** Como texto. Se calcula al pedirlo: puede haber miles. */
  text: () => string;
}

let ready: Render | undefined;
let headings: ((source: string) => Heading[]) | undefined;
let loading: Promise<Render> | undefined;

/** Se descargan al necesitarlos, o al abrir un proyecto para que sigan estando sin red. */
export function loadMarkdown(): Promise<Render> {
  if (loading) return loading;
  loading = Promise.all([import("markdown-it"), import("dompurify")]).then(
    ([{ default: MarkdownIt }, { default: purify }]) => {
      const markdown = new MarkdownIt({ html: false });
      markdown.renderer.rules.image = (tokens, index, options, env, renderer) => {
        const alt = renderer.renderInlineAsText(tokens[index]?.children ?? [], options, env);
        return `<span><em>${markdown.utils.escapeHtml(texts.image(alt))}</em></span>`;
      };
      // La alineación de las tablas sale como `style`, que la CSP no admite.
      markdown.core.ruler.push("align-without-style", (state) => {
        for (const token of state.tokens) {
          const style = token.attrGet("style");
          if (typeof style !== "string") continue;
          token.attrs = (token.attrs ?? []).filter(([name]) => name !== "style");
          token.attrPush(["align", style.replace("text-align:", "")]);
        }
      });
      headings = (source) => {
        // Como lo normaliza `markdown-it`, y sin la marca de orden, que taparía el primer título.
        const plain = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
        const env = {};
        const tokens: ReturnType<typeof markdown.parse> = [];
        // Solo la estructura: ni se dibuja ni se mira lo que hay dentro de cada párrafo.
        markdown.block.parse(plain, markdown, env, tokens);
        return tokens.flatMap((token, at) => {
          const written = tokens[at + 1]?.content ?? "";
          if (token.type !== "heading_open" || written.trim() === "") return [];
          const read = () =>
            (markdown.parseInline(written, env)[0]?.children ?? [])
              .map(({ type, content, children }) => {
                if (type === "text" || type === "code_inline") return content;
                if (type !== "image") return type.endsWith("break") ? " " : "";
                const alt = markdown.renderer.renderInlineAsText(
                  children ?? [],
                  markdown.options,
                  env,
                );
                return texts.image(alt);
              })
              .join("");
          return { line: token.map?.[0] ?? 0, text: read };
        });
      };
      const render: Render = (source, headingOffset) => {
        const fragment = purify.sanitize(markdown.render(source), {
          ALLOWED_TAGS: TAGS,
          ALLOWED_ATTR: ATTRIBUTES,
          ALLOW_DATA_ATTR: false,
          ALLOW_ARIA_ATTR: false,
          ALLOWED_URI_REGEXP: FOLLOWABLE,
          // Sin esto, la expresión de arriba se les aplica y se pierden.
          ADD_URI_SAFE_ATTR: ["start", "align"],
          RETURN_DOM_FRAGMENT: true,
        }) as DocumentFragment;
        finish(fragment, headingOffset);
        return fragment;
      };
      ready = render;
      return render;
    },
  );
  // Si falla la descarga, se puede reintentar.
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}

/** Los títulos que lleva un texto, tal como los vería la vista previa. */
export async function readHeadings(source: string): Promise<Heading[]> {
  await loadMarkdown();
  return headings?.(source) ?? [];
}

/** El nombre de un título para los enlaces `#`, como en GitHub: las imágenes no cuentan. */
function slug(heading: Element) {
  const copy = heading.cloneNode(true) as Element;
  for (const image of copy.querySelectorAll("span")) image.remove();
  return (copy.textContent ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replaceAll(" ", "-");
}

/** Como en GitHub: el segundo «Uso» de todo lo que se ve es `uso-1`. */
function headingNamed(scope: Element, wanted: string) {
  const used = new Map<string, number>();
  for (const heading of scope.querySelectorAll<HTMLElement>("[data-anchor]")) {
    const base = heading.dataset.anchor ?? "";
    let count = used.get(base) ?? 0;
    let name = base;
    while (used.has(name)) name = `${base}-${++count}`;
    used.set(base, count);
    if (name !== base) used.set(name, 0);
    if (name === wanted) return heading;
  }
  return undefined;
}

function follow(event: Event, link: HTMLAnchorElement) {
  // La dirección de la página no cambia: ahí está el estado de la aplicación.
  event.preventDefault();
  let wanted = (link.getAttribute("href") ?? "").slice(1);
  try {
    wanted = decodeURIComponent(wanted);
  } catch {
    // Mal escrito: se busca tal cual.
  }
  const scope = link.closest("[data-markdown-scope]") ?? link.closest("[data-markdown]");
  const found = scope ? headingNamed(scope, wanted.toLowerCase()) : undefined;
  if (!found) return;
  found.tabIndex = -1;
  found.focus({ preventScroll: true });
  found.scrollIntoView();
}

const hidden = (document: Document, text: string) => {
  const span = document.createElement("span");
  span.className = "sr-only";
  span.textContent = ` ${text}`;
  return span;
};

/** Lo que se añade a lo ya saneado: enlaces, títulos y bloques que se desplazan. */
function finish(fragment: DocumentFragment, headingOffset: number) {
  const own = fragment.ownerDocument;
  // Sin saltos de nivel respecto a la página, lo escriba quien lo escriba.
  let previous = headingOffset + 1;
  for (const old of fragment.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const written = Number(old.tagName[1]);
    const level = Math.min(written + headingOffset, previous + 1, 6);
    previous = level;
    const heading = own.createElement(`h${level}`);
    heading.dataset.level = String(written);
    // Con `data-` y no con `id`: un título no puede chocar con la página.
    heading.dataset.anchor = slug(old);
    heading.append(...old.childNodes);
    old.replaceWith(heading);
  }

  for (const link of fragment.querySelectorAll("a")) {
    const href = link.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      link.addEventListener("click", (event) => follow(event, link));
      link.addEventListener("auxclick", (event) => event.preventDefault());
    } else if (OUTSIDE.test(href)) {
      link.target = "_blank";
      link.rel = "noreferrer noopener";
      link.referrerPolicy = "no-referrer";
      link.append(hidden(own, texts.newTab));
    } else {
      const dead = own.createElement("span");
      dead.className = "md-nolink";
      dead.title = texts.noLink;
      dead.append(...link.childNodes, hidden(own, texts.noLink));
      link.replaceWith(dead);
    }
  }

  // El código no se traduce.
  for (const code of fragment.querySelectorAll("code, pre")) code.setAttribute("translate", "no");

  for (const block of fragment.querySelectorAll("table, pre")) {
    const frame = own.createElement("div");
    frame.className = "md-scroll";
    frame.tabIndex = 0;
    frame.setAttribute("role", "group");
    frame.setAttribute("aria-label", block.tagName === "PRE" ? texts.code : texts.table);
    block.replaceWith(frame);
    frame.append(block);
  }
}

export function SafeMarkdown({
  source,
  headingOffset = 0,
}: {
  source: string;
  headingOffset?: number;
}): ReactNode {
  const node = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "shown" | "failed">(ready ? "shown" : "loading");
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` vuelve a pedirlo.
  useLayoutEffect(() => {
    let alive = true;
    const paint = (render: Render) => {
      if (!alive) return;
      node.current?.replaceChildren(render(source, headingOffset));
      setState("shown");
    };
    if (ready) paint(ready);
    else {
      setState("loading");
      loadMarkdown().then(paint, () => alive && setState("failed"));
    }
    return () => {
      alive = false;
    };
  }, [source, headingOffset, attempt]);

  return (
    <>
      {state === "loading" && <p className="text-faded">{texts.loading}</p>}
      {state === "failed" && (
        <div className="space-y-2">
          <p role="alert">{texts.failed}</p>
          <Button onClick={() => setAttempt((count) => count + 1)}>{texts.retry}</Button>
        </div>
      )}
      {/* React no toca sus hijos: los pone el efecto. */}
      <div ref={node} className="markdown" data-markdown="" />
    </>
  );
}
