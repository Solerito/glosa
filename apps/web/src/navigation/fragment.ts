/**
 * Dónde se está dentro de `/proyecto`, en el fragmento de la URL: vista, módulo, símbolo y línea. Es
 * el único sitio que lo lee y lo escribe. La vista que tiene `section` sale en la cabecera.
 */
import { type MouseEvent, useSyncExternalStore } from "react";
import { es } from "../texts/es";

export const VIEWS = {
  referencia: { section: es.sections.referencia },
  readme: { section: es.sections.readme },
  diagramas: { section: es.sections.diagramas },
  cobertura: { section: es.sections.cobertura },
  exportar: { section: es.sections.exportar },
  resumen: { section: es.sections.resumen },
  revision: { section: es.sections.revision },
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
  /** Solo en diagramas, tal como vienen: quien los usa los comprueba. */
  diagram?: {
    type: string | null;
    folder: string | null;
    depth: string | null;
    way: string | null;
  };
  /** El fragmento no se entiende: se dice, en lugar de enseñar otra cosa. */
  broken: boolean;
}

export type Target = {
  view?: ViewId;
  module?: string;
  symbol?: string;
  line?: number;
  /** Los cuatro de diagramas. */
  type?: string;
  folder?: string;
  depth?: number;
  way?: string;
};

