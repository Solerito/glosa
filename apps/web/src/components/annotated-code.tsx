"use client";

import { memo, type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { es } from "../texts/es";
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
}

export interface AnnotatedCodeProps {
  lines: CodeLine[];
  /** El número de la primera línea que se enseña. */
  firstLine: number;
  notes: CodeNote[];
  label: string;
}

const TONES = { plain: undefined, quiet: "text-faded", strong: "font-bold" } as const;
/** En rem, para que crezcan con la letra. `GUTTER` es `--gutter`. */
const GUTTER = 3.5;
/** Más que lo que el botón del rango sobresale por arriba de su nota (`-mt-5`). */
const NOTE_GAP = 1.5;
const LANE = 9;
/** Ancho mínimo, en letras, para que el código y el margen quepan uno junto a otro. */
const MIN_EM_FOR_MARGIN = 34;

export function AnnotatedCode({ lines, firstLine, notes, label }: AnnotatedCodeProps) {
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
          {lines.slice(start, end).map((line, offset) => {
            const number = firstLine + start + offset;
            const chosen = selected && number >= selected.startLine && number <= selected.endLine;
            return <Line key={number} line={line} number={number} chosen={chosen === true} />;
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
        ? es.annotated.line(note.startLine)
        : es.annotated.lines(note.startLine, note.endLine);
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
function FlowBrace() {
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
