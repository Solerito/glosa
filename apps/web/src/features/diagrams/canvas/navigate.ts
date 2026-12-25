/** A qué caja lleva cada tecla (R9). Sin DOM. */
import { centreOf, type Rect } from "./view";

export type Direction = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

export const isDirection = (key: string): key is Direction =>
  key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight";

/** De arriba abajo y de izquierda a derecha. */
export const readingOrder = (rects: readonly Rect[]): number[] =>
  rects
    .map((_, i) => i)
    .sort((a, b) => {
      const [one, other] = [rects[a] as Rect, rects[b] as Rect];
      return one.y - other.y || one.x - other.x || a - b;
    });

/**
 * La más cercana en esa dirección, entre `among`. Desviarse cuenta el doble que avanzar. `null`: no
 * hay ninguna por ese lado.
 */
export function nearest(
  rects: readonly Rect[],
  from: number,
  direction: Direction,
  among: Iterable<number>,
): number | null {
  const start = rects[from];
  if (!start) return null;
  const origin = centreOf(start);
  const isAcross = direction === "ArrowLeft" || direction === "ArrowRight";
  const sign = direction === "ArrowRight" || direction === "ArrowDown" ? 1 : -1;
  let best: number | null = null;
  let score = Number.POSITIVE_INFINITY;
  for (const at of among) {
    const rect = rects[at];
    if (!rect || at === from) continue;
    const { x, y } = centreOf(rect);
    const forward = sign * (isAcross ? x - origin.x : y - origin.y);
    if (forward <= 0.5) continue;
    const found = forward + 2 * Math.abs(isAcross ? y - origin.y : x - origin.x);
    if (found < score) [best, score] = [at, found];
  }
  return best;
}
