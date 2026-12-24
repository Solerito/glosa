"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { routeHref } from "../../navigation/fragment";
import { projectStore } from "../../project/use-project";
import {
  deleteAllProjects,
  deleteProject,
  type ListEntry,
  listProjects,
  type SavedProject,
} from "../../storage/projects";
import { es } from "../../texts/es";
import { Button } from "../button";
import { Notice } from "../notice";
import { ConfirmRemove } from "./confirm-remove";
import { formatSize } from "./format";

const texts = es.saved;
const date = () => new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" });

function origin({ origin }: SavedProject): string {
  if (origin.kind === "zip") return texts.origins.zip(origin.fileName);
  if (origin.kind === "folder") return texts.origins.folder(origin.folderName);
  if (origin.kind === "github") {
    return texts.origins.github(`${origin.owner}/${origin.repo}, ${origin.ref}`);
  }
  return texts.origins.sample();
}

const nameOf = (entry: ListEntry) => ("damaged" in entry ? texts.damaged : entry.name);

/** Lo que se está a punto de borrar: un guardado, o `"all"`. */
type Asking = string | null;

export function SavedProjects() {
  const router = useRouter();
  /** `null`: todavía no se ha mirado. */
  const [entries, setEntries] = useState<ListEntry[] | "unavailable" | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [outcome, setOutcome] = useState<"removed" | "failed" | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const openers = useRef(new Map<string, HTMLButtonElement>());

  const load = useCallback(
    () =>
      listProjects().then(setEntries, () => {
        setEntries("unavailable");
      }),
    [],
  );
  useEffect(() => {
    void load();
    // Otra pestaña puede haber guardado o borrado.
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);

  function open(id: string) {
    void projectStore.openSaved(id);
    // Al abrir, el almacén ya ha puesto el identificador en los enlaces.
    router.push(`/proyecto${routeHref({})}`);
  }

  async function remove(which: string) {
    try {
      if (which === "all") await deleteAllProjects();
      else await deleteProject(which);
      projectStore.forget(which === "all" ? null : which);
      setOutcome("removed");
    } catch {
      setOutcome("failed");
    }
    setAsking(null);
    await load();
    title.current?.focus();
  }

  function cancel(which: string) {
    setAsking(null);
    // El botón vuelve a estar en el siguiente pintado.
    requestAnimationFrame(() => openers.current.get(which)?.focus());
  }

  function ask(which: string) {
    setOutcome(null);
    setAsking(which);
  }

  const opener = (which: string) => (node: HTMLButtonElement | null) => {
    if (node) openers.current.set(which, node);
  };

  const confirm = (which: string, question: string) => (
    <ConfirmRemove
      key={which}
      question={question}
      onCancel={() => cancel(which)}
      onConfirm={() => remove(which)}
    />
  );

  if (entries === null) return null;
  return (
    <section aria-labelledby="saved-title" className="mt-12 space-y-3">
      <h2 ref={title} id="saved-title" tabIndex={-1} className="font-semibold text-xl leading-8">
        {texts.title}
      </h2>
      <p aria-live="polite" className="sr-only">
        {outcome === "removed" && texts.removed}
      </p>
      {outcome === "failed" && <Notice kind="error">{texts.removeFailed}</Notice>}
      {entries === "unavailable" ? (
        <Notice kind="warning">{texts.unavailable}</Notice>
      ) : (
        <>
          <p className="max-w-[36rem] text-faded">{texts.note}</p>
          {entries.length === 0 ? (
            <p>{texts.none}</p>
          ) : (
            <>
              <ul className="divide-y divide-tint border-tint border-y">
                {entries.map((entry) => (
                  <li key={entry.id} className="py-3">
                    {asking === entry.id ? (
                      confirm(entry.id, texts.confirm(nameOf(entry)))
                    ) : (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <div className="min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">
                          <p className="font-medium" translate="no">
                            {nameOf(entry)}
                          </p>
                          {"savedAt" in entry && (
                            <p className="text-faded text-sm tabular-nums">
                              {origin(entry)}. {date().format(entry.savedAt)}.{" "}
                              {formatSize(entry.size)}.
                            </p>
                          )}
                        </div>
                        {"savedAt" in entry && (
                          <Button
                            aria-label={texts.openNamed(entry.name)}
                            onClick={() => open(entry.id)}
                          >
                            {texts.open}
                          </Button>
                        )}
                        <Button
                          ref={opener(entry.id)}
                          aria-label={texts.removeNamed(nameOf(entry))}
                          onClick={() => ask(entry.id)}
                        >
                          {texts.remove}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {asking === "all" ? (
                confirm("all", texts.confirmAll)
              ) : (
                <Button ref={opener("all")} onClick={() => ask("all")}>
                  {texts.removeAll}
                </Button>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
