/**
 * Las vistas de `/proyecto`, en el fragmento de la URL. Es el único sitio donde se registran: la que
 * tiene `section` sale en la cabecera.
 */
import { type MouseEvent, useSyncExternalStore } from "react";
import { es } from "../texts/es";

export const VIEWS = {
  revision: { section: es.review.section },
  resumen: { section: es.summary.section },
} as const;

export type ViewId = keyof typeof VIEWS;

export const viewHref = (view: ViewId) => `#vista=${view}`;

export function readView(hash: string): ViewId {
  const view = new URLSearchParams(hash.slice(1)).get("vista") ?? "";
  return Object.hasOwn(VIEWS, view) ? (view as ViewId) : "revision";
}

const listeners = new Set<() => void>();

/**
 * Con `pushState` y no con `location.hash`: Next completa la entrada con su estado. Sin él ignora la
 * entrada al volver a ella y deja pintada la página anterior.
 */
function push(href: string) {
  if (window.location.hash === href) return;
  window.history.pushState(null, "", href);
  // `pushState` no avisa con ningún evento.
  for (const changed of listeners) changed();
}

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
  listeners.add(changed);
  window.addEventListener("hashchange", changed);
  window.addEventListener("popstate", changed);
  return () => {
    listeners.delete(changed);
    window.removeEventListener("hashchange", changed);
    window.removeEventListener("popstate", changed);
  };
}

export function useView(): ViewId {
  return useSyncExternalStore(
    subscribe,
    () => readView(window.location.hash),
    () => "revision",
  );
}
