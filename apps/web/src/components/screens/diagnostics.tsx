"use client";

import { useState } from "react";
import type { DiagnosticGroup } from "../../project/summary";
import {
  diagnosticTexts,
  grammarNotice,
  limitTexts,
  readTexts,
  summaryTexts,
} from "../../texts/es-project";
import { Button } from "../button";
import { Notice } from "../notice";
import { formatNumber } from "./format";
import { useReveal } from "./use-reveal";

const PAGE = 100;

function Files({ items }: { items: DiagnosticGroup["items"] }) {
  const [open, setOpen] = useState(false);
  const { list, shown, left, more } = useReveal<HTMLUListElement>(items.length, PAGE);
  return (
    <details className="pl-[1.875rem]" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer py-2.5 text-verdigris underline underline-offset-4">
        {summaryTexts.files(formatNumber(items.length))}
      </summary>
      {open && (
        <div className="space-y-2">
          <ul ref={list} className="space-y-1 font-mono text-sm" translate="no">
            {items.slice(0, shown).map(({ path, detail }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: la lista no cambia y puede repetir rutas.
              <li key={index} className="break-all">
                {path}
                {detail !== "" && <span className="text-faded"> {detail}</span>}
              </li>
            ))}
          </ul>
          {left > 0 && <Button onClick={more}>{summaryTexts.more(formatNumber(left))}</Button>}
        </div>
      )}
    </details>
  );
}

export function Diagnostics({ groups }: { groups: DiagnosticGroup[] }) {
  return (
    <ul className="space-y-3">
      {groups.map(({ code, limit, variant, items, languages }) => (
        <li key={`${code} ${limit} ${variant}`}>
          <Notice kind="warning">
            {(limit !== null && limitTexts[limit]) ||
              (variant && readTexts[variant]) ||
              (languages?.length ? grammarNotice(languages) : diagnosticTexts[code])}
          </Notice>
          {items.length > 0 && <Files items={items} />}
        </li>
      ))}
    </ul>
  );
}
