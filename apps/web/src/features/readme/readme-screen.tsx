"use client";

import type { ReadmeSectionId, StoredProject } from "@glosa/engine";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "../../components/button";
import { Notice } from "../../components/notice";
import { Progress } from "../../components/progress";
import { CopyMarkdown } from "../../components/reference/copy";
import { Passage } from "../../components/reference/parts";
import { ScreenTitle } from "../../components/screens/screen-title";
import { usePageTitle } from "../../components/screens/use-page-title";
import { saveFile } from "../../project/download";
import { failReasonTexts, skipReasonTexts } from "../../texts/es-project";
import { readmeTexts } from "../../texts/es-readme";
import { MergeView } from "./diff/merge-view";
import { chosen, countPending, type ReadmeMode, TEMPLATES } from "./draft";
import { Section, type SectionActions, sectionName } from "./section";
import {
  isFailure,
  loadSession,
  type ReadmeSession,
  type ReadmeState,
  readySession,
} from "./session";

const texts = readmeTexts;

interface Target {
  /** El guardado del proyecto; `null`, no está guardado. */
  target: string | null;
  savingProject: boolean;
  /** Su guardado se ha borrado en otra pestaña. */
  removed?: boolean;
}

const MODES: readonly ReadmeMode[] = ["merge", "new"];

