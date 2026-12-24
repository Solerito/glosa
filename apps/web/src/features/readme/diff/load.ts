import type { diffLines } from "diff";

export type Diff = typeof diffLines;

let ready: Diff | undefined;
let loading: Promise<Diff> | undefined;

export const readyDiff = () => ready;

/** Se descarga al necesitarla, o al abrir un proyecto para que siga estando sin red. */
export function loadDiff(): Promise<Diff> {
  if (loading) return loading;
  loading = import("diff").then(({ diffLines }) => {
    ready = diffLines;
    return diffLines;
  });
  // Si falla la descarga, se puede reintentar.
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}
