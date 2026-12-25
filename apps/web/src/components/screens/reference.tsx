"use client";

import type { StoredProject } from "@glosa/engine";
import { type ReactNode, startTransition, useEffect, useState } from "react";
import { type Route, routeHref } from "../../navigation/fragment";
import {
  type Folder,
  loadReference,
  type ReferenceData,
  readyReference,
} from "../../project/reference";
import { failReasonText } from "../../texts/es-project";
import { referenceTexts } from "../../texts/es-reference";
import { Button } from "../button";
import { Header, type Section } from "../header";
import { type IndexContent, type IndexItem, IndexNav } from "../index-nav";
import { Notice } from "../notice";
import { Progress } from "../progress";
import { ReferenceHome } from "../reference/home";
import { ModuleView } from "../reference/module";
import { Go, rowLink } from "../reference/parts";
import { SymbolView } from "../reference/symbol";
import { Search } from "../search";
import { formatNumber } from "./format";
import { ScreenTitle } from "./screen-title";
import { usePageTitle } from "./use-page-title";

const texts = referenceTexts;
/** Hasta aquí el índice sale desplegado entero. */
const OPEN_ALL = 60;
const PAGE = 100;

interface IndexState {
  /** Lo que la persona ha abierto o cerrado. */
  open: Map<string, boolean>;
  shown: Map<string, number>;
}
/** Se conserva al ir al resumen y volver. */
const indexStates = new WeakMap<StoredProject, IndexState>();

function indexItems(
  data: ReferenceData,
  { open, shown }: IndexState,
  current: string | null,
  changed: () => void,
): IndexItem[] {
  const items: IndexItem[] = [
    { label: texts.home, href: routeHref({}), current: current === null },
  ];
  const isOpen = ({ path }: Folder) =>
    open.get(path) ?? (data.ordered.length <= OPEN_ALL || current?.startsWith(`${path}/`) === true);

  // Sin recursión: una pila con lo que queda por pintar, del revés.
  const pending: (IndexItem | { folder: Folder; depth: number })[] = [];
  const spread = (folder: Folder, depth: number) => {
    const count = shown.get(folder.path) ?? PAGE;
    const total = folder.folders.length + folder.files.length;
    const next: typeof pending = folder.folders
      .slice(0, count)
      .map((child) => ({ folder: child, depth }));
    for (const file of folder.files.slice(0, Math.max(0, count - folder.folders.length))) {
      next.push({
        label: file.name,
        href: routeHref({ module: file.path }),
        ...(file.failure
          ? { note: texts.failedDetail(failReasonText(file.failure, file.language)) }
          : { detail: formatNumber(file.symbols) }),
        depth,
        current: file.path === current,
      });
    }
    if (total > count) {
      next.push({
        key: `more:${folder.path}`,
        label: texts.more(formatNumber(total - count)),
        depth,
        isMore: true,
        onPress: () => {
          shown.set(folder.path, count + PAGE);
          changed();
        },
      });
    }
    pending.push(...next.reverse());
  };

  spread(data.tree, 0);
  for (let item = pending.pop(); item; item = pending.pop()) {
    if (!("folder" in item)) {
      items.push(item);
      continue;
    }
    const { folder, depth } = item;
    const expanded = isOpen(folder);
    items.push({
      key: `folder:${folder.path}`,
      label: `${folder.name}/`,
      depth,
      expanded,
      onPress: () => {
        open.set(folder.path, !expanded);
        changed();
      },
    });
    if (expanded) spread(folder, depth + 1);
  }
  return items;
}

export function useReference(project: StoredProject) {
  const [data, setData] = useState(() => readyReference(project));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` vuelve a pedirlo.
  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadReference(project).then(
      // En una transición: pintar un proyecto grande se reparte en varias tareas.
      (loaded) => alive && startTransition(() => setData(loaded)),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [project, attempt]);
  return { data, failed, retry: () => setAttempt((count) => count + 1) };
}

function Broken() {
  return (
    <div className="space-y-4">
      <ScreenTitle>{texts.broken}</ScreenTitle>
      <p>{texts.brokenBody}</p>
      <Go to={{}} className={rowLink}>
        {texts.brokenHome}
      </Go>
    </div>
  );
}

export function ReferenceScreen({
  project,
  route,
  hash,
  sections,
  notice,
  onReady,
}: {
  project: StoredProject;
  route: Route;
  /** La clave de la vista: cada destino se pinta de cero. */
  hash: string;
  sections: Section[];
  /** Si se ha guardado. */
  notice?: ReactNode;
  /** El destino ya está pintado: toca colocar la página. */
  onReady: ReactNode;
}) {
  const { data, failed, retry } = useReference(project);
  const [, setRevision] = useState(0);
  let state = indexStates.get(project);
  if (!state) {
    state = { open: new Map(), shown: new Map() };
    indexStates.set(project, state);
  }

  let screen: ReactNode;
  let index: IndexContent | undefined;
  let title: string = texts.metaTitle;
  if (failed) {
    screen = (
      <div className="space-y-4">
        <ScreenTitle>{texts.title}</ScreenTitle>
        <Notice kind="error">{texts.failed}</Notice>
        <Button onClick={retry}>{texts.retry}</Button>
      </div>
    );
  } else if (!data) {
    screen = <Progress label={texts.loadingLabel}>{texts.loading}</Progress>;
  } else {
    const entry = route.symbol === null ? null : data.symbols.get(route.symbol);
    const path = entry?.module.path ?? route.module;
    const file = path === null ? null : data.files.get(path);
    const lineCount = file?.module?.lineCount;
    index = {
      title: data.model.name,
      items: indexItems(data, state, file?.path ?? null, () => setRevision((count) => count + 1)),
    };
    const broken =
      route.broken ||
      entry === undefined ||
      file === undefined ||
      // Un archivo vacío se enseña con una línea.
      (route.line !== null && lineCount !== undefined && route.line > Math.max(1, lineCount));
    if (broken) screen = <Broken />;
    else if (entry) {
      title = texts.symbolMetaTitle;
      screen = <SymbolView project={project} data={data} entry={entry} />;
    } else if (file) {
      title = texts.moduleMetaTitle;
      screen = <ModuleView project={project} data={data} file={file} line={route.line} />;
    } else screen = <ReferenceHome data={data} />;
  }

  // El título de la página nunca lleva nombres del proyecto.
  usePageTitle(title);

  return (
    <>
      <Header
        homeHref="/"
        sections={sections}
        index={index}
        tools={<Search project={project} />}
        privacy
      />
      <div className="px-4 pb-16 min-[900px]:grid min-[900px]:grid-cols-[15rem_minmax(0,1fr)] min-[900px]:gap-x-8 min-[900px]:px-8">
        <div className="index-column">{index && <IndexNav {...index} />}</div>
        <main id="contenido" className="@container min-w-0 max-w-6xl pt-4">
          {notice}
          <div key={hash}>
            {screen}
            {data && onReady}
          </div>
        </main>
      </div>
    </>
  );
}