/** El guardado abierto. Va al final del fragmento y no dice nada de lo que se está viendo. */
let projectId: string | null = null;
const PROJECT_ID = /[#&]proyecto=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?=&|$)/;

export const readProjectId = (hash: string): string | null => PROJECT_ID.exec(hash)?.[1] ?? null;

const withoutProject = (hash: string) => hash.replace(/&proyecto=[^&]*/g, "");

const withProject = (href: string) => (projectId === null ? href : `${href}&proyecto=${projectId}`);

/** Cambia el identificador sin moverse de sitio ni añadir otra entrada al historial. */
export function setProjectId(id: string | null) {
  projectId = id;
  if (typeof window === "undefined") return;
  const { hash } = window.location;
  if (!hash.startsWith("#vista=")) return;
  const next = withProject(withoutProject(hash));
  if (next === hash) return;
  // Sin el estado de Next: así apunta la dirección nueva, en lugar de reponer la anterior.
  watch();
  window.history.replaceState(ownState(), "", next);
  notify();
}

export function routeHref(target: Target): string {
  const { view = "referencia", module, symbol, line, type, folder, depth, way } = target;
  const params = new URLSearchParams({ vista: view });
  if (type !== undefined) params.set("tipo", type);
  if (folder !== undefined) params.set("carpeta", folder);
  if (module !== undefined) params.set("modulo", module);
  if (symbol !== undefined) params.set("simbolo", symbol);
  if (line !== undefined) params.set("linea", String(line));
  if (depth !== undefined) params.set("nivel", String(depth));
  if (way !== undefined) params.set("sentido", way);
  return withProject(`#${params}`);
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
  const known = Object.hasOwn(VIEWS, named);
  // Nombrar una vista que no existe es un enlace roto; no nombrar ninguna, no.
  const unknown = !known && params.has("vista");
  const view = known ? (named as ViewId) : unknown ? "referencia" : "revision";
  if (tooLong || unknown) return nowhere(view, true);
  const module = params.get("modulo");
  const symbol = params.get("simbolo");
  const line = params.get("linea");
  if (module === "" || symbol === "" || (line !== null && !/^[1-9]\d{0,6}$/.test(line))) {
    return nowhere(view, true);
  }
  const diagram = {
    type: params.get("tipo"),
    folder: params.get("carpeta"),
    depth: params.get("nivel"),
    way: params.get("sentido"),
  };
  const at = line === null ? null : Number(line);
  const route = { view, module, symbol, line: at, broken: false };
  return view === "diagramas" ? { ...route, diagram } : route;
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
/** El último estado que Next completó. */
let completed: unknown = null;

const numberOf = (state: unknown) => (state as { glosaEntry?: number } | null)?.glosaEntry ?? 0;
const scrollOf = (state: unknown) =>
  (state as { glosaScroll?: number } | null)?.glosaScroll ?? null;

/** Lo de la aplicación en la entrada actual, para reescribir su dirección sin perderlo. */
const ownState = () => ({
  glosaEntry: entry,
  glosaScroll: scrollOf(window.history.state) ?? undefined,
});

/** Sin desplazarse este rato, se apunta dónde se ha quedado. */
const SCROLL_SETTLED_MS = 250;

/**
 * Apunta la posición en la propia entrada: al recargar, la memoria se pierde. Solo en las que Next ha
 * completado: al volver a una sin lo suyo, recarga la página.
 */
function keepScroll() {
  const state = window.history.state as { __NA?: boolean } | null;
  if (!state?.__NA || scrollOf(state) === window.scrollY) return;
  try {
    window.history.replaceState({ ...state, glosaScroll: window.scrollY }, "");
  } catch {
    // WebKit corta a quien cambia el historial muchas veces seguidas.
  }
}

function watch() {
  if (watching) return;
  watching = true;
  // Tras recargar, la entrada conserva su número: se sigue desde él, para no perder lo apuntado en
  // ella ni repetir el de otra.
  entry = entries = numberOf(window.history.state);
  window.history.scrollRestoration = "manual";
  window.addEventListener("popstate", () => {
    positions.set(entry, window.scrollY);
    const state: unknown = window.history.state;
    if (state === null) {
      // Un fragmento escrito a mano también avisa así, sin estado: es un destino nuevo.
      entries += 1;
      entry = entries;
      returning = null;
      // Next copia lo suyo de la entrada actual, que aquí no tiene nada, y lo completa más tarde. Si
      // se vuelve a ella antes, recarga la página: se le pone primero lo de la anterior.
      if (completed) window.history.replaceState(completed, "", window.location.href);
      window.history.replaceState({ glosaEntry: entry }, "", window.location.href);
    } else {
      entry = numberOf(state);
      // Se puede llegar hacia delante a una posterior a las vistas desde que se recargó.
      entries = Math.max(entries, entry);
      returning = positions.get(entry) ?? scrollOf(state);
    }
    notify();
  });
  window.addEventListener("hashchange", notify);
  let settled: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener(
    "scroll",
    () => {
      clearTimeout(settled);
      settled = setTimeout(() => {
        if (numberOf(window.history.state) === entry) keepScroll();
      }, SCROLL_SETTLED_MS);
    },
    { passive: true },
  );
}

function notify() {
  completed = window.history.state ?? completed;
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
  keepScroll();
  entries += 1;
  entry = entries;
  returning = null;
  window.history.pushState({ glosaEntry: entry }, "", href);
  // `pushState` no avisa con ningún evento.
  notify();
}

export const goTo = (target: Target) => push(routeHref(target));

/** Cambia la dirección sin añadir otra entrada al historial: para lo que se afina. */
export function replaceTo(target: Target) {
  watch();
  window.history.replaceState(ownState(), "", routeHref(target));
  notify();
}
export const goToView = (view: ViewId) => push(viewHref(view));

/** Para los enlaces a una vista. Con Ctrl, mayúsculas u otro botón decide el navegador. */
export function followViewLink(
  event: MouseEvent<HTMLAnchorElement>,
  open: (href: string) => void = push,
) {
  const href = event.currentTarget.getAttribute("href");
  const modified = event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
  if (!href?.startsWith("#vista=") || event.button !== 0 || modified) return;
  event.preventDefault();
  open(href);
}

function subscribe(changed: () => void) {
  watch();
  completed = window.history.state ?? completed;
  listeners.add(changed);
  return () => {
    listeners.delete(changed);
  };
}

/** El fragmento sin el identificador del guardado: cambia con cada navegación. */
export function useHash(): string {
  return useSyncExternalStore(
    subscribe,
    () => withoutProject(window.location.hash),
    () => "",
  );
}

export function useProjectId(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => readProjectId(window.location.hash),
    () => null,
  );
}
