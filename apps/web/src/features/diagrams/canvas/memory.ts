/** Lo que se ve de cada diagrama en cada entrada del historial. Solo en memoria. */
import type { DiagramLayout } from "@glosa/engine";

export interface Seen {
  /** La última caja visitada. */
  box: string | null;
  k: number;
  /** El punto del diagrama que estaba en el centro. */
  x: number;
  y: number;
  /** El foco estaba en esa caja al irse: al volver la recibe. */
  focused: boolean;
}

const seen = new WeakMap<DiagramLayout, Map<number, Seen>>();

export const recall = (layout: DiagramLayout, entry: number) => seen.get(layout)?.get(entry);

export function remember(layout: DiagramLayout, entry: number, value: Seen) {
  const entries = seen.get(layout);
  if (entries) entries.set(entry, value);
  else seen.set(layout, new Map([[entry, value]]));
}
