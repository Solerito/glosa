"use client";

import type { StoredProject } from "@glosa/engine";
import { useDeferredValue, useEffect, useId, useState } from "react";
import { Button } from "../../components/button";
import { useKeepFocus } from "../../components/keep-focus";
import { Notice } from "../../components/notice";
import { formatNumber } from "../../components/screens/format";
import { unreadText } from "../../project/summary";
import type { Hit } from "../../search";
import { diagramTexts as texts } from "../../texts/es-diagrams";
import { type Functions, loadFunctions } from "./functions";

const SHOWN = 8;
const NONE: ReadonlySet<number> = new Set();

function Options({
  label,
  hits,
  statics,
  onPick,
}: {
  label: string;
  hits: readonly Hit[];
  statics: ReadonlySet<number>;
  onPick: (id: string) => void;
}) {
  return (
    <ul aria-label={label} className="divide-y divide-tint">
      {hits.map(({ id, name, path, target }) => (
        <li key={id}>
          <button type="button" className="dg-option" onClick={() => onPick(target.symbol ?? "")}>
            <span className="font-mono text-sm" translate="no">
              {name}
            </span>{" "}
            <span className="text-faded text-sm" translate="no">
              {path}
            </span>
            {statics.has(id) && <span className="text-faded text-sm"> {texts.static}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function FunctionPicker({
  project,
  tests,
  chosen,
  onPick,
  onIncludeTests,
}: {
  project: StoredProject;
  tests: boolean;
  /** La que se está dibujando; `null`: se proponen las que más relaciones tienen. */
  chosen: string | null;
  onPick: (id: string) => void;
  onIncludeTests: () => void;
}) {
  const keep = useKeepFocus();
  const [functions, setFunctions] = useState<Functions | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const sought = useDeferredValue(query).trim();
  const id = useId();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` vuelve a pedirlo.
  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadFunctions(project, tests).then(
      (found) => alive && setFunctions(found),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [project, tests, attempt]);

  const unread = unreadText(project.model);
  const results = functions && sought ? functions.index.search(sought) : [];
  const pick = (symbol: string) => {
    setQuery("");
    onPick(symbol);
  };

  /** No hay lo que se busca, pero puede estar en las pruebas, que no se han mirado. */
  const unseen =
    functions !== null &&
    functions.hidden > 0 &&
    (functions.count === 0 || (sought !== "" && results.length === 0));
  if (failed) {
    return (
      <div className="space-y-3" {...keep}>
        <Notice kind="error">{texts.functionsFailed}</Notice>
        <Button onClick={() => setAttempt((count) => count + 1)}>{texts.retry}</Button>
      </div>
    );
  }
  return (
    <div className="max-w-2xl space-y-2" {...keep}>
      <label htmlFor={id} className="block">
        {chosen === null ? texts.pickFunction : texts.pickOther}
      </label>
      <input
        id={id}
        data-focus-home
        type="search"
        className="field"
        name="funcion"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          const [first] = results;
          if (event.key !== "Enter" || event.nativeEvent.isComposing || !first) return;
          event.preventDefault();
          pick(first.target.symbol ?? "");
        }}
      />
      <p role="status" className="text-faded text-sm empty:m-0">
        {!functions
          ? texts.preparingFunctions
          : functions.count === 0
            ? unread
              ? unread
              : unseen
                ? texts.testFunctions
                : texts.noFunctions
            : unseen
              ? texts.noMatchSeen
              : sought
                ? texts.matches(results.length, formatNumber(results.length), SHOWN)
                : ""}
      </p>
      {unseen && <Button onClick={onIncludeTests}>{texts.includeTests}</Button>}
      {results.length > 0 && (
        <Options
          label={texts.matchList}
          hits={results.slice(0, SHOWN)}
          statics={functions?.statics ?? NONE}
          onPick={pick}
        />
      )}
      {!sought && chosen === null && functions && functions.top.length > 0 && (
        <div className="space-y-1">
          <p className="text-faded text-sm">{texts.proposed}</p>
          <Options
            label={texts.proposed}
            hits={functions.top}
            statics={functions.statics}
            onPick={pick}
          />
        </div>
      )}
    </div>
  );
}