/** Una elección entre varias, cada una con la frase que la explica. */
function Options<Value extends string>({
  legend,
  values,
  value,
  label,
  onChange,
}: {
  legend: string;
  values: readonly Value[];
  value: Value;
  label: (value: Value) => { name: string; what: string };
  onChange: (value: Value) => void;
}) {
  const group = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 font-semibold">{legend}</legend>
      {values.map((option) => (
        <label key={option} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
          <input
            type="radio"
            name={group}
            className="mt-1 size-4 flex-none accent-verdigris"
            checked={value === option}
            onChange={() => onChange(option)}
          />
          <span className="min-w-0">
            <span className="font-medium">{label(option).name}</span>{" "}
            <span className="block text-faded text-sm sm:inline">{label(option).what}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Lo que hay que saber del README que ya estaba. */
function Existing({ existing }: { existing: ReadmeSession["existing"] }) {
  const { merge } = texts;
  if (existing.status === "none") return null;
  if (existing.status === "unreadable") {
    const { reason, paths } = existing;
    const why: Record<string, string> = { ...failReasonTexts, ...skipReasonTexts };
    return (
      <Notice kind="warning">
        {reason === "conflict"
          ? merge.conflict(paths.join(", "))
          : merge.unreadable(paths.join(", "), why[reason] ?? merge.missing)}
      </Notice>
    );
  }
  return (
    <div className="space-y-2">
      <p className="[overflow-wrap:anywhere]">{merge.found(existing.path)}</p>
      {existing.hasSecret && <Notice kind="warning">{merge.secret}</Notice>}
      {existing.hasBadBytes && <Notice kind="warning">{merge.badBytes}</Notice>}
    </div>
  );
}

/** Sin guardado no hay borrador que falle: se dice solo que el proyecto no está guardado. */
const failureOf = ({ save }: ReadmeState, target: string | null, removed = false) => {
  if (target === null) return null;
  if (removed) return "gone";
  return isFailure(save) ? (save as "failed" | "gone" | "too-large") : null;
};

function DraftStatus({ state, target, savingProject, removed }: Target & { state: ReadmeState }) {
  const { save, problem } = state;
  const failure = failureOf(state, target, removed);
  const where =
    target !== null
      ? texts.draft[isFailure(save) ? "idle" : (save as "idle" | "saving" | "saved")]
      : savingProject
        ? texts.draft.waiting
        : texts.draft.noProject;
  return (
    <div className="space-y-2 text-sm">
      {/* Siempre en la página, para que el fallo se anuncie al aparecer. */}
      <div role="alert" className="space-y-2 empty:hidden">
        {problem && <Notice kind="warning">{texts.draft[problem]}</Notice>}
        {state.dropped > 0 && <Notice kind="warning">{texts.merge.dropped(state.dropped)}</Notice>}
        {failure && (
          <Notice kind={failure === "too-large" ? "warning" : "error"}>
            {texts.draft[failure]}
          </Notice>
        )}
      </div>
      {!failure && <p data-draft={save}>{where}</p>}
    </div>
  );
}

function Editor({ session, target, savingProject, removed }: Target & { session: ReadmeSession }) {
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const [announcement, setAnnouncement] = useState("");
  /** Dónde tiene que quedar el foco tras el siguiente pintado, por orden de preferencia. */
  const focus = useRef<string[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const outsideTitle = useId();

  useEffect(() => session.attach(target), [session, target]);
  useLayoutEffect(() => {
    if (focus.current.length === 0) return;
    for (const wanted of focus.current) {
      const found = root.current?.querySelector<HTMLElement>(`[data-focus="${wanted}"]`);
      if (!found || found.getAttribute("aria-disabled") === "true") continue;
      found.focus();
      // Si el botón ya tenía el foco y se ha movido con su sección, `focus` no desplaza.
      found.scrollIntoView({ block: "nearest" });
      break;
    }
    focus.current = [];
  });

  const { draft, editing } = state;
  const included = useMemo(() => chosen(draft, session.build), [draft, session]);
  const failure = failureOf(state, target, removed);
  const merging = session.isMerging(draft);
  const readme = useMemo(() => session.result(draft), [session, draft]);
  const pending = countPending(readme);
  const outside = session.build(draft.template).filter(({ id }) => !draft.sections.includes(id));

  // Una sola vez: así cada sección solo se repinta cuando cambia lo suyo.
  const actions = useMemo<SectionActions>(() => {
    const now = () => session.getState().draft;
    const nameOf = (id: ReadmeSectionId) => {
      const found = session.build(now().template).find((section) => section.id === id);
      return found ? sectionName(found) : id;
    };
    return {
      move(id, by) {
        const [key, other] = by < 0 ? ["up", "down"] : ["down", "up"];
        focus.current = [`${key}:${id}`, `${other}:${id}`];
        session.move(id, by);
        const { sections } = now();
        setAnnouncement(texts.moved(nameOf(id), sections.indexOf(id) + 1, sections.length));
      },
      remove(id) {
        const at = now().sections.indexOf(id);
        session.remove(id);
        const { sections } = now();
        const near = sections[at] ?? sections[at - 1];
        focus.current = near ? [`remove:${near}`] : [`add:${id}`];
        setAnnouncement(texts.removed(nameOf(id), sections.length));
      },
      toggle: (id) => session.toggleEditing(id),
      write: (id, text) => session.write(id, text),
      revert: (id) => session.revert(id),
    };
  }, [session]);

  function add(id: ReadmeSectionId, at: number) {
    const near = outside[at + 1] ?? outside[at - 1];
    // Al unir no hay «Quitar»: se va a la sección.
    focus.current = near ? [`add:${near.id}`] : [`remove:${id}`, `entry:${id}`];
    session.add(id);
    const { sections } = session.getState().draft;
    const added = outside[at];
    if (!added) return;
    setAnnouncement(
      session.isMerging()
        ? addedToMerge(id, sectionName(added))
        : texts.added(sectionName(added), sections.indexOf(id) + 1, sections.length),
    );
  }

  /** Al unir, el sitio lo decide tu README: se dice qué ha pasado, no una posición. */
  function addedToMerge(id: ReadmeSectionId, name: string) {
    const entry = session.entries().find((other) => other.generated?.id === id);
    if (entry?.generated?.markdown.trim() === "") return texts.merge.addedEmpty(name);
    return entry?.existing ? texts.merge.addedBoth(name) : texts.merge.added(name);
  }

  if (state.loading) return <Progress label={texts.loadingLabel}>{texts.loading}</Progress>;

  return (
    <div ref={root} className="space-y-6">
      <Existing existing={session.existing} />
      <Passage
        note={
          <DraftStatus
            state={state}
            target={target}
            savingProject={savingProject}
            removed={removed}
          />
        }
      >
        {session.existing.status === "read" && (
          <Options
            legend={texts.merge.mode}
            values={MODES}
            value={draft.mode}
            label={(mode) => texts.merge.modes[mode]}
            onChange={(mode) => session.setMode(mode)}
          />
        )}
        <Options
          legend={texts.template}
          values={TEMPLATES}
          value={draft.template}
          label={(template) => texts.templates[template]}
          onChange={(template) => session.setTemplate(template)}
        />
        <div className="flex flex-wrap items-start gap-3">
          {readme === "" ? (
            <Button disabled>{texts.copy}</Button>
          ) : (
            <CopyMarkdown key={readme} label={texts.copy} write={() => readme} />
          )}
          <Button
            variant="primary"
            disabled={readme === ""}
            onClick={() =>
              saveFile("README.md", "text/markdown;charset=utf-8", new TextEncoder().encode(readme))
            }
          >
            {texts.download}
          </Button>
        </div>
        {pending > 0 && <p>{texts.pendingCount(pending)}</p>}
      </Passage>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {merging ? (
        <MergeView
          session={session}
          state={state}
          result={readme}
          unsaved={failure}
          actions={actions}
          announce={setAnnouncement}
        />
      ) : included.length === 0 ? (
        <p>{texts.none}</p>
      ) : (
        <div className="space-y-6" data-markdown-scope="">
          {included.map(({ section, markdown, edited }, index) => (
            <Section
              key={section.id}
              section={section}
              markdown={markdown}
              edited={edited}
              editing={editing.has(section.id)}
              unsaved={editing.has(section.id) ? failure : null}
              first={index === 0}
              last={index === included.length - 1}
              actions={actions}
            />
          ))}
        </div>
      )}
      {outside.length > 0 && (
        <section aria-labelledby={outsideTitle} className="space-y-2">
          <h2 id={outsideTitle} className="font-semibold text-lg leading-7">
            {texts.outside}
          </h2>
          <ul>
            {outside.map((section, at) => (
              <li key={section.id} className="flex flex-wrap items-center gap-x-4">
                <span className="min-w-[min(10rem,100%)]">{sectionName(section)}</span>
                <Button
                  variant="quiet"
                  data-focus={`add:${section.id}`}
                  aria-label={texts.named(texts.add, sectionName(section))}
                  onClick={() => add(section.id, at)}
                >
                  {texts.add}
                </Button>
                {section.state === "empty" && (
                  <span className="text-faded text-sm">{texts.noData}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function ReadmeScreen({
  project,
  target,
  savingProject,
  removed,
}: Target & { project: StoredProject }) {
  const [session, setSession] = useState(() => readySession(project, target));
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
  usePageTitle(texts.metaTitle);

  return (
    <div className="@container space-y-6">
      <header className="space-y-2">
        <ScreenTitle>{texts.title}</ScreenTitle>
        <p className="break-all text-faded text-lg" translate="no">
          {project.model.name}
        </p>
      </header>
      {failed ? (
        <div className="space-y-3">
          <Notice kind="error">{texts.failed}</Notice>
          <Button onClick={() => setAttempt((count) => count + 1)}>{texts.retry}</Button>
        </div>
      ) : session ? (
        <Editor session={session} target={target} savingProject={savingProject} removed={removed} />
      ) : (
        <Progress label={texts.loadingLabel}>{texts.loading}</Progress>
      )}
    </div>
  );
}
