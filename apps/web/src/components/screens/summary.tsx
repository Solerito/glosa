"use client";

import type { StoredProject } from "@glosa/engine";
import Link from "next/link";
import { type ReactNode, useMemo } from "react";
import { summarizeModel } from "../../project/summary";
import { languageNames, projectTexts, summaryTexts } from "../../texts/es-project";
import { Notice } from "../notice";
import { Diagnostics } from "./diagnostics";
import { formatNumber } from "./format";
import { ScreenTitle } from "./screen-title";
import { usePageTitle } from "./use-page-title";

/** El título de cada bloque va al margen, como una nota de lo que tiene al lado. */
function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-2 min-[900px]:grid-cols-[12rem_minmax(0,36rem)]">
      <h2 className="font-semibold text-lg leading-7 min-[900px]:text-right">{title}</h2>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Counts({ rows }: { rows: [string, number][] }) {
  return (
    <dl className="max-w-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 py-0.5">
          <dt>{label}</dt>
          <dd className="tabular-nums">{formatNumber(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Summary({ project }: { project: StoredProject }) {
  const { model } = project;
  const summary = useMemo(() => summarizeModel(model), [model]);
  const { documentedPercent, documented } = summary;
  usePageTitle(summaryTexts.metaTitle);

  return (
    <div className="space-y-10">
      <header className="space-y-2">
        <ScreenTitle>{summaryTexts.title}</ScreenTitle>
        <p className="break-all text-faded text-lg" translate="no">
          {model.name}
        </p>
      </header>
      {summary.truncated && <Notice kind="warning">{summaryTexts.truncated}</Notice>}
      <Block title={summaryTexts.read}>
        <Counts
          rows={[
            ...summary.languages.map(([language, count]): [string, number] => [
              (languageNames as Record<string, string>)[language] ?? language,
              count,
            ]),
            [summaryTexts.others, summary.others],
          ]}
        />
      </Block>
      {summary.unread ? (
        <Notice kind="error">{summary.unread}</Notice>
      ) : (
        <>
          <Block title={summaryTexts.found}>
            <Counts
              rows={[
                [summaryTexts.symbols, summary.symbols],
                [summaryTexts.endpoints, summary.endpoints],
                [summaryTexts.relations, summary.relations],
              ]}
            />
          </Block>
          <Block title={summaryTexts.documentation}>
            {documentedPercent === null ? (
              <p>{summaryTexts.nothingPublic}</p>
            ) : (
              <div className="max-w-sm space-y-2">
                <p>
                  {summaryTexts.documented(
                    documentedPercent,
                    formatNumber(documented),
                    formatNumber(summary.public),
                  )}
                </p>
                <progress
                  className="bar"
                  aria-label={summaryTexts.documentation}
                  value={documented}
                  max={summary.public}
                />
              </div>
            )}
          </Block>
        </>
      )}
      <Block title={summaryTexts.notices}>
        {summary.groups.length === 0 ? (
          <p>{summaryTexts.noNotices}</p>
        ) : (
          <Diagnostics groups={summary.groups} />
        )}
      </Block>
      <Link
        href="/"
        className="inline-flex min-h-11 items-center text-verdigris underline underline-offset-4 hover:decoration-2"
      >
        {projectTexts.other}
      </Link>
    </div>
  );
}
