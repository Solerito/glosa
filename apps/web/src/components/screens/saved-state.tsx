"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { ProjectState, SaveState } from "../../project/store";
import { projectStore } from "../../project/use-project";
import { deleteProject } from "../../storage/projects";
import { es } from "../../texts/es";
import { projectTexts, savedProjectTexts } from "../../texts/es-project";
import { Button } from "../button";
import { Notice } from "../notice";
import { Progress } from "../progress";
import { ConfirmRemove } from "./confirm-remove";
import { ScreenTitle } from "./screen-title";

const texts = savedProjectTexts;

/** Dice si el análisis ha quedado guardado. Está siempre, para que se oiga al cambiar. */
export function SaveNotice({ save }: { save: SaveState }) {
  return (
    <div aria-live="polite" className="mb-4 text-sm empty:mb-0">
      {save === "saving" && <p className="text-faded">{texts.saving}</p>}
      {save === "saved" && <p className="text-faded">{texts.done}</p>}
      {save === "too-large" && <Notice kind="warning">{texts.tooLarge}</Notice>}
      {save === "quota" && <Notice kind="warning">{texts.quota}</Notice>}
      {save === "unavailable" && <Notice kind="warning">{texts.blocked}</Notice>}
      {save === "removed" && <Notice kind="warning">{texts.removedElsewhere}</Notice>}
    </div>
  );
}

/** Mientras se abre un guardado, o cuando no se puede. */
export function Restore({
  state,
}: {
  state: Extract<ProjectState, { status: "restoring" | "missing" | "unreadable" }>;
}) {
  const [failed, setFailed] = useState(false);
  /** El guardado por cuyo borrado se está preguntando. */
  const [asking, setAsking] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  if (state.status === "restoring") {
    return <Progress label={texts.openingLabel}>{texts.opening}</Progress>;
  }
  const home = (
    <Link
      href="/"
      className="inline-flex min-h-11 items-center text-verdigris underline underline-offset-4 hover:decoration-2"
    >
      {projectTexts.home}
    </Link>
  );
  if (state.status === "missing") {
    return (
      <div key="missing" className="space-y-4">
        <ScreenTitle>{texts.missing}</ScreenTitle>
        <p>{texts.missingBody}</p>
        {home}
      </div>
    );
  }
  // El botón vuelve a estar en el siguiente pintado.
  const back = () => requestAnimationFrame(() => opener.current?.focus());
  const remove = () => {
    setAsking(null);
    deleteProject(state.id).then(
      () => projectStore.forget(state.id),
      () => {
        setFailed(true);
        back();
      },
    );
  };
  const cancel = () => {
    setAsking(null);
    back();
  };
  return (
    <div key="unreadable" className="space-y-4">
      <ScreenTitle>{texts.unreadable}</ScreenTitle>
      <Notice kind="error">{texts.reasons[state.code]}</Notice>
      {failed && <Notice kind="error">{es.saved.removeFailed}</Notice>}
      {asking === state.id ? (
        <ConfirmRemove question={texts.confirmThis} onCancel={cancel} onConfirm={remove} />
      ) : (
        <div className="flex flex-wrap items-center gap-4">
          {(state.code === "stored-version" || state.code === "stored-invalid") && (
            <Button ref={opener} onClick={() => setAsking(state.id)}>
              {es.saved.remove}
            </Button>
          )}
          {home}
        </div>
      )}
    </div>
  );
}
