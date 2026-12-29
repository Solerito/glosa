"use client";

import type { ModuleId, ProjectModel, StoredProject } from "@glosa/engine";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { Button } from "../../components/button";
import { useKeepFocus } from "../../components/keep-focus";
import { Notice } from "../../components/notice";
import { Progress } from "../../components/progress";
import { ScreenTitle } from "../../components/screens/screen-title";
import { usePageTitle } from "../../components/screens/use-page-title";
import { entryKey, goTo, readRoute, replaceTo, useHash } from "../../navigation/fragment";
import { projectStore } from "../../project/use-project";
import { diagramTexts as texts } from "../../texts/es-diagrams";
import { type Canvas, loadCanvas, readyCanvas } from "./canvas/load";
import { DiagramTable } from "./diagram-table";
import { type Action, bareOf, type Empty, emptyOf } from "./empty";
import { ExportPanel } from "./export-panel";
import { Filters } from "./filters";
import { FunctionPicker } from "./function-picker";
import { isCallable, isStatic, overloadKey } from "./functions";
import { boxesOfCycle, CycleList, FolderList } from "./lists";
import { foldersOf, type Kind, type Params, readParams, targetFor } from "./params";
import {
  buildGraph,
  type Choices,
  choicesOf,
  choose,
  type Diagram,
  keepDiagram,
  readyDiagram,
  requestFor,
  requestKey,
} from "./session";
import { TypeNav } from "./type-nav";

/** Antes de esto, un botón que aparece y desaparece solo estorba. */
const CANCEL_AFTER_MS = 1000;

/** La función pedida: si está, y si se puede dibujar con los filtros que hay. */
function originOf(project: StoredProject, symbol: string | null, tests: boolean) {
  if (symbol === null) return null;
  const found = project.model.symbols?.find(({ id }) => id === symbol);
  if (!found) return { name: "", problem: "missing" as const };
  if (!isCallable(found.kind)) return { name: "", problem: "other" as const };
  const module = project.model.modules.find(({ id }) => id === found.moduleId);
  const isTest =
    !tests && project.model.files.some((file) => file.isTest && file.path === module?.path);
  const name = `${found.qualifiedName}${isStatic(found) ? ` (${texts.static})` : ""}`;
  return { name, problem: isTest ? ("test" as const) : null };
}

/** La caja de la función pedida, que puede llevar el `id` de otra de sus sobrecargas. */
function originBox(model: ProjectModel, symbol: string, boxes: ReadonlySet<string>) {
  if (boxes.has(symbol)) return symbol;
  const found = model.symbols.find(({ id }) => id === symbol);
  if (!found) return null;
  const key = overloadKey(found);
  const same = model.symbols.find((one) => boxes.has(one.id) && overloadKey(one) === key);
  return same?.id ?? null;
}

