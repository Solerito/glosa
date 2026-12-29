"use client";

import type { StoredProject } from "@glosa/engine";
import { useMemo, useState } from "react";
import {
  coverageRows,
  percentOf,
  type Sort,
  type SortKey,
  sortModules,
} from "../../project/coverage";
import { isTruncated, unreadFiles, unreadText } from "../../project/summary";
import { coverageTexts, someUnread, summaryTexts } from "../../texts/es-project";
import { referenceTexts } from "../../texts/es-reference";
import { Button } from "../button";
import { Notice } from "../notice";
import { Go, linkClass, MoreList } from "../reference/parts";
import { formatNumber } from "./format";
import { useReference } from "./reference";
import { ScreenTitle } from "./screen-title";
import { usePageTitle } from "./use-page-title";
import { useReveal } from "./use-reveal";

const texts = coverageTexts;
const PAGE = 100;
const cell = "py-1 pl-2 text-right align-middle tabular-nums";

function ModuleTable({ rows }: { rows: ReturnType<typeof coverageRows>["modules"] }) {
  const [sort, setSort] = useState<Sort>({ key: "path", descending: false });
  const sorted = useMemo(() => sortModules(rows, sort), [rows, sort]);
  const { list, shown, left, more } = useReveal<HTMLTableSectionElement>(sorted.length, PAGE);

  const header = (key: SortKey, label: string, className: string) => {
    const active = sort.key === key;
    return (
      <th
        scope="col"
        aria-sort={active ? (sort.descending ? "descending" : "ascending") : undefined}
        className={className}
      >
        <button
          type="button"
          className="inline-flex min-h-11 items-center gap-1.5 font-semibold underline underline-offset-4 hover:decoration-2"
          onClick={() => setSort({ key, descending: active && !sort.descending })}
        >
          {label}
          <span aria-hidden="true" className="w-3">
            {active ? (sort.descending ? "↓" : "↑") : ""}
          </span>
        </button>
      </th>
    );
  };

  return (
    <div className="space-y-3">
      <table className="w-full table-fixed border-collapse">
        <thead className="border-ink border-b">
          <tr>
            {header("path", texts.module, "text-left")}
            {header("percent", texts.percent, "w-16 pl-2 text-right min-[900px]:w-24")}
            <th scope="col" className="w-20 pl-2 text-right font-semibold min-[900px]:w-24">
              {texts.count}
            </th>
          </tr>
        </thead>
        <tbody ref={list}>
          {sorted.slice(0, shown).map(({ path, documented, total, percent }) => (
            <tr key={path} className="border-tint border-b">
              <th scope="row" className="text-left font-normal">
                <Go
                  to={{ module: path }}
                  className={`inline-flex min-h-11 items-center font-mono text-sm ${linkClass}`}
                >
                  <span translate="no">{path}</span>
                </Go>
              </th>
              <td className={cell}>{percent} %</td>
              <td className={cell}>{texts.of(formatNumber(documented), formatNumber(total))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {left > 0 && <Button onClick={more}>{referenceTexts.more(formatNumber(left))}</Button>}
    </div>
  );
}

export function Coverage({ project }: { project: StoredProject }) {
  const { model } = project;
  const rows = useMemo(() => coverageRows(model), [model]);
  // El título (`Result<T>`) lo pone la referencia: hasta que llega, el nombre.
  const { data } = useReference(project);
  const { documented, total } = model.coverage;
  const percent = percentOf(documented, total);
  const unread = unreadText(model);
  const failed = unreadFiles(model);
  const truncated = isTruncated(model);
  usePageTitle(texts.metaTitle);

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <ScreenTitle>{texts.title}</ScreenTitle>
        <p className="break-all text-faded text-lg" translate="no">
          {model.name}
        </p>
      </header>
      {truncated && <Notice kind="warning">{summaryTexts.truncated}</Notice>}
      {!unread && failed > 0 && <Notice kind="warning">{someUnread(failed)}</Notice>}
      {unread ? (
        <Notice kind="error">{unread}</Notice>
      ) : percent === null ? (
        <p>{summaryTexts.nothingPublic}</p>
      ) : (
        <>
          <div className="max-w-md space-y-2">
            <p className="text-lg">
              {texts.total(percent, formatNumber(documented), formatNumber(total))}
            </p>
            <progress className="bar" aria-label={texts.title} value={documented} max={total} />
          </div>
          <section className="max-w-2xl space-y-3">
            <h2 className="font-semibold text-lg leading-7">{texts.modules}</h2>
            <ModuleTable rows={rows.modules} />
          </section>
          <section className="max-w-2xl space-y-3">
            <h2 className="font-semibold text-lg leading-7">{texts.missing}</h2>
            {rows.missing.length === 0 ? (
              <p>{failed > 0 || truncated ? texts.completeRead : texts.complete}</p>
            ) : (
              <>
                <p className="text-faded">{texts.missingNote}</p>
                <MoreList
                  id="missing"
                  items={rows.missing}
                  keyOf={(row) => row.id}
                  className="divide-y divide-tint"
                  render={({ id, name, kind, path, reasons }) => (
                    <div className="py-1">
                      <Go to={{ symbol: id }}>
                        <span className="font-mono text-sm" translate="no">
                          {data?.symbols.get(id)?.symbol.title ?? name}
                        </span>
                      </Go>
                      <p className="text-faded text-sm [overflow-wrap:anywhere]">
                        {referenceTexts.kinds[kind]} en <span translate="no">{path}</span>.{" "}
                        {texts.why(reasons.map((reason) => texts.reasons[reason]))}
                      </p>
                    </div>
                  )}
                />
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
