/** Las carpetas que se abren y cierran, y los ciclos de imports. */
import type { DiagramGraph, ModuleId, ProjectModel } from "@glosa/engine";
import { useMemo } from "react";
import { Button } from "../../components/button";
import { MoreList } from "../../components/reference/parts";
import { formatNumber } from "../../components/screens/format";
import { diagramTexts as texts } from "../../texts/es-diagrams";
import { isFolder } from "./nodes";

/** Los que se pueden abrir y cerrar. La arquitectura no lo admite. */
export const foldersIn = (graph: DiagramGraph) =>
  graph.kind === "architecture" ? [] : graph.groups.filter(({ id }) => isFolder(id));

export function FolderList({
  graph,
  onToggle,
}: {
  graph: DiagramGraph;
  onToggle: (groupId: string) => void;
}) {
  const folders = foldersIn(graph);
  if (folders.length === 0) return null;
  return (
    <details className="space-y-2">
      <summary className="dg-summary">{texts.folders(folders.length)}</summary>
      <MoreList
        id="diagram-folders"
        items={folders}
        keyOf={(group) => group.id}
        className="flex flex-wrap gap-x-6"
        render={({ id, label, collapsed }) => (
          <button
            type="button"
            className="dg-folder"
            aria-expanded={!collapsed}
            onClick={() => onToggle(id)}
          >
            <span>{collapsed ? texts.open : texts.close}</span>{" "}
            <span className="font-mono text-sm" translate="no">
              {label}
            </span>
          </button>
        )}
      />
    </details>
  );
}

/** Cuántos módulos de un ciclo se nombran. */
const NAMED = 12;

export function CycleList({
  model,
  cycles,
  folder,
  tests,
  chosen,
  onChoose,
}: {
  model: ProjectModel;
  cycles: readonly ModuleId[][];
  folder: string | null;
  /** Si los archivos de prueba han entrado en la cuenta. */
  tests: boolean;
  /** El que está destacado. */
  chosen: ModuleId[] | null;
  onChoose: (cycle: ModuleId[] | null) => void;
}) {
  const found = useMemo(() => {
    const paths = new Map(model.modules.map(({ id, path }) => [id, path]));
    const prefix = folder === null ? "" : `${folder}/`;
    return cycles
      .map((cycle) => ({ cycle, paths: cycle.map((id) => paths.get(id) ?? id) }))
      .filter((one) => one.paths.some((path) => path.startsWith(prefix)));
  }, [model, cycles, folder]);

  /** Lo que la cuenta deja fuera. */
  const unseen = useMemo(
    () => ({
      tests: model.files.some(({ isTest }) => isTest),
      possible: model.relations.some(
        ({ kind, confidence }) => kind === "imports" && confidence === "ambiguous",
      ),
      // Se dibujan discontinuos, como los posibles, pero sí cuentan.
      inferred: model.relations.some(
        ({ kind, confidence }) => kind === "imports" && confidence === "inferred",
      ),
    }),
    [model],
  );
  const withoutTests = !tests && unseen.tests;

  return (
    <section className="space-y-2" data-focus-region>
      <h2 className="font-semibold text-lg leading-7" tabIndex={-1} data-focus-home>
        {texts.cycles}
      </h2>
      {found.length === 0 ? (
        <p>
          {folder !== null && cycles.length > 0
            ? texts.noCyclesInFolder(cycles.length, withoutTests)
            : texts.noCycles(withoutTests)}
        </p>
      ) : (
        <>
          <p className="text-faded text-sm">{texts.cyclesNote(found.length, folder !== null)}</p>
          <MoreList
            id="diagram-cycles"
            items={found}
            keyOf={({ cycle }) => cycle[0] ?? ""}
            className="space-y-2"
            render={({ cycle, paths }) => (
              <button
                type="button"
                className="dg-cycle"
                aria-pressed={chosen === cycle}
                onClick={() => onChoose(chosen === cycle ? null : cycle)}
              >
                <strong>{texts.cycleOf(cycle.length)}</strong>{" "}
                <span className="font-mono text-sm" translate="no">
                  {paths.slice(0, NAMED).join(", ")}
                </span>
                {paths.length > NAMED && ` ${texts.andMore(formatNumber(paths.length - NAMED))}`}
              </button>
            )}
          />
          {chosen && <Button onClick={() => onChoose(null)}>{texts.showAll}</Button>}
        </>
      )}
      {unseen.possible && (
        <p className="text-faded text-sm">
          {unseen.inferred ? texts.severalNotCounted : texts.possibleNotCounted}
        </p>
      )}
    </section>
  );
}

/** Las cajas de un ciclo: las de sus módulos o, si están dentro de una carpeta cerrada, la suya. */
export function boxesOfCycle(
  graph: DiagramGraph,
  model: ProjectModel,
  cycle: readonly ModuleId[],
): ReadonlySet<string> {
  const shown = new Set(graph.nodes.map(({ id }) => id));
  const closed = graph.nodes.filter(({ type, path }) => type === "folder" && path !== null);
  const paths = new Map(model.modules.map(({ id, path }) => [id, path]));
  const found = new Set<string>();
  for (const id of cycle) {
    if (shown.has(id)) found.add(id);
    else {
      const path = paths.get(id) ?? "";
      const folder = closed.find((node) => path.startsWith(`${node.path}/`));
      if (folder) found.add(folder.id);
    }
  }
  return found;
}