export function DiagramsScreen({ project }: { project: StoredProject }) {
  usePageTitle(texts.metaTitle);
  const hash = useHash();
  const route = useMemo(() => readRoute(hash), [hash]);
  const entry = entryKey();
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const folderLists = useMemo(() => {
    const found = new Map<Kind, string[]>();
    return (kind: Kind) => {
      let folders = found.get(kind);
      if (!folders) {
        folders = foldersOf(project.model, kind);
        found.set(kind, folders);
      }
      return folders;
    };
  }, [project]);

  const params = readParams(route, folderLists);
  const chosen = choicesOf(project, entry);
  const origin = useMemo(
    () => originOf(project, params.symbol, chosen.tests),
    [project, params.symbol, chosen.tests],
  );
  const request = origin?.problem ? null : requestFor(params, chosen);
  const key = request && requestKey(request);
  const current = key === null ? null : readyDiagram(project, key);
  const complete =
    current && (current.outcome !== null || current.graph.nodes.length === 0) ? current : null;
  // El dibujo de antes se queda a la vista hasta que llega el nuevo, con lo que se pidió para él.
  const previous = useRef<{
    diagram: Diagram;
    folder: string | null;
    symbol: string | null;
    tests: boolean;
  } | null>(null);
  if (complete) {
    const { folder, symbol } = params;
    previous.current = { diagram: complete, folder, symbol, tests: chosen.tests };
  } else if (key === null || current?.graph === previous.current?.diagram.graph) {
    // «Colocar otra vez» es el mismo dibujo: no hay uno de antes.
    previous.current = null;
  }
  const drawnFor = previous.current;
  const shown = drawnFor?.diagram ?? null;
  const stale = key !== null && complete === null && shown !== null;
  const placing = current !== null && current.outcome === null && current.graph.nodes.length > 0;

  const [canvas, setCanvas] = useState<{ Canvas: Canvas } | null>(() => {
    const found = readyCanvas();
    return found ? { Canvas: found } : null;
  });
  /** La petición que no se ha podido preparar. */
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [slow, setSlow] = useState(false);
  const [cycleStart, setCycleStart] = useState<ModuleId | null>(null);
  const cycleChosen = useRef(false);
  const keep = useKeepFocus();
  const again = useRef<HTMLButtonElement>(null);
  const stopped = useRef(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const switched = useRef(false);

  // El botón cambia de sitio con el dibujo: el foco se va con él.
  // biome-ignore lint/correctness/useExhaustiveDependencies: al cambiar de una vista a la otra.
  useLayoutEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    toggle.current?.focus({ preventScroll: true });
  }, [chosen.table]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` vuelve a pedirlo.
  useEffect(() => {
    let alive = true;
    setFailed(null);
    const lost = () => alive && setFailed(key ?? "");
    loadCanvas().then((Canvas) => alive && setCanvas({ Canvas }), lost);
    if (request && key !== null && !readyDiagram(project, key)) {
      buildGraph(project.model, request, projectStore.diagram, () => alive).then((built) => {
        if (!alive || !built) return;
        keepDiagram(project, key, { ...built, outcome: null });
        redraw();
      }, lost);
    }
    return () => {
      alive = false;
      projectStore.cancelDiagram();
    };
  }, [project, key, attempt]);

  const unplaced = placing ? current.graph : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: una colocación por grafo.
  useEffect(() => {
    if (!unplaced || !current || key === null) return;
    let alive = true;
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), CANCEL_AFTER_MS);
    void projectStore.layout(unplaced).then((outcome) => {
      if (!alive) return;
      keepDiagram(project, key, { ...current, outcome });
      redraw();
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      // Al salir de la pantalla o pedir otro no sigue colocando.
      projectStore.cancelLayout();
    };
  }, [unplaced]);

  const stop = !stale && shown?.outcome && shown.outcome.status !== "done" ? shown.outcome : null;

  // El botón de cancelar ha desaparecido: el foco pasa al que lo sustituye, no se queda en el título.
  useLayoutEffect(() => {
    if (!stopped.current || stop?.status !== "cancelled") return;
    stopped.current = false;
    again.current?.focus();
  }, [stop]);

  const cycle = shown?.cycles.find(([first]) => first === cycleStart) ?? null;
  const highlight = useMemo(() => {
    const boxes = cycle && shown ? boxesOfCycle(shown.graph, project.model, cycle) : null;
    // Con la carpeta cambiada, sus módulos pueden no estar: no se atenúa todo.
    return boxes && boxes.size > 0 ? boxes : null;
  }, [shown, cycle, project]);

  function open(ref: string) {
    const module = project.model.modules.find(({ id }) => id === ref);
    goTo(module ? { module: module.path } : { symbol: ref });
  }
  /** La profundidad, la carpeta y el sentido se afinan sin llenar el historial. */
  const refine = (changed: Partial<Params>) => replaceTo(targetFor({ ...params, ...changed }));
  const set = (changed: Partial<Choices>) => {
    choose(project, entry, changed);
    redraw();
  };
  function apply(action: Action) {
    if ("params" in action) refine(action.params);
    else set(action.choices);
  }
  function toggleGroup(id: string) {
    const collapsed = shown?.graph.groups.find((group) => group.id === id)?.collapsed;
    set({ groups: new Map(chosen.groups).set(id, collapsed ? "open" : "closed") });
  }
  const settle = (next: Diagram) => {
    if (key !== null) keepDiagram(project, key, next);
    redraw();
  };

  const graph = shown?.graph;
  const counted = graph ?? current?.graph;
  const layout = shown?.outcome?.status === "done" ? shown.outcome.layout : null;
  const drawn = layout !== null && !chosen.table;
  const from = drawnFor?.symbol ?? null;
  const originId = useMemo(
    () =>
      graph?.kind === "calls" && from !== null
        ? originBox(project.model, from, new Set(graph.nodes.map(({ id }) => id)))
        : null,
    [project, graph, from],
  );
  const isEmpty = graph?.nodes.length === 0;
  const unprepared = failed !== null && failed === (key ?? "");
  const hidden = counted && (counted.omitted.nodes > 0 || counted.omitted.edges > 0);
  const toggleButton = layout && !isEmpty && (
    <Button
      ref={toggle}
      onClick={() => {
        switched.current = true;
        set({ table: !chosen.table });
      }}
    >
      {chosen.table ? texts.asDrawing : texts.asTable}
    </Button>
  );
  const { folder, direction } = params;
  // Solo lo que hace falta para mirar qué ha quedado fuera; recorre el modelo.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `params` es otro en cada pintado.
  const nothing = useMemo((): Empty | null => {
    if (origin?.problem === "test") {
      const action = { label: texts.includeTests, choices: { tests: true } };
      return { text: texts.testFunction, actions: [action] };
    }
    if (!graph || stale || unprepared) return null;
    return isEmpty
      ? emptyOf(project.model, params, chosen)
      : bareOf(project.model, params, chosen, graph);
  }, [project, graph, stale, unprepared, origin, chosen, folder, direction]);

  return (
    <div className="space-y-4" {...keep}>
      <div className="diagram-column space-y-4">
        <ScreenTitle>{texts.title}</ScreenTitle>
        <TypeNav params={params} folders={folderLists} />
        {route.broken && <Notice kind="warning">{texts.broken}</Notice>}
        {params.ignored.map((what) => (
          <Notice key={what} kind="warning">
            {texts.ignored[what]}
          </Notice>
        ))}
        <Filters
          params={params}
          chosen={chosen}
          folders={folderLists(params.kind)}
          onParams={refine}
          onChoose={set}
        />
        {params.kind === "calls" && (
          <div className="space-y-4" data-focus-region>
            {origin?.problem === "missing" && (
              <Notice kind="warning">{texts.missingFunction}</Notice>
            )}
            {origin?.problem === "other" && <Notice kind="warning">{texts.notAFunction}</Notice>}
            {origin?.name && (
              <p tabIndex={-1} data-focus-home>
                {texts.chosen}{" "}
                <strong className="font-mono text-sm [overflow-wrap:anywhere]" translate="no">
                  {origin.name}
                </strong>
              </p>
            )}
            <FunctionPicker
              project={project}
              tests={chosen.tests}
              chosen={origin?.name ? params.symbol : null}
              onPick={(symbol) => goTo(targetFor({ ...params, symbol }))}
              onIncludeTests={() => set({ tests: true })}
            />
          </div>
        )}
        <p role="status" className="text-faded tabular-nums empty:m-0">
          {stale
            ? texts.updating
            : counted &&
              !isEmpty &&
              `${texts.summary(counted.nodes.length, counted.edges.length)} ${
                hidden
                  ? `${texts.hidden(counted.omitted.nodes, counted.omitted.edges)} ${
                      counted.kind === "calls"
                        ? texts.seeHiddenCalls
                        : counted.kind === "architecture"
                          ? texts.seeHiddenArchitecture
                          : texts.seeHidden
                    }`
                  : texts.nothingHidden
              }`}
        </p>
      </div>

      {unprepared && (
        <div className="diagram-column space-y-4">
          <Notice kind="error">{texts.unprepared}</Notice>
          <Button onClick={() => setAttempt((count) => count + 1)}>{texts.retry}</Button>
        </div>
      )}
      {!unprepared && key !== null && !shown && !current && (
        <div className="diagram-column">
          <Progress label={texts.placingLabel}>{texts.preparing}</Progress>
        </div>
      )}
      {placing && (slow || !shown || shown.graph === current.graph) && (
        <div className="diagram-column">
          <div className="max-w-md space-y-3">
            <Progress label={texts.placingLabel}>{texts.placing}</Progress>
            {slow && (
              <Button
                onClick={() => {
                  stopped.current = true;
                  settle({ ...current, outcome: { status: "cancelled" } });
                  projectStore.cancelLayout();
                }}
              >
                {texts.cancel}
              </Button>
            )}
          </div>
        </div>
      )}
      {stop && shown && (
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
          <Button ref={again} onClick={() => settle({ ...shown, outcome: null })}>
            {texts.again}
          </Button>
        </div>
      )}

      {/* La región está siempre: así se anuncia lo que aparece en ella. */}
      <div className="diagram-column space-y-3 empty:m-0">
        <div role="status" className="max-w-prose space-y-1 text-faded empty:m-0">
          {nothing && <p>{nothing.text}</p>}
          {nothing?.note && <p>{nothing.note}</p>}
        </div>
        {nothing && nothing.actions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {nothing.actions.map((action) => (
              <Button key={action.label} className="py-1" onClick={() => apply(action)}>
                {action.label}
              </Button>
            ))}
          </div>
        )}
      </div>

      {graph && canvas && !unprepared && (
        <div className="space-y-4" data-stale={stale || undefined} aria-busy={stale}>
          {!drawn && toggleButton && <div className="diagram-column">{toggleButton}</div>}
          {drawn && !isEmpty && (
            <canvas.Canvas
              graph={graph}
              layout={layout}
              label={texts.labels[graph.kind]}
              onOpen={open}
              onToggleGroup={toggleGroup}
              highlight={highlight}
              highlightScroll={cycleChosen}
              origin={originId}
            >
              {toggleButton}
            </canvas.Canvas>
          )}
          {!isEmpty && (chosen.table || stop) && (
            <div className="diagram-column">
              <DiagramTable graph={graph} onOpen={open} />
            </div>
          )}
          {!isEmpty && (
            <div className="diagram-column space-y-6">
              {graph.kind !== "entities" &&
                graph.edges.some((edge) => edge.confidence !== "exact") && (
                  <p className="max-w-prose">{texts.ambiguous[graph.kind]}</p>
                )}
              <ExportPanel
                graph={graph}
                layout={layout}
                name={project.model.name}
                origin={originId}
              />
              {(chosen.groups.size > 0 || graph.groups.length > 0) && (
                <div className="space-y-2">
                  <FolderList graph={graph} onToggle={toggleGroup} />
                  {chosen.groups.size > 0 && (
                    <Button onClick={() => set({ groups: new Map() })}>{texts.regroup}</Button>
                  )}
                </div>
              )}
              {graph.kind === "dependencies" && (
                <CycleList
                  model={project.model}
                  cycles={shown?.cycles ?? []}
                  folder={drawnFor?.folder ?? null}
                  tests={drawnFor?.tests ?? false}
                  chosen={cycle}
                  onChoose={(next) => {
                    cycleChosen.current = next !== null;
                    setCycleStart(next?.[0] ?? null);
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
