// Como cada grupo se coloca sin ver lo que llevan dentro los demás, una línea que entra o sale de
// uno puede pasar por detrás de una caja ajena y parecer que llega a ella. Aquí se rodea.
import type { DiagramLayout } from "../../model/output";

type Point = DiagramLayout["edges"][number]["points"][number];
type Rect = Omit<DiagramLayout["nodes"][number], "id">;

/** A cuánto de una caja se rodea: menos de la mitad del hueco más estrecho entre dos. */
const CLEARANCE = 10;
/** Por línea: rodear una puede llevar a otra, y esto no tiene por qué acabar. */
const MAX_DETOURS = 16;

/** En qué parte del tramo se entra en la caja, o `null` si no se entra. */
function entry(box: Rect, a: Point, b: Point): number | null {
  let from = 0;
  let to = 1;
  // Recorte de Liang y Barsky, sin contar el borde.
  const sides = [
    [a.x - b.x, a.x - box.x - 1],
    [b.x - a.x, box.x + box.width - 1 - a.x],
    [a.y - b.y, a.y - box.y - 1],
    [b.y - a.y, box.y + box.height - 1 - a.y],
  ] as const;
  for (const [step, room] of sides) {
    if (step === 0 && room < 0) return null;
    if (step < 0) from = Math.max(from, room / step);
    if (step > 0) to = Math.min(to, room / step);
  }
  return from < to ? from : null;
}

/** Las esquinas por las que rodear `box`, por el lado que menos se aparta del tramo. */
function corners({ x, y, width, height }: Rect, a: Point, b: Point): Point[] {
  const [left, top] = [x - CLEARANCE, y - CLEARANCE];
  const [right, bottom] = [x + width + CLEARANCE, y + height + CLEARANCE];
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const all = [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ].map((point) => ({
    point,
    side: dx * (point.y - a.y) - dy * (point.x - a.x),
    along: dx * (point.x - a.x) + dy * (point.y - a.y),
  }));
  const reach = (sign: number) => Math.max(0, ...all.map(({ side }) => side * sign));
  const [one, other] = [reach(1), reach(-1)];
  const sign = one > 0 && (other === 0 || one <= other) ? 1 : -1;
  return all
    .filter(({ side }) => side * sign > 0)
    .sort((p, q) => p.along - q.along)
    .map(({ point }) => point);
}

/** `points` con los desvíos para no cruzar `boxes`. La primera es la del origen, `source`. */
export function goAround(
  points: readonly Point[],
  boxes: readonly Rect[],
  source: Rect,
  target: Rect,
): Point[] {
  const way = [...points];
  let detours = 0;
  for (let i = 0; i + 1 < way.length && detours < MAX_DETOURS; i += 1) {
    const a = way[i] as Point;
    const b = way[i + 1] as Point;
    let first: Rect | null = null;
    let nearest = Number.POSITIVE_INFINITY;
    for (const box of boxes) {
      // El primer tramo sale de su origen y el último llega a su destino.
      if ((box === source && i === 0) || (box === target && i === way.length - 2)) continue;
      const at = entry(box, a, b);
      if (at !== null && at < nearest) {
        first = box;
        nearest = at;
      }
    }
    if (!first) continue;
    const detour = corners(first, a, b).filter(
      (point) => !(point.x === a.x && point.y === a.y) && !(point.x === b.x && point.y === b.y),
    );
    if (detour.length === 0) continue;
    way.splice(i + 1, 0, ...detour);
    detours += 1;
    // El tramo que sale de `a` es otro: se vuelve a mirar.
    i -= 1;
  }
  return way;
}
