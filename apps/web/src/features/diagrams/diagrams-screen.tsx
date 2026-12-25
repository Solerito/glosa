"use client";

import type { StoredProject } from "@glosa/engine";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../components/button";
import { EmptyState } from "../../components/empty-state";
import { Notice } from "../../components/notice";
import { Progress } from "../../components/progress";
import { ScreenTitle } from "../../components/screens/screen-title";
import { usePageTitle } from "../../components/screens/use-page-title";
import { entryKey, goTo } from "../../navigation/fragment";
import { projectStore } from "../../project/use-project";
import { diagramTexts as texts } from "../../texts/es-diagrams";
import { type Canvas, loadCanvas, readyCanvas } from "./canvas/load";
import { DiagramTable } from "./diagram-table";
import {
  buildGraph,
  chooseTable,
  type Diagram,
  keepDiagram,
  readyDiagram,
  wantsTable,
} from "./session";

/** Antes de esto, un botón que aparece y desaparece solo estorba. */
const CANCEL_AFTER_MS = 1000;

export function DiagramsScreen({ project }: { project: StoredProject }) {
  usePageTitle(texts.metaTitle);
  const [entry] = useState(entryKey);
  const [diagram, setDiagram] = useState<Diagram | null>(() => readyDiagram(project));
  const [canvas, setCanvas] = useState<{ Canvas: Canvas } | null>(() => {
    const found = readyCanvas();
    return found ? { Canvas: found } : null;
  });
  const [unprepared, setUnprepared] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [table, setTable] = useState(() => wantsTable(project, entry));
  const [slow, setSlow] = useState(false);
  const [asked, setAsked] = useState(false);
  const again = useRef<HTMLButtonElement>(null);
  const stopped = useRef(false);
  const top = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const switched = useRef(false);

  // «Reintentar» y «Colocar otra vez» desaparecen al pulsarlos: el foco no se queda sin sitio.
  const toTitle = () => top.current?.querySelector("h1")?.focus({ preventScroll: true });

  // El botón cambia de sitio con el dibujo: el foco se va con él.
  // biome-ignore lint/correctness/useExhaustiveDependencies: al cambiar de una vista a la otra.
  useLayoutEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    toggle.current?.focus({ preventScroll: true });
  }, [table]);

  const graph = diagram?.graph;
  const outcome = diagram?.outcome ?? null;
  const isEmpty = graph?.nodes.length === 0;
  const placing = graph !== undefined && !isEmpty && outcome === null;

  const settle = (next: Diagram) => {
    keepDiagram(project, next);
    setDiagram(next);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` vuelve a pedirlo.
  useEffect(() => {
    if (diagram && canvas) return;
    let alive = true;
    setUnprepared(false);
    Promise.all([diagram?.graph ?? buildGraph(project.model), loadCanvas()]).then(
      ([built, Canvas]) => {
        if (!alive) return;
        setCanvas({ Canvas });
        setDiagram((found) => found ?? { graph: built, outcome: null });
      },
      () => alive && setUnprepared(true),
    );
    return () => {
      alive = false;
    };
  }, [project, attempt]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: una colocación por grafo.
  useEffect(() => {
    if (!placing || !graph) return;
    let alive = true;
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), CANCEL_AFTER_MS);
    void projectStore.layout(graph).then((result) => {
      if (alive) settle({ graph, outcome: result });
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      // Al salir de la pantalla no sigue colocando.
      projectStore.cancelLayout();
    };
  }, [graph, placing]);

  // El botón de cancelar ha desaparecido: el foco pasa al que lo sustituye.
  useEffect(() => {
    if (!stopped.current || outcome?.status !== "cancelled") return;
    stopped.current = false;
    again.current?.focus();
  }, [outcome]);

  function open(ref: string) {
    const module = project.model.modules.find(({ id }) => id === ref);
    goTo(module ? { module: module.path } : { symbol: ref });
  }

  const header = (
    <header ref={top} className="diagram-column space-y-2">
      <ScreenTitle>{texts.title}</ScreenTitle>
      <p className="max-w-prose">{texts.lead}</p>
    </header>
  );

  if (unprepared) {
    return (
      <div className="space-y-6">
        {header}
        <div className="diagram-column space-y-6">
          <Notice kind="error">{texts.unprepared}</Notice>
          <Button
            onClick={() => {
              toTitle();
              setAttempt((count) => count + 1);
            }}
          >
            {texts.retry}
          </Button>
        </div>
      </div>
    );
  }
  if (!graph || !canvas) {
    return (
      <div className="space-y-6">
        {header}
        <div className="diagram-column">
          <Progress label={texts.placingLabel}>{texts.preparing}</Progress>
        </div>
      </div>
    );
  }
  if (isEmpty) {
    return (
      <div className="space-y-6">
        {header}
        <div className="diagram-column">
          <EmptyState>{texts.empty}</EmptyState>
        </div>
      </div>
    );
  }

  const { nodes, edges, omitted } = graph;
  const layout = outcome?.status === "done" ? outcome.layout : null;
  const stop = outcome && outcome.status !== "done" ? outcome : null;
  const drawn = layout !== null && !table;
  const { Canvas } = canvas;
  const toggleButton = layout && (
    <Button
      ref={toggle}
      onClick={() => {
        switched.current = true;
        chooseTable(project, entry, !table);
        setTable(!table);
      }}
    >
      {table ? texts.asDrawing : texts.asTable}
    </Button>
  );

  return (
    <div className="space-y-4">
      {header}
      <p className="diagram-column text-faded tabular-nums">
        {texts.summary(nodes.length, edges.length)}{" "}
        {omitted.nodes > 0 || omitted.edges > 0
          ? texts.hidden(omitted.nodes, omitted.edges)
          : texts.nothingHidden}
      </p>

      {placing && (
        <div className="diagram-column">
          <div className="max-w-md space-y-3">
            <Progress label={texts.placingLabel}>{texts.placing}</Progress>
            {slow && (
              <Button
                onClick={() => {
                  stopped.current = true;
                  settle({ graph, outcome: { status: "cancelled" } });
                  projectStore.cancelLayout();
                }}
              >
                {texts.cancel}
              </Button>
            )}
          </div>
        </div>
      )}
      {stop && (
        <div className="diagram-column space-y-3">
          {stop.status === "cancelled" ? (
            <p role="status">{texts.cancelled}</p>
          ) : (
            <div role="alert">
              <Notice kind="error">
                {stop.code === "layout-timeout" ? texts.timeout : texts.failed}
              </Notice>
            </div>
          )}
          <Button
            ref={again}
            onClick={() => {
              toTitle();
              settle({ graph, outcome: null });
            }}
          >
            {texts.again}
          </Button>
        </div>
      )}

      {!drawn && toggleButton && <div className="diagram-column">{toggleButton}</div>}
      {drawn && (
        <>
          <Canvas
            graph={graph}
            layout={layout}
            label={texts.label}
            onOpen={open}
            // Abrir y cerrar pide otro grafo: llega con los filtros (2.9).
            onToggleGroup={() => setAsked(true)}
          >
            {toggleButton}
          </Canvas>
          <p role="status" className="diagram-column text-faded">
            {asked ? texts.groupsLater : ""}
          </p>
        </>
      )}
      {(table || stop) && (
        <div className="diagram-column">
          <DiagramTable graph={graph} onOpen={open} />
        </div>
      )}
    </div>
  );
}
