"use client";

/**
 * Una entrada al unir. Lo que solo es tuyo es una línea, porque no pide nada; lo que hay que decidir
 * va en su hoja, con la llave y las notas de dónde sale.
 */
import type { ReadmeChoice, ReadmeMergeEntry, ReadmeSectionId } from "@glosa/engine";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { FlowBrace } from "../../../components/annotated-code";
import { Button } from "../../../components/button";
import { useKeepFocus } from "../../../components/keep-focus";
import { type Heading, readHeadings, SafeMarkdown } from "../../../components/safe-markdown";
import { formatNumber } from "../../../components/screens/format";
import { useReveal } from "../../../components/screens/use-reveal";
import { markdownTexts, readmeTexts } from "../../../texts/es-readme";
import { SectionNotes } from "../notes";
import { Brace, Revert, type SectionActions, SectionField, sectionName } from "../section";
import { DiffView } from "./diff-view";

const texts = readmeTexts;
const merge = texts.merge;
/** Un trozo más largo no se dibuja sin pedirlo. */
const PREVIEW_CHARS = 20_000;
/** Subtítulos que se enseñan de una vez al decir lo que se pierde. */
const TITLES_PAGE = 20;

function Preview({ source }: { source: string }) {
  const [asked, setAsked] = useState(false);
  const drawn = useRef<HTMLDivElement>(null);
  // «Dibujarla» desaparece al pulsarlo: el foco pasa a lo dibujado.
  useEffect(() => {
    if (asked) drawn.current?.focus({ preventScroll: true });
  }, [asked]);
  if (source.trim() === "") return <p className="text-faded">{texts.emptyText}</p>;
  if (source.length > PREVIEW_CHARS && !asked) {
    return (
      <div className="flex flex-wrap items-center gap-x-4">
        <p className="text-faded">{merge.long}</p>
        <Button onClick={() => setAsked(true)}>{merge.draw}</Button>
      </div>
    );
  }
  return (
    <div ref={drawn} tabIndex={asked ? -1 : undefined}>
      <SafeMarkdown source={source} headingOffset={1} />
    </div>
  );
}

/** Los subtítulos que se pierden: todos, por tandas. */
function Titles({ found }: { found: Heading[] }) {
  const { list, shown, left, more } = useReveal<HTMLUListElement>(found.length, TITLES_PAGE);
  return (
    <div>
      <p>{merge.loseTitles}</p>
      <ul ref={list} className="list-disc pl-5">
        {found.slice(0, shown).map((heading) => (
          <li key={heading.line} className="[overflow-wrap:anywhere]" translate="no">
            {heading.text()}
          </li>
        ))}
      </ul>
      {left > 0 && (
        <Button variant="quiet" onClick={more}>
          {merge.moreTitles(formatNumber(left))}
        </Button>
      )}
    </div>
  );
}

interface Topic {
  id: string;
  text: string;
}

