"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo } from "react";
import {
  readRoute,
  takeScroll,
  useHash,
  VIEWS,
  type ViewId,
  viewHref,
} from "../../navigation/fragment";
import { projectStore, useProject } from "../../project/use-project";
import { es } from "../../texts/es";
import { Header } from "../header";
import { Progress } from "../progress";
import { Analysis, Failure } from "./analysis";
import { ReferenceScreen } from "./reference";
import { Review } from "./review";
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

  const sections =
    state.status === "done"
      ? (Object.keys(VIEWS) as ViewId[]).map((id) => ({
          label: VIEWS[id].section,
          href: viewHref(id),
          current: id === view,
        }))
      : [];

  if (state.status === "done" && view === "referencia") {
    return (
      <ReferenceScreen
        project={state.project}
        route={route}
        hash={hash}
        sections={sections}
        onReady={<Place line={route.line} />}
      />
    );
  }

  let screen = null;
  switch (state.status) {
    case "idle":
      screen = (
        <div className="space-y-4">
          <ScreenTitle>{es.project.none}</ScreenTitle>
          <p>{es.project.noneBody}</p>
          <Link href="/" className={homeLink}>
            {es.project.home}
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
      screen = view === "resumen" ? <Summary state={state} /> : <Review state={state} />;
      break;
  }

  return (
    <>
      <Header homeHref="/" sections={sections} />
      <main id="contenido" className="mx-auto max-w-5xl px-4 pt-6 pb-16 min-[900px]:px-8">
        {screen}
        <Place key={hash} line={null} />
      </main>
    </>
  );
}
