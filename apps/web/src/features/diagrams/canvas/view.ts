/**
 * Las cuentas del lienzo, sin DOM. Un punto del diagrama `p` se pinta en `p * k + (x, y)`, así que
 * mover y ampliar solo cambia esos tres números (R8).
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface View {
  k: number;
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;
/** Por debajo, no se lee: se empieza aquí en lugar de encajar (R4). */
export const START_SCALE = 0.7;
const EDGE = 12;
/** Lo que siempre queda del dibujo a la vista. */
const KEEP = 40;

const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export const centreOf = ({ x, y, width, height }: Rect) => ({
  x: x + width / 2,
  y: y + height / 2,
});

/** El punto del diagrama que está en el centro. */
export const viewCentre = ({ k, x, y }: View, { width, height }: Size) => ({
  x: (width / 2 - x) / k,
  y: (height / 2 - y) / k,
});

export const viewAt = (centre: { x: number; y: number }, k: number, size: Size): View => ({
  k,
  x: size.width / 2 - centre.x * k,
  y: size.height / 2 - centre.y * k,
});

const fitScale = (bounds: Rect, { width, height }: Size) =>
  Math.min(1, (width - 2 * EDGE) / bounds.width, (height - 2 * EDGE) / bounds.height);

/** Todo el diagrama, centrado y sin pasar del 100 %. */
export const fitView = (bounds: Rect, size: Size): View =>
  viewAt(centreOf(bounds), between(fitScale(bounds, size), MIN_SCALE, 1), size);

/** Entero; si para eso no se leyera, al 70 % sobre `focus` (R4). */
export function startView(bounds: Rect, size: Size, focus: Rect | undefined): View {
  if (fitScale(bounds, size) >= START_SCALE || !focus) return fitView(bounds, size);
  const k = START_SCALE;
  const centre = centreOf(focus);
  // Sin un hueco a un lado si hay dibujo con que llenarlo; si no lo hay, centrado.
  const along = (at: number, start: number, length: number, room: number) =>
    length * k <= room - 2 * EDGE
      ? room / 2 - (start + length / 2) * k
      : between(room / 2 - at * k, room - EDGE - (start + length) * k, EDGE - start * k);
  return {
    k,
    x: along(centre.x, bounds.x, bounds.width, size.width),
    y: along(centre.y, bounds.y, bounds.height, size.height),
  };
}

/** Amplía dejando quieto el punto `at` de la pantalla. */
export function zoomAt(view: View, factor: number, at: { x: number; y: number }): View {
  const k = between(view.k * factor, MIN_SCALE, MAX_SCALE);
  const ratio = k / view.k;
  return { k, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio };
}

/** Sin dejar que el diagrama se pierda fuera. */
export function clampView({ k, x, y }: View, bounds: Rect, size: Size): View {
  const along = (offset: number, start: number, length: number, room: number) => {
    const keep = Math.min(KEEP, length * k, room);
    return between(offset, keep - (start + length) * k, room - keep - start * k);
  };
  return {
    k,
    x: along(x, bounds.x, bounds.width, size.width),
    y: along(y, bounds.y, bounds.height, size.height),
  };
}

/** El rectángulo que los contiene a todos. */
export function unionOf(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((one) => one.x));
  const y = Math.min(...rects.map((one) => one.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((one) => one.x + one.width)) - x,
    height: Math.max(...rects.map((one) => one.y + one.height)) - y,
  };
}

/** `rect` en el centro; si al tamaño que hay no cabe, se aleja hasta que quepa. */
export function centreView(view: View, rect: Rect, { width, height }: Size): View {
  const fits = Math.min((width - 2 * EDGE) / rect.width, (height - 2 * EDGE) / rect.height);
  const k = between(Math.min(view.k, fits), MIN_SCALE, MAX_SCALE);
  return viewAt(centreOf(rect), k, { width, height });
}

/** Lo justo para que `rect` se vea entero (R11); si no cabe, también se aleja. */
export function revealView(view: View, rect: Rect, size: Size): View {
  const room = { width: size.width - 2 * EDGE, height: size.height - 2 * EDGE };
  const k = Math.min(view.k, room.width / rect.width, room.height / rect.height);
  let next = k < view.k ? viewAt(viewCentre(view, size), k, size) : view;
  const along = (offset: number, start: number, length: number, side: number) => {
    const from = start * next.k + offset;
    const to = from + length * next.k;
    if (from < EDGE) return offset + EDGE - from;
    if (to > side - EDGE) return offset + side - EDGE - to;
    return offset;
  };
  next = {
    k: next.k,
    x: along(next.x, rect.x, rect.width, size.width),
    y: along(next.y, rect.y, rect.height, size.height),
  };
  return next;
}
