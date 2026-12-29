"use client";

import type { StoredProject, SymbolKind } from "@glosa/engine";
import {
  type KeyboardEvent,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { goTo } from "../navigation/fragment";
import { loadReference } from "../project/reference";
import { buildSearchIndex, type Hit, type SearchIndex, searchDocuments } from "../search";
import { agreeing, referenceTexts, searchTexts } from "../texts/es-reference";
import { Button } from "./button";
import { formatNumber } from "./screens/format";

const texts = searchTexts;
const PAGE = 20;

const indexes = new WeakMap<StoredProject, Promise<SearchIndex>>();

function loadIndex(project: StoredProject): Promise<SearchIndex> {
  let index = indexes.get(project);
  if (!index) {
    // En otra tarea: el panel se pinta antes de recorrer el modelo.
    index = new Promise((resolve) => setTimeout(resolve))
      .then(() =>
        loadReference(project).catch(() => {
          // Sin el motor se busca igual, sin los `@fileoverview`. No se guarda: la próxima vez
          // se vuelve a probar.
          indexes.delete(project);
          return null;
        }),
      )
      .then((data) =>
        buildSearchIndex(
          searchDocuments(
            project.model,
            data ? [...data.files.values()].flatMap(({ module }) => module ?? []) : undefined,
            (id) => data?.symbols.get(id)?.symbol.title,
          ),
        ),
      );
    indexes.set(project, index);
  }
  return index;
}

const kindOf = (kind: Hit["kind"]) =>
  kind === "module"
    ? texts.module
    : kind === "endpoint"
      ? texts.endpoint
      : referenceTexts.kinds[kind];

export interface SearchDialogProps {
  project: StoredProject;
  /** `followed`: se ha abierto un resultado. */
  onClose: (followed: boolean) => void;
}

export function SearchDialog({ project, onClose }: SearchDialogProps) {
  const [index, setIndex] = useState<SearchIndex | null>(null);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [active, setActive] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    dialog.current?.showModal();
    input.current?.focus();
  }, []);

  useEffect(() => {
    let alive = true;
    loadIndex(project).then((built) => alive && setIndex(built));
    return () => {
      alive = false;
    };
  }, [project]);

  // Lo escrito se pinta primero; los resultados, justo después.
  const sought = useDeferredValue(query);
  const results = useMemo(() => index?.search(sought) ?? [], [index, sought]);
  const visible = results.slice(0, shown);
  const current = Math.min(active, visible.length - 1);
  const optionId = (at: number) => `${id}-${at}`;

  useEffect(() => {
    list.current?.children[current]?.scrollIntoView({ block: "nearest" });
  }, [current]);

  function leave(followed: boolean) {
    dialog.current?.close();
    onClose(followed);
  }

  function follow(hit: Hit) {
    // Primero se cierra: así el título de destino se queda con el foco.
    leave(true);
    goTo(hit.target);
  }

  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (visible.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + visible.length) % visible.length);
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const hit = visible[current];
      if (hit) follow(hit);
    }
  }

  const searched = index !== null && sought.trim() !== "";
  const count = results.length;
  return (
    <dialog
      ref={dialog}
      aria-label={texts.title}
      className="m-0 h-dvh max-h-none w-full max-w-none flex-col gap-3 overflow-hidden bg-paper p-4 text-ink backdrop:bg-ink/40 open:flex min-[900px]:mx-auto min-[900px]:mt-16 min-[900px]:h-auto min-[900px]:max-h-[80dvh] min-[900px]:max-w-2xl min-[900px]:rounded min-[900px]:border min-[900px]:border-ink dark:backdrop:bg-paper/70"
      onCancel={(event) => {
        event.preventDefault();
        leave(false);
      }}
    >
      <div className="flex items-end gap-3">
        <label className="grid min-w-0 flex-1 gap-1">
          <span>{texts.label}</span>
          <input
            ref={input}
            type="text"
            className="field"
            role="combobox"
            aria-expanded={visible.length > 0}
            aria-controls={`${id}-list`}
            aria-activedescendant={visible.length > 0 ? optionId(current) : undefined}
            aria-autocomplete="list"
            name="buscar"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setShown(PAGE);
              setActive(0);
            }}
            onKeyDown={keys}
          />
        </label>
        <Button onClick={() => leave(false)}>{texts.close}</Button>
      </div>
      <p role="status" className="text-faded text-sm">
        {index === null
          ? texts.preparing
          : !searched
            ? texts.hint
            : count === 0
              ? texts.none
              : `${texts.results(count, formatNumber(count))}. ${
                  count > visible.length
                    ? texts.showing(formatNumber(visible.length), formatNumber(count))
                    : ""
                }`}
      </p>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
        <div ref={list} id={`${id}-list`} role="listbox" aria-label={texts.list}>
          {visible.map((hit, at) => (
            // El teclado lo lleva el campo, que no pierde el foco.
            // biome-ignore lint/a11y/useKeyWithClickEvents: patrón de combobox con lista.
            <div
              key={hit.id}
              id={optionId(at)}
              role="option"
              tabIndex={-1}
              aria-selected={at === current}
              className="min-h-11 cursor-pointer border-transparent border-l-4 px-3 py-1 [overflow-wrap:anywhere] hover:bg-tint aria-selected:border-verdigris aria-selected:bg-tint"
              onClick={() => follow(hit)}
            >
              <span className="font-mono text-sm" translate="no">
                {hit.name}
              </span>
              <span className="block text-faded text-sm">
                {kindOf(hit.kind)}
                {hit.isStatic &&
                  `, ${agreeing(hit.kind as SymbolKind, referenceTexts.modifiers.static)}`}
                . <span translate="no">{hit.path}</span>
              </span>
              {hit.summary && <span className="block truncate text-sm">{hit.summary}</span>}
            </div>
          ))}
        </div>
        {count > visible.length && (
          <Button
            onClick={() => {
              setShown(shown + PAGE);
              setActive(visible.length);
              input.current?.focus();
            }}
          >
            {texts.more(formatNumber(count - visible.length))}
          </Button>
        )}
      </div>
    </dialog>
  );
}
