"use client";

import type { StoredProject } from "@glosa/engine";
import { useEffect, useMemo, useRef, useState } from "react";
import { codeLines, lineStarts } from "../project/code";
import { useTokens } from "../project/highlight";
import { codeTexts } from "../texts/es-reference";
import { AnnotatedCode, type CodeNote } from "./annotated-code";

const NO_NOTES: CodeNote[] = [];

/** Unas líneas de un archivo, con sus tonos cuando llegan. */
export function CodeView({
  project,
  path,
  source,
  first = 1,
  last,
  notes = NO_NOTES,
  markedLine,
  label,
}: {
  project: StoredProject;
  path: string;
  source: string;
  first?: number;
  last?: number;
  notes?: CodeNote[];
  markedLine?: number;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element || visible) return;
    if (typeof IntersectionObserver === "undefined") return setVisible(true);
    const observer = new IntersectionObserver(
      (seen) => {
        if (seen.some(({ isIntersecting }) => isIntersecting)) setVisible(true);
      },
      // Un poco antes de verlo, para que no se note la llegada.
      { rootMargin: "200px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);

  const tokens = useTokens(project, path, source, visible);
  const starts = useMemo(() => lineStarts(source), [source]);
  // Un salto de línea al final no es una línea más.
  const count = source.endsWith("\n") ? starts.length - 1 : starts.length;
  const lines = useMemo(
    () => codeLines(source, starts, first, Math.min(last ?? count, count), tokens, codeTexts.cut),
    [source, starts, first, last, count, tokens],
  );

  return (
    <div ref={box}>
      <AnnotatedCode
        lines={lines}
        firstLine={first}
        notes={notes}
        label={label}
        markedLine={markedLine}
      />
    </div>
  );
}
