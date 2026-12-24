"use client";

import Link from "next/link";
import { type ReactNode, useMemo } from "react";
import type { ProjectState } from "../../project/store";
import { summarizeModel } from "../../project/summary";
import { es } from "../../texts/es";
import { Notice } from "../notice";
import { Diagnostics } from "./diagnostics";
import { formatNumber } from "./format";
import { ScreenTitle } from "./screen-title";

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

export function Summary({ state }: { state: Extract<ProjectState, { status: "done" }> }) {
  const { model } = state.project;
  const summary = useMemo(() => summarizeModel(model), [model]);
  const { documentedPercent, documented } = summary;

  return (
    <div className="space-y-10">
      <header className="space-y-2">
        <ScreenTitle>{es.summary.title}</ScreenTitle>
        <p className="break-all text-faded text-lg" translate="no">
          {model.name}
        </p>
      </header>
      {summary.truncated && <Notice kind="warning">{es.summary.truncated}</Notice>}
      <Block title={es.summary.read}>
        <Counts
          rows={[
            ...summary.languages.map(([language, count]): [string, number] => [
              (es.languages as Record<string, string>)[language] ?? language,
              count,
            ]),
            [es.summary.others, summary.others],
          ]}
        />
      </Block>
      <Block title={es.summary.found}>
        <Counts
          rows={[
            [es.summary.symbols, summary.symbols],
            [es.summary.endpoints, summary.endpoints],
            [es.summary.relations, summary.relations],
          ]}
        />
      </Block>
      <Block title={es.summary.documentation}>
        {documentedPercent === null ? (
          <p>{es.summary.nothingPublic}</p>
        ) : (
          <div className="max-w-sm space-y-2">
            <p>
              {es.summary.documented(
                documentedPercent,
                formatNumber(documented),
                formatNumber(summary.public),
              )}
            </p>
            <progress
              className="bar"
              aria-label={es.summary.documentation}
              value={documented}
              max={summary.public}
            />
          </div>
        )}
      </Block>
      <Block title={es.summary.notices}>
        {summary.groups.length === 0 ? (
          <p>{es.summary.noNotices}</p>
        ) : (
          <Diagnostics groups={summary.groups} />
        )}
      </Block>
      <Link
        href="/"
        className="inline-flex min-h-11 items-center text-verdigris underline underline-offset-4 hover:decoration-2"
      >
        {es.project.other}
      </Link>
    </div>
  );
}
