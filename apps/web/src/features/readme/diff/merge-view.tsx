"use client";

/** «Unir con el tuyo»: las entradas en el orden del resultado, y su texto. */
import type { ReadmeChoice, ReadmeMergeEntry } from "@glosa/engine";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../../components/button";
import { formatNumber } from "../../../components/screens/format";
import { readmeTexts } from "../../../texts/es-readme";
import { type SectionActions, sectionName } from "../section";
import type { ReadmeSession, ReadmeState } from "../session";
import { fitChoices } from "./choices";
import { Entry } from "./entry";

const texts = readmeTexts;
const merge = texts.merge;
const PAGE = 40;
const RESULT_PAGE = 100_000;

function Result({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(RESULT_PAGE);
  const block = useRef<HTMLPreElement>(null);
  /** Con el último «Ver más» desaparece el botón: el foco pasa al texto. */
  const last = useRef(false);
  useEffect(() => {
    if (!last.current || shown < text.length) return;
    last.current = false;
    block.current?.focus({ preventScroll: true });
  }, [shown, text]);
  return (
    <div className="space-y-2">
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? merge.resultHide : merge.resultShow}
      </Button>
      {open && (
        <pre ref={block} tabIndex={-1} className="merge-result" translate="no" data-result="">
          {text.slice(0, shown)}
        </pre>
      )}
      {open && text.length > shown && (
        <Button
          onClick={() => {
            last.current = true;
            setShown(shown + RESULT_PAGE);
          }}
        >
          {merge.resultMore}
        </Button>
      )}
    </div>
  );
}

export function MergeView({
  session,
  state,
  result,
  unsaved,
  actions,
  announce,
}: {
  session: ReadmeSession;
  state: ReadmeState;
  result: string;
  unsaved: "failed" | "gone" | "too-large" | null;
  actions: SectionActions;
  announce: (text: string) => void;
}) {
  const { draft, editing } = state;
  const [limit, setLimit] = useState(PAGE);
  /** La entrada que tiene que recibir el foco cuando esté pintada. */
  const wanted = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const entries = useMemo(() => session.entries(draft), [session, draft]);
  const choices = useMemo(() => fitChoices(entries, draft.choices).byEntry, [entries, draft]);
  // Un trozo en blanco no dice nada: sigue en el resultado, pero no se lista.
  const listed = entries.filter(
    ({ existing, generated }) => generated || existing?.markdown.trim() !== "",
  );
  const effective = (entry: ReadmeMergeEntry) => choices.get(entry.id) ?? entry.choice;
  /** Tu trozo ya no está en el resultado: la generada lo ha sustituido. */
  const replacedEntry = (id: string) => {
    const found = entries.find((entry) => entry.id === id);
    if (!found?.generated || effective(found) !== "generated") return false;
    return found.generated.markdown.trim() !== "";
  };

  let added = 0;
  let replaced = 0;
  for (const entry of entries) {
    const { existing, generated } = entry;
    const choice = effective(entry);
    if (!generated || choice === "existing" || generated.markdown.trim() === "") continue;
    if (existing && choice === "generated") replaced += 1;
    else added += 1;
  }
  const unchanged = session.existing.status === "read" && result === session.existing.text;

  useEffect(() => {
    if (wanted.current === null) return;
    const title = root.current?.querySelector<HTMLElement>(`[data-entry="${wanted.current}"] h2`);
    if (!title) return;
    wanted.current = null;
    title.focus();
  });

  function go(entryId: string) {
    const at = listed.findIndex((entry) => entry.id === entryId);
    if (at < 0) return;
    if (at < limit) {
      root.current?.querySelector<HTMLElement>(`[data-entry="${entryId}"] h2`)?.focus();
      return;
    }
    // Todavía sin pintar: el foco llega con él.
    wanted.current = entryId;
    setLimit(at + 1);
  }

  const choose = (id: string, value: ReadmeChoice, label: string) => {
    session.choose(id, value);
    const generated = entries.find((entry) => entry.id === id)?.generated;
    if (generated) announce(merge.chosen(sectionName(generated), label));
  };

  return (
    <div ref={root} className="space-y-6">
      <p className="font-semibold">{unchanged ? merge.nothing : merge.summary(added, replaced)}</p>
      <ol aria-label={merge.entries} className="space-y-4" data-markdown-scope="">
        {listed.slice(0, limit).map((entry) => {
          const id = entry.generated?.id;
          return (
            <li key={entry.id}>
              <Entry
                entry={entry}
                first={entry.id === "e0"}
                choice={effective(entry)}
                edited={id !== undefined && draft.texts[id] !== undefined}
                editing={id !== undefined && editing.has(id)}
                coverGone={entry.coveredBy !== null && replacedEntry(entry.coveredBy.entryId)}
                unsaved={id !== undefined && editing.has(id) ? unsaved : null}
                covers={() =>
                  entries.flatMap((other) =>
                    other.generated &&
                    other.coveredBy?.entryId === entry.id &&
                    effective(other) === "existing"
                      ? {
                          section: other.generated.id,
                          name: sectionName(other.generated),
                          heading: other.coveredBy.heading,
                        }
                      : [],
                  )
                }
                actions={actions}
                onChoose={choose}
                onGo={go}
              />
            </li>
          );
        })}
      </ol>
      {listed.length > limit && (
        <Button
          onClick={() => {
            wanted.current = listed[limit]?.id ?? null;
            setLimit(limit + PAGE);
          }}
        >
          {texts.moreSections(formatNumber(listed.length - limit))}
        </Button>
      )}
      <Result text={result} />
    </div>
  );
}
