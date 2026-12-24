"use client";

import { useEffect, useState } from "react";
import { goToView } from "../../navigation/fragment";
import type { ProjectState } from "../../project/store";
import { projectStore } from "../../project/use-project";
import { es } from "../../texts/es";
import type { Progress as JobProgress } from "../../worker/supervisor";
import { Button } from "../button";
import { Notice } from "../notice";
import { Progress } from "../progress";
import { formatNumber } from "./format";
import { ScreenTitle } from "./screen-title";

/** Menos de los 250 ms que se piden. */
const REFRESH_MS = 200;

export async function startAnalysis() {
  if (await projectStore.analyze()) {
    // Solo si sigue en el proyecto: quien se ha ido a la portada no vuelve a la fuerza.
    if (window.location.pathname === "/proyecto") goToView("referencia");
  }
}

function Avoided({ title, items }: { title: string; items: JobProgress["avoided"] }) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-2">
      <Notice kind="warning">{title}</Notice>
      <ul className="space-y-1">
        {items.map(({ path, reason }) => (
          <li key={path} className="break-all text-sm">
            <span className="font-mono" translate="no">
              {path}
            </span>
            : {es.failReasons[reason]}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Analysis() {
  const [progress, setProgress] = useState<JobProgress | undefined>(projectStore.progress);

  useEffect(() => {
    const timer = setInterval(() => setProgress(projectStore.progress()), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  const phase = progress?.phase ?? "start";
  const done = progress?.done ?? 0;
  const total = progress?.total ?? 0;
  // Leer, cargar y analizar se alternan en cada archivo: para el lector de pantalla son una sola.
  const spoken = phase === "read" || phase === "load" ? "parse" : phase;
  const percent = total === 0 ? 0 : Math.floor((done * 4) / total) * 25;

  return (
    <div className="max-w-2xl space-y-5">
      <ScreenTitle>{es.analysis.title}</ScreenTitle>
      <p role="status" className="sr-only">
        {es.analysis.announce(es.analysis.phases[spoken], percent)}
      </p>
      <Progress
        label={es.analysis.label}
        value={total === 0 ? undefined : done}
        max={total === 0 ? undefined : total}
      >
        <span data-testid="progress-phase">{es.analysis.phases[phase]}.</span>{" "}
        {total > 0 && es.analysis.count(formatNumber(done), formatNumber(total))}
      </Progress>
      {/* Alto fijo: el botón no salta con cada archivo. */}
      <p className="h-12 overflow-hidden break-all font-mono text-sm leading-6" translate="no">
        {progress?.path}
      </p>
      <Button onClick={() => projectStore.cancel()}>{es.analysis.cancel}</Button>
      {/* Está siempre, para que el lector de pantalla oiga lo que se le pone dentro. */}
      <div aria-live="polite">
        {progress && <Avoided title={es.analysis.avoided} items={progress.avoided} />}
      </div>
    </div>
  );
}

export function Failure({
  state,
  onBack,
}: {
  state: Extract<ProjectState, { status: "failed" }>;
  onBack: () => void;
}) {
  return (
    <div className="max-w-2xl space-y-5">
      <ScreenTitle>{es.analysis.failedTitle}</ScreenTitle>
      <Notice kind="error">{es.errors[state.error.code]}</Notice>
      {state.error.code === "too-many-restarts" && (
        <Avoided title={es.analysis.culprits} items={state.avoided} />
      )}
      <div className="flex flex-wrap gap-3">
        <Button variant="primary" onClick={() => void startAnalysis()}>
          {es.analysis.retry}
        </Button>
        <Button onClick={onBack}>{es.analysis.back}</Button>
      </div>
    </div>
  );
}
