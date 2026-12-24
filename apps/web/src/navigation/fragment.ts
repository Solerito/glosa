/**
 * Dónde se está dentro de `/proyecto`, en el fragmento de la URL: vista, módulo, símbolo y línea. Es
 * el único sitio que lo lee y lo escribe. La vista que tiene `section` sale en la cabecera.
 */
import { type MouseEvent, useSyncExternalStore } from "react";
import { es } from "../texts/es";

export const VIEWS = {
  referencia: { section: es.reference.section },
  resumen: { section: es.summary.section },
  revision: { section: es.review.section },
} as const;

export type ViewId = keyof typeof VIEWS;

/** Más largo que esto no lo escribe Glosa: es un enlace roto. */
export const MAX_FRAGMENT = 8000;

export interface Route {
  view: ViewId;
  /** Ruta del archivo dentro del proyecto. */
  module: string | null;
  symbol: string | null;
  line: number | null;
  /** El fragmento no se entiende: se dice, en lugar de enseñar otra cosa. */
  broken: boolean;
}

export type Target = { view?: ViewId; module?: string; symbol?: string; line?: number };

export function routeHref({ view = "referencia", module, symbol, line }: Target): string {
  const params = new URLSearchParams({ vista: view });
  if (module !== undefined) params.set("modulo", module);
  if (symbol !== undefined) params.set("simbolo", symbol);
  if (line !== undefined) params.set("linea", String(line));
  return `#${params}`;
}

export const viewHref = (view: ViewId) => routeHref({ view });

const nowhere = (view: ViewId, broken: boolean): Route => ({
  view,
  module: null,
  symbol: null,
  line: null,
  broken,
});

export function readRoute(hash: string): Route {
  const tooLong = hash.length > MAX_FRAGMENT;
  const params = new URLSearchParams(hash.slice(1, MAX_FRAGMENT));
  const named = params.get("vista") ?? "";
  const view = Object.hasOwn(VIEWS, named) ? (named as ViewId) : "revision";
  if (tooLong) return nowhere(view, true);
  const module = params.get("modulo");
  const symbol = params.get("simbolo");
  const line = params.get("linea");
  if (module === "" || symbol === "" || (line !== null && !/^[1-9]\d{0,6}$/.test(line))) {
    return nowhere(view, true);
  }
  return { view, module, symbol, line: line === null ? null : Number(line), broken: false };
}

export const readView = (hash: string): ViewId => readRoute(hash).view;

const listeners = new Set<() => void>();

/**
 * Cada entrada del historial lleva un número, para devolver su posición al volver a ella. El
 * desplazamiento lo lleva la aplicación: el del navegador llegaría antes de que esté pintada.
 */
let entry = 0;
let entries = 0;
let returning: number | null = null;
const positions = new Map<number, number>();
let watching = false;

function watch() {
  if (watching) return;
  watching = true;
  window.history.scrollRestoration = "manual";
  window.addEventListener("popstate", () => {
    positions.set(entry, window.scrollY);
    const state = window.history.state as { glosaEntry?: number } | null;
    if (state === null) {
      // Un fragmento escrito a mano también avisa así, sin estado: es un destino nuevo.
      entries += 1;
      entry = entries;
      returning = null;
      window.history.replaceState({ glosaEntry: entry }, "", window.location.href);
    } else {
      entry = state.glosaEntry ?? 0;
      returning = positions.get(entry) ?? null;
    }
    notify();
  });
  window.addEventListener("hashchange", notify);
}

function notify() {
  for (const changed of listeners) changed();
}

/** Identifica la entrada actual, para recordar lo que se había desplegado en ella. */
export const entryKey = () => entry;

/** La posición que toca devolver tras Atrás o Adelante; `null` en una navegación nueva. */
export function takeScroll(): number | null {
  const position = returning;
  returning = null;
  return position;
}

/**
 * Con `pushState` y no con `location.hash`: Next completa la entrada con su estado. Sin él ignora la
 * entrada al volver a ella y deja pintada la página anterior.
 */
function push(href: string) {
  if (window.location.hash === href) {
    // No hay vista nueva que colocar, pero quien pulsa un enlace a una línea quiere volver a ella.
    const { line } = readRoute(href);
    if (line !== null) {
      document.querySelector(`[data-line="${line}"]`)?.scrollIntoView({ block: "center" });
    }
    return;
  }
  watch();
  positions.set(entry, window.scrollY);
  entries += 1;
  entry = entries;
  returning = null;
  window.history.pushState({ glosaEntry: entry }, "", href);
  // `pushState` no avisa con ningún evento.
  notify();
}

export const goTo = (target: Target) => push(routeHref(target));
export const goToView = (view: ViewId) => push(viewHref(view));

/** Para los enlaces a una vista. Con Ctrl, mayúsculas u otro botón decide el navegador. */
export function followViewLink(event: MouseEvent<HTMLAnchorElement>) {
  const href = event.currentTarget.getAttribute("href");
  const modified = event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
  if (!href?.startsWith("#vista=") || event.button !== 0 || modified) return;
  event.preventDefault();
  push(href);
}

function subscribe(changed: () => void) {
  watch();
  listeners.add(changed);
  return () => {
    listeners.delete(changed);
  };
}

/** El fragmento tal cual: cambia con cada navegación. */
export function useHash(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => "",
  );
}
