import type { ReactNode } from "react";

export function Progress({
  label,
  value,
  max,
  children,
}: {
  /** Nombre para el lector de pantalla. */
  label: string;
  /** Sin él, el progreso no tiene un total conocido. */
  value?: number;
  max?: number;
  /**
   * El texto visible, debajo de la barra. Un nombre de archivo va dentro de un
   * `<span translate="no">`.
   */
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <progress
        className="bar"
        aria-label={label}
        max={max === undefined ? undefined : Math.max(1, max)}
        value={value}
      />
      <p className="text-faded tabular-nums">{children}</p>
    </div>
  );
}
