"use client";

/** La diferencia por líneas: cada una lleva escrito de quién es, además de su marca. */
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../../components/button";
import { formatNumber } from "../../../components/screens/format";
import { useReveal } from "../../../components/screens/use-reveal";
import { readmeTexts } from "../../../texts/es-readme";
import { compareTexts, type DiffLine, foldLines } from "./compare";
import { type Diff, loadDiff, readyDiff } from "./load";

const texts = readmeTexts.diff;
const PAGE = 100;
/** Más larga se corta: pintarla entera atasca la página. */
const LINE_CHARS = 2000;

function Lines({ lines }: { lines: readonly DiffLine[] }) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const rows = useMemo(() => foldLines(lines, open), [lines, open]);
  const { list, shown, left, more } = useReveal<HTMLOListElement>(rows.length, PAGE);
  /** La fila que tiene que recibir el foco al abrir su pliegue: el botón desaparece. */
  const opened = useRef<number | null>(null);
  useEffect(() => {
    if (opened.current === null) return;
    const row = list.current?.children[opened.current] as HTMLElement | undefined;
    opened.current = null;
    if (!row) return;
    row.tabIndex = -1;
    row.focus();
  });

  return (
    <>
      <ol ref={list} className="diff" translate="no">
        {rows.slice(0, shown).map((row, index) =>
          row.kind === "fold" ? (
            <li key={`fold:${row.at}`} className="diff-fold">
              <Button
                variant="quiet"
                translate="yes"
                onClick={() => {
                  opened.current = index;
                  setOpen(new Set([...open, row.at]));
                }}
              >
                {texts.fold(row.count)}
              </Button>
            </li>
          ) : (
            <li key={row.at} data-side={row.line.side}>
              <span className="diff-side" translate="yes">
                {texts.sides[row.line.side]}
              </span>{" "}
              <code>
                {row.line.text.length > LINE_CHARS
                  ? `${row.line.text.slice(0, LINE_CHARS)} ${texts.cut}`
                  : row.line.text}
              </code>
            </li>
          ),
        )}
      </ol>
      {left > 0 && <Button onClick={more}>{texts.more(formatNumber(left))}</Button>}
    </>
  );
}

function Compared({ mine, generated, diff }: { mine: string; generated: string; diff: Diff }) {
  const compared = useMemo(() => compareTexts(mine, generated, diff), [mine, generated, diff]);
  if (compared.kind === "equal") return <p>{texts.equal}</p>;
  if (compared.kind === "spacing") return <p>{texts.spacing}</p>;
  const count = (side: string) => compared.lines.filter((line) => line.side === side).length;
  return (
    <div className="space-y-2">
      <p className="text-faded text-sm">
        {compared.kind === "too-big"
          ? texts.tooBig
          : texts.counts(count("mine"), count("generated"))}
      </p>
      <Lines lines={compared.lines} />
      {compared.kind === "too-big" && compared.hidden > 0 && (
        <p className="text-faded text-sm">{texts.hidden(formatNumber(compared.hidden))}</p>
      )}
    </div>
  );
}

export function DiffView({ mine, generated }: { mine: string; generated: string }) {
  const [diff, setDiff] = useState<{ run: Diff } | "failed" | null>(() => {
    const ready = readyDiff();
    return ready ? { run: ready } : null;
  });
  // Escribiendo con la diferencia abierta, el campo va primero.
  const later = useDeferredValue(generated);
  useEffect(() => {
    if (diff !== null) return;
    let alive = true;
    loadDiff().then(
      (run) => alive && setDiff({ run }),
      () => alive && setDiff("failed"),
    );
    return () => {
      alive = false;
    };
  }, [diff]);

  if (diff === null) return <p className="text-faded">{texts.loading}</p>;
  if (diff === "failed") {
    return (
      <div className="space-y-2">
        <p role="alert">{texts.failed}</p>
        <Button onClick={() => setDiff(null)}>{texts.retry}</Button>
      </div>
    );
  }
  return <Compared mine={mine} generated={later} diff={diff.run} />;
}
