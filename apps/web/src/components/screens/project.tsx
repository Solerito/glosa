"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo } from "react";
import { loadCanvas } from "../../features/diagrams/canvas/load";
import { DiagramsScreen } from "../../features/diagrams/diagrams-screen";
import { loadDiff } from "../../features/readme/diff/load";
import { ReadmeScreen } from "../../features/readme/readme-screen";
import { readySession } from "../../features/readme/session";
import {
  entryKey,
  readRoute,
  takeScroll,
  useHash,
  useProjectId,
  VIEWS,
  type ViewId,
  viewHref,
} from "../../navigation/fragment";
import { loadReference } from "../../project/reference";
import { projectStore, useProject, useSave } from "../../project/use-project";
import { es } from "../../texts/es";
import { projectTexts, savedProjectTexts } from "../../texts/es-project";
import { Header } from "../header";
import { Progress } from "../progress";
import { loadMarkdown } from "../safe-markdown";
import { Search } from "../search";
import { Analysis, Failure } from "./analysis";
import { Coverage } from "./coverage";
import { Export } from "./export";
import { ReferenceScreen } from "./reference";
import { Review } from "./review";
import { Restore, SaveNotice } from "./saved-state";
import { ScreenTitle } from "./screen-title";
import { Summary } from "./summary";

export const homeLink =
  "inline-flex min-h-11 items-center text-verdigris underline underline-offset-4 hover:decoration-2";

/** Soltar un archivo aquí no abre nada, y tampoco saca de la página. */
function useIgnoreDrops() {
  useEffect(() => {
    const ignore = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", ignore);
    window.addEventListener("drop", ignore);
    return () => {
      window.removeEventListener("dragover", ignore);
      window.removeEventListener("drop", ignore);
    };
  }, []);
}

/**
 * Coloca la página cuando el destino ya está pintado: donde estaba al volver atrás o adelante, en la
 * línea pedida, o arriba. Va detrás del contenido para que sus efectos corran después.
 */
function Place({ line }: { line: number | null }) {
  useLayoutEffect(() => {
    const back = takeScroll();
    // Sin devolver nada: hay navegadores en los que `scrollTo` da una promesa, y React la tomaría
    // por la función de limpieza.
    const target =
      back !== null || line === null ? null : document.querySelector(`[data-line="${line}"]`);
    if (target) target.scrollIntoView({ block: "center" });
    else window.scrollTo(0, back ?? 0);
  }, [line]);
  return null;
}

export function Project() {
  const state = useProject();
  const hash = useHash();
  const route = useMemo(() => readRoute(hash), [hash]);
  const { view } = route;
  useIgnoreDrops();

  const save = useSave();
  const wanted = useProjectId();

  // Tras recargar, o con un enlace a otro guardado.
  const current = "id" in state ? state.id : null;
  const free = ["idle", "saved", "missing", "unreadable"].includes(state.status);
  useEffect(() => {
    if (free && wanted !== null && wanted !== current) void projectStore.openSaved(wanted);
  }, [free, wanted, current]);

  const project = state.status === "done" || state.status === "saved" ? state.project : null;
  // Lo que se descarga tarde, ya: referencia y colores tienen que seguir sin red.
  useEffect(() => {
    if (!project) return;
    projectStore.warmUp(project);
    // Si falla, la pantalla que lo necesite lo vuelve a pedir y lo dice.
    loadReference(project).catch(() => {});
    loadMarkdown().catch(() => {});
    loadDiff().catch(() => {});
    loadCanvas().catch(() => {});
  }, [project]);
  // El borrador del README solo se puede escribir con el proyecto ya guardado. Se avisa desde aquí:
  // puede terminar de guardarse con otra vista delante.
  const draftTarget = state.status === "saved" || save === "saved" ? current : null;
  useEffect(() => {
    if (project) readySession(project, draftTarget)?.attach(draftTarget);
  }, [project, draftTarget]);
  // Un guardado no tiene los archivos: no hay nada que revisar.
  const shown: ViewId = state.status === "saved" && view === "revision" ? "referencia" : view;
  const sections = project
    ? (Object.keys(VIEWS) as ViewId[])
        .filter((id) => state.status === "done" || id !== "revision")
        .map((id) => ({ label: VIEWS[id].section, href: viewHref(id), current: id === shown }))
    : [];
  const notice = state.status === "done" ? <SaveNotice save={save} /> : null;

  if (project && shown === "referencia") {
    return (
      <ReferenceScreen
        project={project}
        route={route}
        hash={hash}
        sections={sections}
        notice={notice}
        onReady={<Place line={route.line} />}
      />
    );
  }

  let screen = null;
  switch (state.status) {
    case "idle":
      // Con un guardado en el fragmento, se está a punto de abrirlo.
      screen = wanted ? (
        <Progress label={savedProjectTexts.openingLabel}>{savedProjectTexts.opening}</Progress>
      ) : (
        <div className="space-y-4">
          <ScreenTitle>{projectTexts.none}</ScreenTitle>
          <p>{projectTexts.noneBody}</p>
          <Link href="/" className={homeLink}>
            {projectTexts.home}
          </Link>
        </div>
      );
      break;
    case "opening":
      screen = <Progress label={es.home.openingLabel}>{es.home.opening[state.source]}</Progress>;
      break;
    case "analyzing":
      screen = <Analysis />;
      break;
    case "failed":
      screen = <Failure state={state} onBack={() => projectStore.setOverrides(state.overrides)} />;
      break;
    case "review":
      screen = <Review state={state} />;
      break;
    case "done":
    case "saved":
      if (shown === "readme") {
        screen = (
          <ReadmeScreen
            project={state.project}
            target={draftTarget}
            savingProject={save === "saving"}
          />
        );
      } else if (shown === "diagramas") screen = <DiagramsScreen project={state.project} />;
      else if (shown === "cobertura") screen = <Coverage project={state.project} />;
      else if (shown === "exportar") {
        screen = <Export project={state.project} target={draftTarget} />;
      } else if (shown === "resumen") screen = <Summary project={state.project} />;
      else if (state.status === "done") screen = <Review state={state} />;
      break;
    case "restoring":
    case "missing":
    case "unreadable":
      screen = <Restore state={state} />;
      break;
  }

  // El dibujo usa el ancho de la ventana; lo demás de esa pantalla sigue en la columna.
  const wide = project !== null && shown === "diagramas";

  return (
    <>
      <Header
        homeHref="/"
        sections={sections}
        tools={project && <Search project={project} />}
        privacy
      />
      <main
        id="contenido"
        className={`px-4 pt-6 pb-16 min-[900px]:px-8 ${wide ? "" : "mx-auto max-w-5xl"}`}
      >
        <div className={wide ? "diagram-column" : undefined}>{notice}</div>
        {screen}
        {/* En diagramas, afinar un filtro cambia la dirección y no mueve la página. */}
        <Place key={shown === "diagramas" ? `diagramas:${entryKey()}` : hash} line={null} />
      </main>
    </>
  );
}
