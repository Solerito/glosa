"use client";

/** Una sección: su hoja, la llave y sus notas. */
import type { ReadmeSection, ReadmeSectionId } from "@glosa/engine";
import { memo, useId, useRef, useState } from "react";
import { FlowBrace } from "../../components/annotated-code";
import { Button } from "../../components/button";
import { Notice } from "../../components/notice";
import { SafeMarkdown } from "../../components/safe-markdown";
import { ConfirmRemove } from "../../components/screens/confirm-remove";
import { readmeTexts } from "../../texts/es-readme";
import { SectionNotes } from "./notes";

const texts = readmeTexts;

export const sectionName = ({ id, title }: ReadmeSection) => (id === "intro" ? texts.intro : title);

export interface SectionActions {
  move: (id: ReadmeSectionId, by: -1 | 1) => void;
  remove: (id: ReadmeSectionId) => void;
  toggle: (id: ReadmeSectionId) => void;
  write: (id: ReadmeSectionId, text: string) => void;
  revert: (id: ReadmeSectionId) => void;
}

/** El campo con el Markdown de una sección. */
export function SectionField({
  id,
  name,
  markdown,
  unsaved,
  onWrite,
}: {
  id: ReadmeSectionId;
  name: string;
  markdown: string;
  unsaved: "failed" | "gone" | "too-large" | null;
  onWrite: (text: string) => void;
}) {
  const fieldId = useId();
  const unsavedId = useId();
  return (
    <>
      <label htmlFor={fieldId} className="sr-only">
        {texts.field(name)}
      </label>
      {/* Sin control de React: con cientos de miles de letras, escribir sigue ligero. */}
      <textarea
        id={fieldId}
        name={id}
        autoComplete="off"
        defaultValue={markdown}
        rows={Math.min(24, Math.max(5, markdown.slice(0, 4000).split("\n").length + 1))}
        className="field block w-full py-2 font-mono text-sm"
        translate="no"
        aria-describedby={unsaved ? unsavedId : undefined}
        onChange={(event) => onWrite(event.target.value)}
      />
      {/* Sin anunciarlo: ya lo hace el aviso de arriba. */}
      {unsaved && (
        <div id={unsavedId} className="mt-2 text-sm">
          <Notice kind={unsaved === "too-large" ? "warning" : "error"}>
            {texts.draft.near[unsaved]}
          </Notice>
        </div>
      )}
    </>
  );
}

/** «Volver a lo generado», que pide confirmar en la propia página. */
export function Revert({ name, onRevert }: { name: string; onRevert: () => void }) {
  const [asking, setAsking] = useState(false);
  const revert = useRef<HTMLButtonElement>(null);
  return asking ? (
    <ConfirmRemove
      question={texts.revertQuestion(name)}
      cancel={texts.revertNo}
      confirm={texts.revertYes}
      onCancel={() => {
        setAsking(false);
        requestAnimationFrame(() => revert.current?.focus());
      }}
      onConfirm={() => {
        setAsking(false);
        onRevert();
      }}
    />
  ) : (
    <Button
      ref={revert}
      aria-label={texts.named(texts.revert, texts.inSection(name))}
      onClick={() => setAsking(true)}
    >
      {texts.revert}
    </Button>
  );
}

/** La llave vertical, de arriba abajo de la hoja, con la punta hacia las notas. */
export function Brace() {
  const curve = (path: string, height: number) => (
    <svg width="18" height={height} viewBox={`0 0 18 ${height}`} fill="none" aria-hidden="true">
      <path d={path} stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
  return (
    <div className="readme-brace" aria-hidden="true">
      {curve("M1 1Q8 1 8 10", 10)}
      <span />
      {curve("M8 0Q8 8 16 8Q8 8 8 16", 16)}
      <span />
      {curve("M8 0Q8 9 1 9", 10)}
    </div>
  );
}

export const Section = memo(function Section({
  section,
  markdown,
  edited,
  editing,
  unsaved,
  first,
  last,
  actions,
}: {
  section: ReadmeSection;
  markdown: string;
  edited: boolean;
  editing: boolean;
  /** Por qué no se está guardando, para quien está escribiendo lejos del aviso de arriba. */
  unsaved: "failed" | "gone" | "too-large" | null;
  first: boolean;
  last: boolean;
  actions: SectionActions;
}) {
  const edit = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const { id } = section;
  const name = sectionName(section);
  const control = (action: string, key: string, onClick: () => void, off = false) => (
    <Button
      variant="quiet"
      data-focus={`${key}:${id}`}
      aria-label={texts.named(action, name)}
      // Sin `disabled`: el foco no se pierde al llegar al borde.
      aria-disabled={off || undefined}
      onClick={off ? undefined : onClick}
    >
      {action}
    </Button>
  );

  return (
    <section aria-labelledby={titleId} className="readme-section" data-section={id}>
      <div className="readme-sheet">
        <div className="flex flex-wrap items-center gap-x-1">
          <h2 id={titleId} className="mr-auto pr-2 font-semibold text-faded text-sm">
            {name}
          </h2>
          <Button
            ref={edit}
            variant="quiet"
            data-focus={`edit:${id}`}
            aria-label={texts.named(editing ? texts.view : texts.edit, name)}
            onClick={() => actions.toggle(id)}
          >
            {editing ? texts.view : texts.edit}
          </Button>
          {control(texts.up, "up", () => actions.move(id, -1), first)}
          {control(texts.down, "down", () => actions.move(id, 1), last)}
          {control(texts.remove, "remove", () => actions.remove(id))}
        </div>
        {editing ? (
          <div className="mt-2">
            <SectionField
              id={id}
              name={name}
              markdown={markdown}
              unsaved={unsaved}
              onWrite={(text) => actions.write(id, text)}
            />
          </div>
        ) : markdown.trim() === "" ? (
          <p className="mt-2 text-faded">{texts.emptyText}</p>
        ) : (
          <div className="mt-2">
            <SafeMarkdown source={markdown} headingOffset={1} />
          </div>
        )}
      </div>
      <Brace />
      <div className="readme-flow-brace">
        <FlowBrace />
      </div>
      <aside aria-label={texts.notes(name)} className="readme-notes">
        <SectionNotes section={section} edited={edited} />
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
    </section>
  );
});
