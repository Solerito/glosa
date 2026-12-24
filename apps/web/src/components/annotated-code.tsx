"use client";

import {
  memo,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { annotatedTexts } from "../texts/es-reference";
import { braceLanes, bracePath, orderNotes, placeInMargin } from "./place-notes";

export interface CodeNote {
  /** Única entre las notas del bloque. */
  id: string;
  startLine: number;
  endLine: number;
  body: ReactNode;
}

export interface CodeLine {
  segments: { text: string; tone: "plain" | "quiet" | "strong" }[];
  /** Sus letras, si se sabe sin calcular los trozos. */
  length?: number;
}

export interface AnnotatedCodeProps {
  lines: CodeLine[];
  /** El número de la primera línea que se enseña. */
  firstLine: number;
  notes: CodeNote[];
  label: string;
  /** Una línea señalada desde fuera. */
  markedLine?: number;
}

/**
 * Un archivo largo se pinta por tramos, al acercarse a la pantalla: diez mil líneas de golpe dejan
 * la página parada. El hueco de cada tramo mide lo mismo que sus líneas.
 */
const CHUNK = 100;
const CHUNKED_FROM = 300;
/** `line-height` de `.annotated-code`, en rem. */
const LINE_REM = 1.5;

const TONES = { plain: undefined, quiet: "text-faded", strong: "font-bold" } as const;
/** En rem, para que crezcan con la letra. `GUTTER` es `--gutter`. */
const GUTTER = 3.5;
/** Más que lo que el botón del rango sobresale por arriba de su nota (`-mt-5`). */
const NOTE_GAP = 1.5;
const LANE = 9;
/** Ancho mínimo, en letras, para que el código y el margen quepan uno junto a otro. */
const MIN_EM_FOR_MARGIN = 34;

export function AnnotatedCode({ lines, firstLine, notes, label, markedLine }: AnnotatedCodeProps) {
  const id = useId();
  const [active, setActive] = useState<string | null>(null);
  const [braces, setBraces] = useState<Record<string, string>>({});
  /** Los trazos pintados: medir otra vez lo mismo no repinta. */
  const drawn = useRef("{}");
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const noteNodes = useRef(new Map<string, HTMLDivElement>());

  const ordered = useMemo(
    () => orderNotes(notes, firstLine, lines.length),
    [notes, firstLine, lines.length],
  );

  // La colocación va por CSSOM y atributos de SVG: la CSP no admite `style` en el HTML.
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    if (ordered.length === 0) {
      element.dataset.layout = "flow";
      element.style.minHeight = "";
      return;
    }
    const wide = window.matchMedia("(min-width: 900px)");
    let frame = 0;

    function draw(paths: Record<string, string>) {
      const next = JSON.stringify(paths);
      if (next === drawn.current) return;
      drawn.current = next;
      setBraces(paths);
    }

    function lineNode(number: number) {
      return scroller.current?.querySelector(`[data-line="${number}"]`);
    }

    function measure() {
      if (!element) return;
      const rootSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const margin = wide.matches && element.clientWidth >= MIN_EM_FOR_MARGIN * rootSize;
      element.dataset.layout = margin ? "margin" : "flow";
      if (!margin) {
        element.style.minHeight = "";
        for (const node of noteNodes.current.values()) node.style.top = "";
        draw({});
        return;
      }

      const origin = element.getBoundingClientRect().top;
      const lanes = braceLanes(ordered.filter(({ valid }) => valid).map(({ note }) => note));
      let below = scroller.current?.offsetHeight ?? 0;
      /** Lo que el botón del rango sobresale por arriba de su nota: no debe salirse del bloque. */
      let overhang = 0;
      const boxes = ordered.map(({ note, valid }, index) => {
        const node = noteNodes.current.get(note.id);
        const height = node?.offsetHeight ?? 0;
        // Centro del rango escrito: ahí llega la línea que une la nota con su llave.
        const button = node?.querySelector("button");
        const text = button?.querySelector("span");
        const center =
          button && text ? button.offsetTop + text.offsetTop + text.offsetHeight / 2 : 0;
        overhang = Math.max(overhang, -(button?.offsetTop ?? 0));
        const first = valid ? lineNode(note.startLine) : undefined;
        const last = valid ? lineNode(note.endLine) : undefined;
        if (!first || !last) return { note, node, height, center, anchor: below, tip: below };
        const top = first.getBoundingClientRect().top - origin + 3;
        const bottom = last.getBoundingClientRect().bottom - origin - 3;
        return {
          note,
          node,
          height,
          center,
          anchor: (top + bottom) / 2 - center,
          tip: (top + bottom) / 2,
          brace: { top, bottom, lane: lanes[index] ?? 0 },
        };
      });

      const tops = placeInMargin(boxes, NOTE_GAP * rootSize, overhang);
      const paths: Record<string, string> = {};
      boxes.forEach((box, index) => {
        const top = tops[index] ?? 0;
        if (box.node) box.node.style.top = `${top}px`;
        below = Math.max(below, top + box.height);
        if (!box.brace) return;
        const { brace } = box;
        const x = 10 + brace.lane * LANE;
        const noteY = top + box.center;
        paths[box.note.id] = bracePath(brace.top, brace.bottom, x, noteY, GUTTER * rootSize);
      });
      element.style.minHeight = `${Math.ceil(below)}px`;
      draw(paths);
    }

    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    }

    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    for (const node of noteNodes.current.values()) observer.observe(node);
    if (scroller.current) observer.observe(scroller.current);
    wide.addEventListener("change", schedule);
    document.fonts?.ready.then(schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      wide.removeEventListener("change", schedule);
    };
  }, [ordered]);

  const selected = ordered.find(({ note, valid }) => valid && note.id === active)?.note;
  const digits = String(firstLine + lines.length - 1).length;

  /** Lo que tiene que estar pintado aunque no se vea: se mide o se salta a ello. */
  const needed = (from: number, to: number) => {
    const inside = (line: number) => line >= firstLine + from && line < firstLine + to;
    return (
      (markedLine !== undefined && inside(markedLine)) ||
      notes.some((note) => inside(note.startLine) || inside(note.endLine))
    );
  };
  const chosenFrom = selected?.startLine ?? markedLine ?? 0;
  const chosenTo = selected?.endLine ?? markedLine ?? -1;
  const stretch = (from: number, to: number) =>
    lines.slice(from, to).map((line, offset) => {
      const number = firstLine + from + offset;
      const chosen = number >= chosenFrom && number <= chosenTo;
      return <Line key={number} line={line} number={number} chosen={chosen} />;
    });

  // El código se parte detrás de cada línea en la que acaba una nota.
  const parts: ReactNode[] = [];
  let next = 0;
  function codeUpTo(end: number) {
    if (end <= next) return;
    const start = next;
    next = end;
    parts.push(
      <pre key={`code-${start}`} className="annotated-code" translate="no">
        <code>
          {lines.length < CHUNKED_FROM
            ? stretch(start, end)
            : Array.from({ length: Math.ceil((end - start) / CHUNK) }, (_, index) => {
                const from = start + index * CHUNK;
                const to = Math.min(end, from + CHUNK);
                return (
                  <Chunk
                    key={from}
                    size={to - from}
                    width={longest(lines, from, to)}
                    forced={needed(from, to)}
                  >
                    {() => stretch(from, to)}
                  </Chunk>
                );
              })}
        </code>
      </pre>,
    );
  }

  for (const [position, { note, valid }] of ordered.entries()) {
    codeUpTo(valid ? note.endLine - firstLine + 1 : lines.length);
    const chosen = valid && active === note.id;
    const range =
      note.startLine === note.endLine
        ? annotatedTexts.line(note.startLine)
        : annotatedTexts.lines(note.startLine, note.endLine);
    // Por posición: el `id` de la nota puede llevar espacios, que partirían `aria-describedby`.
    const bodyId = `${id}-${position}`;
    parts.push(
      <div
        key={`note-${note.id}`}
        ref={(node) => {
          if (node) noteNodes.current.set(note.id, node);
          else noteNodes.current.delete(note.id);
        }}
        className="annotated-note"
        data-note={note.id}
        data-valid={valid}
        data-active={chosen ? "" : undefined}
      >
        {valid && <FlowBrace />}
        {valid ? (
          <button
            type="button"
            // 44 px de alto que crecen hacia arriba: el rango queda pegado a su texto.
            className="relative -mt-5 flex min-h-11 w-full items-end text-left text-faded text-sm tabular-nums hover:text-ink hover:underline aria-pressed:font-bold aria-pressed:text-ink"
            aria-pressed={chosen}
            aria-describedby={bodyId}
            onClick={() => setActive(chosen ? null : note.id)}
          >
            <span>{range}</span>
          </button>
        ) : (
          <p className="text-faded text-sm tabular-nums">{range}</p>
        )}
        <div id={bodyId}>{note.body}</div>
      </div>,
    );
  }
  codeUpTo(lines.length);

  return (
    <div ref={root} className="annotated" data-layout="flow" data-digits={digits}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: con desplazamiento, se recorre con teclado. */}
      <section ref={scroller} className="annotated-scroll" aria-label={label} tabIndex={0}>
        <div className="annotated-content">{parts}</div>
      </section>
      {ordered.length > 0 && (
        <svg className="annotated-gutter" aria-hidden="true" fill="none">
          {Object.entries(braces).map(([noteId, path]) => (
            <path
              key={noteId}
              d={path}
              data-brace={noteId}
              stroke="currentColor"
              strokeWidth={selected?.id === noteId ? 2.5 : 1.25}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </svg>
      )}
    </div>
  );
}

/** Sin tocar `segments`, que en un archivo largo se calculan al pintarlos. */
const longest = (lines: CodeLine[], from: number, to: number) => {
  let most = 0;
  for (let index = from; index < to; index += 1) {
    const line = lines[index] as CodeLine;
    const length = line.length ?? line.segments.reduce((sum, { text }) => sum + text.length, 0);
    if (length > most) most = length;
  }
  return most;
};

function Chunk({
  size,
  width,
  forced,
  children,
}: {
  size: number;
  /** Letras de la línea más larga: el ancho no cambia al pintarlo. */
  width: number;
  forced: boolean;
  children: () => ReactNode;
}) {
  const node = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  const painted = seen || forced;
  useLayoutEffect(() => {
    if (!node.current) return;
    node.current.style.minWidth = `calc(${width}ch + 6rem)`;
    node.current.style.height = painted ? "" : `${size * LINE_REM}rem`;
  }, [painted, size, width]);
  useEffect(() => {
    if (painted || !node.current) return;
    if (typeof IntersectionObserver === "undefined") return setSeen(true);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) setSeen(true);
      },
      { rootMargin: "1500px 0px" },
    );
    observer.observe(node.current);
    return () => observer.disconnect();
  }, [painted]);
  return (
    <span ref={node} className="block">
      {painted ? children() : null}
    </span>
  );
}

