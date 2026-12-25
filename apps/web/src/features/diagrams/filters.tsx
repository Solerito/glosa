/** Los filtros que toquen a cada diagrama. */
import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { diagramTexts as texts } from "../../texts/es-diagrams";
import {
  DEFAULT_DEPTH,
  DEPTHS,
  type Depth,
  type Direction,
  hasFolder,
  type Params,
  WAYS,
} from "./params";
import { type Choices, DEFAULT_CHOICES } from "./session";

/** El mismo ancho desde el que se ven las notas de los tipos. */
const WIDE = "(min-width: 900px)";

function watchWidth(changed: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

/** Cuántos de los filtros de este diagrama no están como al empezar. */
export function filtersSet({ kind, folder, depth, direction }: Params, chosen: Choices): number {
  const set = [
    hasFolder(kind) && folder !== null,
    chosen.tests,
    kind === "dependencies" && chosen.external,
    kind === "classes" && chosen.related,
    kind === "calls" && depth !== DEFAULT_DEPTH,
    kind === "calls" && direction !== "both",
    kind === "calls" && chosen.possible !== DEFAULT_CHOICES.possible,
  ];
  return set.filter(Boolean).length;
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="dg-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

export function Filters({
  params,
  chosen,
  folders,
  onParams,
  onChoose,
}: {
  params: Params;
  chosen: Choices;
  folders: readonly string[];
  /** Lo que va en la dirección. */
  onParams: (changed: Partial<Params>) => void;
  onChoose: (changed: Partial<Choices>) => void;
}) {
  const { kind, folder, depth, direction } = params;
  const id = useId();
  const wide = useSyncExternalStore(
    watchWidth,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
  /** En estrecho empiezan plegados: si no, el dibujo queda muy abajo. */
  const [unfolded, setUnfolded] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  // Si al estrecharse la ventana el foco estaba dentro, no se pliegan.
  useLayoutEffect(() => {
    if (!wide && details.current?.contains(document.activeElement)) setUnfolded(true);
  }, [wide]);
  return (
    <details
      ref={details}
      className="dg-filters"
      open={wide || unfolded}
      onToggle={(event) => {
        if (!wide) setUnfolded(event.currentTarget.open);
      }}
    >
      <summary className="dg-summary">{texts.filtersSet(filtersSet(params, chosen))}</summary>
      <fieldset className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-1">
        <legend className="sr-only">{texts.filters}</legend>
        {hasFolder(kind) && folders.length > 0 && (
          <span className="dg-field">
            <label htmlFor={`${id}-folder`}>{texts.folder}</label>
            <select
              id={`${id}-folder`}
              className="dg-select font-mono text-sm"
              value={folder ?? ""}
              onChange={(event) => onParams({ folder: event.target.value || null })}
            >
              <option value="">{texts.wholeProject}</option>
              {folders.map((one) => (
                <option key={one} value={one} translate="no">
                  {one}
                </option>
              ))}
            </select>
          </span>
        )}
        {kind === "calls" && (
          <>
            <span className="dg-field">
              <label htmlFor={`${id}-depth`}>{texts.depth}</label>
              <select
                id={`${id}-depth`}
                className="dg-select"
                value={depth}
                onChange={(event) => onParams({ depth: Number(event.target.value) as Depth })}
              >
                {DEPTHS.map((one) => (
                  <option key={one}>{one}</option>
                ))}
              </select>
            </span>
            <span className="dg-field">
              <label htmlFor={`${id}-way`}>{texts.way}</label>
              <select
                id={`${id}-way`}
                className="dg-select"
                value={direction}
                onChange={(event) => onParams({ direction: event.target.value as Direction })}
              >
                {WAYS.map((one) => (
                  <option key={one.direction} value={one.direction}>
                    {texts.ways[one.direction]}
                  </option>
                ))}
              </select>
            </span>
            <Check
              label={texts.includePossible}
              checked={chosen.possible}
              onChange={(possible) => onChoose({ possible })}
            />
          </>
        )}
        {kind === "classes" && (
          <Check
            label={texts.related}
            checked={chosen.related}
            onChange={(related) => onChoose({ related })}
          />
        )}
        <Check
          label={texts.tests}
          checked={chosen.tests}
          onChange={(tests) => onChoose({ tests })}
        />
        {kind === "dependencies" && (
          <Check
            label={texts.external}
            checked={chosen.external}
            onChange={(external) => onChoose({ external })}
          />
        )}
      </fieldset>
    </details>
  );
}
