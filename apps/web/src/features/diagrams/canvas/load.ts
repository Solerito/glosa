import type { DiagramCanvas } from "./diagram-canvas";

export type Canvas = typeof DiagramCanvas;

let ready: Canvas | undefined;
let loading: Promise<Canvas> | undefined;

export const readyCanvas = () => ready;

/** Con el motor, se descarga aparte: al usarlo, o al abrir un proyecto para que esté sin red. */
export function loadCanvas(): Promise<Canvas> {
  if (loading) return loading;
  loading = import("./diagram-canvas").then((found) => {
    ready = found.DiagramCanvas;
    return ready;
  });
  // Si falla la descarga, se puede reintentar.
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}