/** Aparte y memorizada: elegir una nota o cambiar el tamaño no repinta el resto del código. */
const Line = memo(function Line({
  line,
  number,
  chosen,
}: {
  line: CodeLine;
  number: number;
  chosen: boolean;
}) {
  return (
    <span className="annotated-line" data-line={number} data-active={chosen ? "" : undefined}>
      <span className="annotated-number" aria-hidden="true">
        {number}
      </span>
      <span>
        {line.segments.map((segment, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: los trozos no cambian de sitio.
          <span key={index} className={TONES[segment.tone]}>
            {segment.text}
          </span>
        ))}
      </span>
    </span>
  );
});

/** La llave tumbada: dos extremos fijos y un tramo que se estira, sin depender de medidas. */
export function FlowBrace() {
  const stroke = { stroke: "currentColor", strokeLinecap: "round" } as const;
  return (
    <div className="annotated-flow-brace" aria-hidden="true">
      <svg width="31" height="22" viewBox="0 0 31 22" fill="none" aria-hidden="true">
        <path d="M1 2Q1 10 9 10H17Q24 10 24 19Q24 10 31 10" {...stroke} />
      </svg>
      <svg className="annotated-flow-line" height="22" aria-hidden="true">
        <line x1="0" x2="100%" y1="10" y2="10" {...stroke} strokeLinecap="butt" />
      </svg>
      <svg width="9" height="22" viewBox="0 0 9 22" fill="none" aria-hidden="true">
        <path d="M0 10Q8 10 8 2" {...stroke} />
      </svg>
    </div>
  );
}