/** Antes de cambiar tu sección por la generada: qué se pierde. */
function Losing({
  name,
  markdown,
  hasTitle,
  topics,
  onKeep,
  onReplace,
}: {
  name: string;
  markdown: string;
  hasTitle: boolean;
  topics: Topic[];
  onKeep: () => void;
  onReplace: () => void;
}) {
  const [titles, setTitles] = useState<Heading[] | "failed" | null>(null);
  const safe = useRef<HTMLButtonElement>(null);
  useEffect(() => safe.current?.focus(), []);
  useEffect(() => {
    let alive = true;
    readHeadings(markdown).then(
      // El de la primera línea es el título de la sección, no uno de dentro.
      (found) => alive && setTitles(hasTitle ? found.filter(({ line }) => line > 0) : found),
      () => alive && setTitles("failed"),
    );
    return () => {
      alive = false;
    };
  }, [markdown, hasTitle]);
  return (
    <fieldset className="merge-warning">
      <legend className="mb-2 font-semibold [overflow-wrap:anywhere]">{merge.lose(name)}</legend>
      {titles === "failed" && <p role="alert">{markdownTexts.failed}</p>}
      {Array.isArray(titles) && titles.length > 0 && <Titles found={titles} />}
      {topics.length > 0 && (
        <div>
          <p>{merge.loseTopics}</p>
          <ul className="list-disc pl-5">
            {topics.map((topic) => (
              <li key={topic.id} className="[overflow-wrap:anywhere]">
                {topic.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        <Button ref={safe} onClick={onKeep}>
          {merge.keep}
        </Button>
        {/* Sin saber qué se pierde no se aplica. */}
        <Button disabled={!Array.isArray(titles)} onClick={onReplace}>
          {merge.replace}
        </Button>
      </div>
    </fieldset>
  );
}

function Choices({
  name,
  value,
  options,
  onPick,
}: {
  name: string;
  value: ReadmeChoice;
  options: [ReadmeChoice, string, HTMLButtonRefSetter?][];
  onPick: (value: ReadmeChoice) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{merge.choiceLabel(name)}</legend>
      <div className="choices">
        {options.map(([option, label, ref]) => (
          <button
            key={option}
            ref={ref}
            type="button"
            className="choice"
            aria-pressed={value === option}
            data-focus-home={value === option || undefined}
            onClick={() => onPick(option)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 8.5L6.5 12L13 4.5" />
            </svg>
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

type HTMLButtonRefSetter = (node: HTMLButtonElement | null) => void;

export interface EntryProps {
  entry: ReadmeMergeEntry;
  /** Es el primer trozo del original. */
  first: boolean;
  choice: ReadmeChoice;
  edited: boolean;
  editing: boolean;
  /** La sección tuya que trataba este tema ya no está en el resultado. */
  coverGone: boolean;
  unsaved: "failed" | "gone" | "too-large" | null;
  /** Lo que Glosa no añade porque esta entrada ya lo trata. */
  covers: () => { section: ReadmeSectionId; name: string; heading: string }[];
  actions: SectionActions;
  onChoose: (id: string, value: ReadmeChoice, label: string) => void;
  onGo: (entryId: string) => void;
}

export function Entry({
  entry,
  first,
  choice,
  edited,
  editing,
  coverGone,
  unsaved,
  covers,
  actions,
  onChoose,
  onGo,
}: EntryProps) {
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  const [compared, setCompared] = useState(false);
  const replace = useRef<HTMLButtonElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  /** «Ver», «Editar» o las notas pueden desaparecer con el foco: pasa a lo elegido. */
  const keep = useKeepFocus();
  const { existing, generated, coveredBy } = entry;

  const yourTitle = existing ? (existing.heading ?? (first ? merge.preamble : merge.untitled)) : "";
  const name = generated ? sectionName(generated) : yourTitle;
  const origin = generated ? (existing ? "both" : "generated") : "mine";
  const heading = (
    <div className="mr-auto min-w-0 pr-2">
      <h2
        id={titleId}
        tabIndex={-1}
        data-focus={generated ? `entry:${generated.id}` : undefined}
        className="font-semibold [overflow-wrap:anywhere]"
      >
        <span translate={generated ? undefined : "no"}>{name}</span>
      </h2>
      <p className="text-faded text-sm">{merge.origin[origin]}</p>
    </div>
  );

  if (!generated) {
    return (
      <article aria-labelledby={titleId} data-entry={entry.id} data-origin={origin}>
        <div className="merge-kept">
          <div className="flex flex-wrap items-center gap-x-4">
            {heading}
            <p className="text-faded text-sm">{merge.kept}</p>
            <Button
              variant="quiet"
              aria-expanded={open}
              aria-label={texts.named(open ? merge.hide : merge.show, name)}
              onClick={() => setOpen(!open)}
            >
              {open ? merge.hide : merge.show}
            </Button>
          </div>
          {open && (
            <div className="mt-2">
              <Preview source={existing?.markdown ?? ""} />
            </div>
          )}
        </div>
      </article>
    );
  }

  const { id } = generated;
  const added = choice !== "existing";
  const labels = existing ? merge.choices : merge.adding;
  const pick = (value: ReadmeChoice) => {
    if (value === choice) return setAsking(false);
    // La que quita lo tuyo se pregunta antes.
    if (existing && value === "generated") return setAsking(true);
    setAsking(false);
    onChoose(entry.id, value, labels[value as keyof typeof labels]);
  };
  const options: [ReadmeChoice, string, HTMLButtonRefSetter?][] = existing
    ? [
        ["existing", merge.choices.existing],
        [
          "generated",
          merge.choices.generated,
          (node) => {
            replace.current = node;
          },
        ],
        ["both", merge.choices.both],
      ]
    : [
        ["generated", merge.adding.generated],
        ["existing", merge.adding.existing],
      ];
  // La que solo es de Glosa se muestra «Añadir» o «No añadir», aunque se guarde «las dos».
  const value = !existing && choice === "both" ? "generated" : choice;
  const editable = added || editing;
  // Vacía no cambia nada: el resultado sigue llevando la tuya, y tiene que verse.
  const emptied = generated.markdown.trim() === "";
  const yours = existing && (choice !== "generated" || emptied);

  const body = (label: string | null, content: ReactNode) => (
    <div className="mt-3">
      {label && <p className="mb-1 text-faded text-sm">{label}</p>}
      {content}
    </div>
  );
  const theirs = editing ? (
    <SectionField
      id={id}
      name={name}
      markdown={generated.markdown}
      unsaved={unsaved}
      onWrite={(text) => actions.write(id, text)}
    />
  ) : (
    <Preview source={generated.markdown} />
  );

  return (
    <article
      aria-labelledby={titleId}
      data-entry={entry.id}
      data-origin={origin}
      data-focus-region=""
      className="readme-section"
      {...keep}
    >
      <div className="readme-sheet">
        <div className="flex flex-wrap items-center gap-x-1">
          {heading}
          {editable && (
            <Button
              ref={edit}
              variant="quiet"
              aria-label={texts.named(editing ? texts.view : texts.edit, name)}
              onClick={() => actions.toggle(id)}
            >
              {editing ? texts.view : texts.edit}
            </Button>
          )}
        </div>
        {existing?.heading && existing.heading !== name && (
          <p className="text-faded text-sm [overflow-wrap:anywhere]">
            {merge.yourTitle(existing.heading)}
          </p>
        )}
        <div className="mt-2">
          <Choices name={name} value={value} options={options} onPick={pick} />
        </div>
        {asking && existing && (
          <Losing
            name={name}
            markdown={existing.markdown}
            hasTitle={existing.heading !== null}
            topics={covers().map((other) => ({
              id: other.section,
              text: merge.loseTopic(other.name, other.heading),
            }))}
            onKeep={() => {
              setAsking(false);
              replace.current?.focus();
            }}
            onReplace={() => {
              setAsking(false);
              onChoose(entry.id, "generated", merge.choices.generated);
              replace.current?.focus();
            }}
          />
        )}
        {coveredBy && !added && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 [overflow-wrap:anywhere]">
            {coverGone ? (
              <p>{merge.coverGone(coveredBy.heading)}</p>
            ) : (
              <>
                <p className="min-w-0">{merge.coveredBy(coveredBy.heading)}</p>
                <Button
                  variant="quiet"
                  className="max-w-full"
                  onClick={() => onGo(coveredBy.entryId)}
                >
                  {merge.goTo(coveredBy.heading)}
                </Button>
              </>
            )}
          </div>
        )}
        {!existing && !added && !coveredBy && generated.state === "empty" && (
          <p className="mt-2 text-faded">{merge.noData}</p>
        )}
        {edited && choice === "existing" && <p className="mt-2">{merge.unused(labels.existing)}</p>}
        {yours && choice === "generated" && <p className="mt-2">{merge.emptied}</p>}
        {yours &&
          body(choice === "existing" ? null : merge.yours, <Preview source={existing.markdown} />)}
        {editable && body(existing ? merge.theirs : null, theirs)}
        {existing && (
          <div className="mt-2">
            <Button
              variant="quiet"
              aria-expanded={compared}
              aria-label={texts.named(
                compared ? merge.diffHide : merge.diff,
                texts.inSection(name),
              )}
              onClick={() => setCompared(!compared)}
            >
              {compared ? merge.diffHide : merge.diff}
            </Button>
            {compared && <DiffView mine={existing.markdown} generated={generated.markdown} />}
          </div>
        )}
      </div>
      {editable && (
        <>
          <Brace />
          <div className="readme-flow-brace">
            <FlowBrace />
          </div>
          <aside aria-label={texts.notes(name)} className="readme-notes">
            <SectionNotes section={generated} edited={edited} />
            {edited && (
              <Revert
                name={name}
                onRevert={() => {
                  actions.revert(id);
                  edit.current?.focus();
                }}
              />
            )}
          </aside>
        </>
      )}
    </article>
  );
}
