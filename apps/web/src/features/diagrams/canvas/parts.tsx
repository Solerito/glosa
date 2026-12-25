/**
 * Lo que se pinta, como en el SVG exportado (`generators/diagrams/svg.ts` del motor): aquí los
 * colores van por clase, para seguir el tema, y cada caja lleva su foco.
 */
import type {
  DiagramSceneBox,
  DiagramSceneEdge,
  DiagramSceneGroup,
  DiagramSceneKey,
  DiagramSceneText,
} from "@glosa/engine";
import { Fragment, memo } from "react";

/** Cómo queda algo mientras se destaca una caja (R7). */
export type Tone = "plain" | "active" | "near" | "dim";

/** La cabecera de un grupo, con su nombre: es lo que se pulsa. */
const GROUP_HEADER = 38;

function Words({
  text,
  className,
  hidden,
}: {
  text: DiagramSceneText;
  className: string;
  /** Ya lo dice el nombre de lo que se pulsa. */
  hidden?: boolean;
}) {
  return (
    <text
      x={text.x}
      y={text.y}
      fontSize={text.size}
      className={className}
      aria-hidden={hidden || undefined}
    >
      {text.text}
    </text>
  );
}

export const Box = memo(function Box({
  box,
  index,
  name,
  opens,
  tone,
  isCurrent,
  isOrigin,
}: {
  box: DiagramSceneBox;
  index: number;
  name: string;
  /** Qué hace al pulsarla: abrir su documentación, abrir el grupo o nada. */
  opens: "doc" | "group" | "nothing";
  tone: Tone;
  isCurrent: boolean;
  /** La función de la que parten las llamadas: lleva doble borde. */
  isOrigin: boolean;
}) {
  const { x, y, width, height, divider } = box;
  const role = opens === "doc" ? "link" : opens === "group" ? "button" : "img";
  return (
    // Lo completo, al pasar por encima. Va por fuera: dentro contaría como texto a la vista.
    <g>
      <title>{box.full.join("\n")}</title>
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: los tres papeles que puede tener admiten nombre. */}
      <g
        data-item={index}
        data-tone={tone}
        role={role}
        aria-label={name}
        aria-expanded={opens === "group" ? false : undefined}
        tabIndex={isCurrent ? 0 : -1}
        className={opens === "nothing" ? "dg-item" : "dg-item dg-opens"}
      >
        <rect x={x} y={y} width={width} height={height} rx={4} className="dg-box" />
        {isOrigin && (
          <rect
            x={x - 5}
            y={y - 5}
            width={width + 10}
            height={height + 10}
            rx={8}
            className="dg-origin"
          />
        )}
        {/* Un `svg` dentro de otro recorta lo suyo; con la misma `viewBox`, las coordenadas no cambian. */}
        <svg
          x={x}
          y={y}
          width={width}
          height={height}
          viewBox={`${x} ${y} ${width} ${height}`}
          aria-hidden="true"
        >
          {divider && <rect {...divider} className="dg-divider" />}
          {box.texts.map((text, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: las líneas de una caja no se mueven.
            <Fragment key={i}>
              <Words
                text={text}
                className={
                  text.role === "type" || text.role === "path"
                    ? "dg-quiet"
                    : text.role === "name"
                      ? "dg-text font-bold"
                      : "dg-text"
                }
              />
              {/* Sin este hueco, quien lee el texto a la vista junta las líneas en una palabra. */}{" "}
            </Fragment>
          ))}
        </svg>
        <rect
          x={x - 3}
          y={y - 3}
          width={width + 6}
          height={height + 6}
          rx={6}
          className="dg-ring"
        />
      </g>
    </g>
  );
});

export const Frame = memo(function Frame({
  group,
  index,
  name,
  toggles,
  isCurrent,
}: {
  group: DiagramSceneGroup;
  index: number;
  name: string;
  /** Se puede cerrar. */
  toggles: boolean;
  isCurrent: boolean;
}) {
  const { x, y, width, height, label } = group;
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} rx={8} className="dg-frame" />
      <Words text={label} className="dg-quiet" hidden />
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: los dos papeles admiten nombre. */}
      <g
        data-item={index}
        role={toggles ? "button" : "img"}
        aria-label={name}
        aria-expanded={toggles ? true : undefined}
        tabIndex={isCurrent ? 0 : -1}
        className={toggles ? "dg-item dg-opens" : "dg-item"}
      >
        <rect x={x} y={y} width={width} height={GROUP_HEADER} fill="transparent" />
        <rect x={x} y={y} width={width} height={GROUP_HEADER} rx={8} className="dg-ring" />
      </g>
    </g>
  );
});

export const Edge = memo(function Edge({ edge, tone }: { edge: DiagramSceneEdge; tone: Tone }) {
  const { d, start, end, possible, inCycle } = edge;
  return (
    <g data-tone={tone} data-cycle={inCycle || undefined} className="dg-edge">
      <path d={d} className="dg-line" strokeDasharray={possible ? "6 4" : undefined} />
      {[start, end].map(
        (head) => head && <path key={head.d} d={head.d} className={`dg-head-${head.kind}`} />,
      )}
    </g>
  );
});

export function EdgeLabel({ label }: { label: NonNullable<DiagramSceneEdge["label"]> }) {
  return (
    <g>
      <rect {...label.box} className="dg-paper" />
      <text x={label.x} y={label.y} fontSize={label.size} textAnchor="middle" className="dg-quiet">
        {label.text}
      </text>
    </g>
  );
}

export function Legend({
  keys,
  label,
  origin,
}: {
  keys: DiagramSceneKey[];
  label: string;
  /** Qué es el doble borde, si hay una caja que lo lleve. */
  origin: string | null;
}) {
  return (
    <ul aria-label={label} className="flex flex-wrap gap-x-6 gap-y-1 text-faded text-sm">
      {keys.map(({ sample, text }) => (
        <li key={text.text} className="flex items-center gap-2">
          {sample && (
            <svg className="flex-none" width="28" height="8" viewBox="0 0 28 8" aria-hidden="true">
              <g className="dg-edge" data-cycle={sample.inCycle || undefined}>
                <path
                  d="M0 4h28"
                  className="dg-line"
                  strokeDasharray={sample.possible ? "6 4" : undefined}
                />
              </g>
            </svg>
          )}
          {text.text}
        </li>
      ))}
      {origin && (
        <li className="flex items-center gap-2">
          <svg className="flex-none" width="28" height="16" viewBox="0 0 28 16" aria-hidden="true">
            <rect x="1" y="1" width="26" height="14" rx="4" className="dg-origin" />
            <rect x="5" y="5" width="18" height="6" rx="2" className="dg-box" />
          </svg>
          {origin}
        </li>
      )}
    </ul>
  );
}
