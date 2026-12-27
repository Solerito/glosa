"use client";

import { useMemo, useRef } from "react";
import type { Loaded } from "../../project/store";
import { groupDiagnostics } from "../../project/summary";
import {
  buildTree,
  countFolders,
  MAX_INCLUDED_FILES,
  setIncluded,
  summarizeSelection,
  type TreeNode,
} from "../../project/tree";
import { projectStore } from "../../project/use-project";
import { reviewTexts, unitTexts } from "../../texts/es-project";
import { Button } from "../button";
import { Notice } from "../notice";
import { startAnalysis } from "./analysis";
import { Diagnostics } from "./diagnostics";
import { formatNumber, formatSize } from "./format";
import { ScreenTitle } from "./screen-title";
import { Rows } from "./tree";
import { usePageTitle } from "./use-page-title";

const sameChoices = (a: Loaded["overrides"], b: Loaded["overrides"]) =>
  a.size === b.size && [...a].every(([path, include]) => b.get(path) === include);

export function Review({ state }: { state: Loaded & { analyzed?: Loaded["overrides"] } }) {
  const { inventory, overrides, analyzed } = state;
  const stale = analyzed !== undefined && !sameChoices(analyzed, overrides);
  const totals = useRef<HTMLDivElement>(null);
  const tree = useMemo(() => buildTree(inventory), [inventory]);
  const counts = useMemo(() => countFolders(tree, overrides), [tree, overrides]);
  const { included, bytes, sources, ignored } = summarizeSelection(inventory, overrides);
  // Este aviso lo da aquí la cuenta, que cambia con cada interruptor.
  const groups = groupDiagnostics(
    inventory.diagnostics.filter(({ params }) => params.limit !== "included-files"),
  );
  const files = (count: number) => unitTexts.file(count, formatNumber(count));
  const folders = inventory.omittedFolders.length;
  const tooMany = included > MAX_INCLUDED_FILES;
  const blocked = tooMany || sources === 0;

  usePageTitle(reviewTexts.metaTitle);

  const toggle = (node: TreeNode, include: boolean) =>
    projectStore.setOverrides(setIncluded(node, include, overrides));

  return (
    <div className="grid gap-x-10 gap-y-6 min-[900px]:grid-cols-[minmax(0,1fr)_17rem]">
      <header className="space-y-2 min-[900px]:col-span-2">
        <ScreenTitle>{reviewTexts.title}</ScreenTitle>
        <p className="break-all text-faded text-lg" translate="no">
          {inventory.name}
        </p>
      </header>

      {/* Las cuentas van al margen y siguen a la vista al recorrer el árbol. */}
      <div className="space-y-4 min-[900px]:sticky min-[900px]:top-4 min-[900px]:col-start-2 min-[900px]:row-start-2 min-[900px]:self-start">
        <div ref={totals} tabIndex={-1} className="space-y-2 tabular-nums" aria-live="polite">
          <p>{reviewTexts.included(included, files(included), formatSize(bytes))}</p>
          <p className="text-faded">{reviewTexts.ignored(ignored, files(ignored))}</p>
          {folders > 0 && (
            <p className="text-faded">
              {reviewTexts.omitted(folders, unitTexts.folder(folders, formatNumber(folders)))}
            </p>
          )}
        </div>
        <div aria-live="polite">
          {tooMany && (
            <Notice kind="error">
              {reviewTexts.tooMany(formatNumber(included), formatNumber(MAX_INCLUDED_FILES))}
            </Notice>
          )}
          {!tooMany && sources === 0 && <Notice kind="error">{reviewTexts.nothing}</Notice>}
          {stale && <Notice kind="warning">{reviewTexts.stale}</Notice>}
        </div>
        <div className="flex flex-wrap gap-3">
          <Button variant="primary" disabled={blocked} onClick={() => void startAnalysis()}>
            {reviewTexts.analyze}
          </Button>
          {overrides.size > 0 && (
            <Button
              onClick={() => {
                // El botón desaparece: el foco pasa a las cuentas, que han cambiado.
                totals.current?.focus();
                projectStore.setOverrides(new Map());
              }}
            >
              {reviewTexts.reset}
            </Button>
          )}
        </div>
      </div>

      <div className="min-w-0 space-y-4 min-[900px]:col-start-1 min-[900px]:row-start-2">
        {groups.length > 0 && (
          <section aria-label={reviewTexts.notices}>
            <Diagnostics groups={groups} />
          </section>
        )}
        <section aria-label={reviewTexts.tree} className="rounded bg-leaf py-2 pr-2">
          {inventory.files.length === 0 && folders === 0 ? (
            <p className="px-4 py-2 text-faded">{reviewTexts.empty}</p>
          ) : (
            <Rows
              key={inventory.name}
              folder={tree}
              depth={0}
              overrides={overrides}
              counts={counts}
              onToggle={toggle}
            />
          )}
        </section>
      </div>
    </div>
  );
}
