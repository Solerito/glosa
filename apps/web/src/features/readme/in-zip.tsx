"use client";

/** El README dentro del `.zip` de Exportar: el mismo texto que se copia y se descarga. */
import type { StoredProject } from "@glosa/engine";
import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "../../components/button";
import { Notice } from "../../components/notice";
import { followViewLink, viewHref } from "../../navigation/fragment";
import { exportTexts } from "../../texts/es-export";
import { readmeTexts } from "../../texts/es-readme";
import { loadSession, type ReadmeSession, readySession } from "./session";

const texts = exportTexts;
const nothing = () => () => {};
const none = () => null;

export function useZipReadme(project: StoredProject, target: string | null) {
  const [session, setSession] = useState<ReadmeSession | null>(() => readySession(project, target));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` vuelve a pedirlo.
  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadSession(project, target).then(
      (loaded) => alive && setSession(loaded),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [project, target, attempt]);
  // Lee su borrador, si no se había mirado.
  useEffect(() => session?.attach(target), [session, target]);

  const state = useSyncExternalStore(
    session?.subscribe ?? nothing,
    session?.getState ?? none,
    session?.getState ?? none,
  );
  const inZip = state?.inZip ?? true;
  const loaded = session !== null && state !== null && session.isRead(target);
  const draft = state?.draft;
  /** Lo que va en el zip. Se une una vez, no en cada paso del progreso. */
  const text = useMemo(
    () => (inZip && loaded && session ? session.result(draft) : ""),
    [inZip, loaded, session, draft],
  );
  const secret = useMemo(() => text !== "" && session?.hasSecret(text) === true, [session, text]);
  return {
    inZip,
    failed,
    secret,
    empty: loaded && text === "",
    /** Lo que pasó con el borrador guardado: el zip no lleva entonces tus cambios. */
    problem: state?.problem ?? null,
    dropped: state?.dropped ?? 0,
    kind: session?.isMerging() ? ("merge" as const) : ("new" as const),
    listed: text !== "",
    // Sin él, el zip se puede descargar igual.
    ready: failed || !inZip || loaded,
    /** Lo que va en el zip, pedido al pulsar. */
    read: () => text || null,
    setInZip: (next: boolean) => session?.setInZip(next),
    retry: () => setAttempt((count) => count + 1),
    loaded,
  };
}

export type ZipReadme = ReturnType<typeof useZipReadme>;

/** `busy`: el zip se está haciendo y lo que lleva ya no se cambia. */
export function ZipReadmeOption({ readme, busy }: { readme: ZipReadme; busy: boolean }) {
  const id = useId();
  if (readme.failed) {
    return (
      <div className="space-y-3">
        <Notice kind="error">{texts.readmeFailed}</Notice>
        <Button onClick={readme.retry}>{texts.retry}</Button>
      </div>
    );
  }
  if (!readme.loaded) return <p className="text-faded">{texts.readmeLoading}</p>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4">
        <label
          htmlFor={id}
          className="flex min-h-11 cursor-pointer items-center gap-3 has-disabled:cursor-default has-disabled:text-faded"
        >
          <input
            id={id}
            type="checkbox"
            className="size-4 flex-none accent-verdigris"
            checked={readme.inZip}
            disabled={busy}
            onChange={(event) => readme.setInZip(event.target.checked)}
          />
          {texts.includeReadme[readme.kind]}
        </label>
        <a
          href={viewHref("readme")}
          onClick={followViewLink}
          className="inline-flex min-h-11 items-center text-sm text-verdigris underline underline-offset-4 hover:decoration-2"
        >
          {texts.changeReadme}
        </a>
      </div>
      {readme.inZip && readme.empty && <p className="text-faded text-sm">{texts.emptyReadme}</p>}
      {readme.inZip && (
        <div className="space-y-2 empty:hidden">
          {readme.problem && <Notice kind="warning">{texts.draft[readme.problem]}</Notice>}
          {readme.dropped > 0 && (
            <Notice kind="warning">{readmeTexts.merge.dropped(readme.dropped)}</Notice>
          )}
          {readme.secret && <Notice kind="warning">{texts.secret}</Notice>}
        </div>
      )}
    </div>
  );
}
