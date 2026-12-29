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
/**
 * El proyecto a la vista, guardado o no: un número al azar. Va en el estado de las entradas sin
 * identificador, para saber de quién son al volver a ellas.
 */
let projectOwner: number | null = null;
const PROJECT_ID = /[#&]proyecto=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?=&|$)/;

export const readProjectId = (hash: string): string | null => PROJECT_ID.exec(hash)?.[1] ?? null;

const withoutProject = (hash: string) => hash.replace(/&proyecto=[^&]*/g, "");

const withProject = (href: string) => (projectId === null ? href : `${href}&proyecto=${projectId}`);

/**
 * Dice de quién es la entrada actual, sin moverse de sitio ni añadir otra al historial. Con
 * `keepAddress`, la entrada no se toca: es de otro proyecto.
 */
export function setProjectId(id: string | null, owner: number | null = null, keepAddress = false) {
  projectId = id;
  projectOwner = owner;
  if (typeof window === "undefined" || keepAddress) return;
  const { hash } = window.location;
  if (!hash.startsWith("#vista=")) return;
  const next = withProject(withoutProject(hash));
  // Sin identificador, lo que dice de quién es la entrada es el número: una apertura que acaba se
  // queda con la que está delante.
  const claimed = id === null && owner !== null ? { glosaOwner: owner } : null;
  const known = !claimed || stateOf(window.history.state).glosaOwner === claimed.glosaOwner;
  if (next === hash && known) return;
  watch();
  // Sin el estado de Next: así apunta la dirección nueva, en lugar de reponer la anterior.
  replaceAddress({ ...ownState(), ...claimed }, next);
  notify();
}

/**
 * La que Next apunta antes de que aquí se mire el historial, como la primera tras abrir desde la
 * portada, no dice de quién es: se le apunta al verla.
 */
export function claimEntry() {
  watch();
  const { hash } = window.location;
  const state = stateOf(window.history.state);
  if (projectOwner === null || state.glosaOwner !== undefined) return;
  if (!hash.startsWith("#vista=") || readProjectId(hash) !== null) return;
  window.history.replaceState({ ...state, glosaOwner: projectOwner }, "");
}

/** Si la entrada actual es de otro proyecto que el de `owner`, que aún no tiene identificador. */
export function asksAnother(owner: number | null): boolean {
  if (typeof window === "undefined") return false;
  const { hash } = window.location;
  if (!hash.startsWith("#vista=")) return false;
  if (readProjectId(hash) !== null) return true;
  return (stateOf(window.history.state).glosaOwner ?? owner) !== owner;
}

/** Con el tope de cambios del historial la dirección no cambia: se va por el navegador. */
function replaceAddress(state: object, href: string) {
  window.history.replaceState(state, "", href);
  if (window.location.hash !== href) window.location.replace(href);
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

/** Lo de la aplicación en el estado de una entrada: solo números. */
interface EntryState {
  glosaEntry?: number;
  glosaScroll?: number;
  glosaOwner?: number;
  /** La posición de una entrada de la que se salió antes de apuntarla: su número y ella. */
  glosaLeft?: [number, number];
}

const stateOf = (state: unknown) => (state ?? {}) as EntryState;
const numberOf = (state: unknown) => stateOf(state).glosaEntry ?? 0;
const scrollOf = (state: unknown) => stateOf(state).glosaScroll ?? null;

/** Lo apuntado en la entrada actual: al salir de ella con Atrás ya no se puede mirar. */
let written: number | null = null;

/** Lo de la aplicación en la entrada actual, para reescribir su dirección sin perderlo. */
const ownState = (): EntryState => {
  const { glosaScroll, glosaOwner, glosaLeft } = stateOf(window.history.state);
  return { glosaEntry: entry, glosaScroll, glosaOwner, glosaLeft };
};

/** Sin desplazarse este rato, se apunta dónde se ha quedado. */
const SCROLL_SETTLED_MS = 250;

/**
 * Apunta la posición en la propia entrada: al recargar, la memoria se pierde. Solo en las que Next ha
 * completado: al volver a una sin lo suyo, recarga la página.
 */
function keepScroll() {
  const state = window.history.state as ({ __NA?: boolean } & EntryState) | null;
  const position = window.scrollY;
  if (!state?.__NA || scrollOf(state) === position) return;
  // Sin nada apuntado, arriba es donde ya se iría, salvo que la entrada pida una línea. Cada
  // llamada cuenta para el tope del historial.
  const nothing = scrollOf(state) === null && position === 0;
  if (nothing && readRoute(window.location.hash).line === null) return;
  window.history.replaceState({ ...state, glosaScroll: position }, "");
  written = scrollOf(window.history.state);
}

/** Antes de irse por un enlace: la posición puede no estar apuntada todavía. */
function leaving(event: Event) {
  if (!(event.target as Element).closest?.("a[href]")) return;
  if (numberOf(window.history.state) !== entry) return;
  positions.set(entry, window.scrollY);
  keepScroll();
}

/**
 * WebKit lanza al pasar de 100 cambios del historial en 10 s, y Next lo cambia al pintar: sin esto,
 * eso tumba la página. Además, las entradas que añade Next se numeran como las propias.
 */
function guardHistory() {
  const push = window.history.pushState.bind(window.history);
  const replace = window.history.replaceState.bind(window.history);
  window.history.replaceState = (data, unused, url) => {
    try {
      replace(data, unused, url);
    } catch {
      // Se ha llegado al tope: el cambio se pierde.
    }
  };
  window.history.pushState = (data, unused, url) => {
    const next: EntryState = { ...data, glosaEntry: entries + 1 };
    // La que Next apunta para el proyecto a la vista nace diciendo de quién es: una vez pintada, se
    // puede salir de ella antes de que la pantalla lo apunte.
    const address = String(url ?? "");
    const owned = address.includes("#vista=") && readProjectId(address) === null;
    if (owned && projectOwner !== null) next.glosaOwner = projectOwner;
    try {
      push(next, unused, url);
    } catch {
      return;
    }
    entry = entries = next.glosaEntry as number;
    returning = null;
    written = null;
  };
}

/** Lo que se apunta al ir atrás o adelante. */
function moved() {
  const position = window.scrollY;
  positions.set(entry, position);
  // La que se deja no se puede escribir ya: lo que le falta va en esta.
  const left: [number, number] | null = position === (written ?? 0) ? null : [entry, position];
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
    if (left) window.history.replaceState({ ...stateOf(state), glosaLeft: left }, "");
  }
  written = scrollOf(state);
}

// Al cargar el módulo y no en `watch`: Next pinta dentro de su propio aviso, y si el suyo está antes,
// la pantalla pide la posición cuando aún no se sabe.
if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (watching) moved();
  });
}

function watch() {
  if (watching) return;
  watching = true;
  guardHistory();
  // Tras recargar, la entrada conserva su número: se sigue desde él, para no perder lo apuntado en
  // ella ni repetir el de otra.
  const first = stateOf(window.history.state);
  entry = entries = numberOf(first);
  written = scrollOf(first);
  if (first.glosaLeft) positions.set(...first.glosaLeft);
  // La primera la apuntó Next sin número, como la portada de la que puede venir.
  if (entry === 0 && (first as { __NA?: boolean }).__NA) {
    entry = entries = 1;
    window.history.replaceState({ ...first, glosaEntry: entry }, "");
  }
  window.history.scrollRestoration = "manual";
  window.addEventListener("popstate", notify);
  window.addEventListener("hashchange", notify);
  document.addEventListener("click", leaving, true);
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
  window.history.pushState({}, "", href);
  // Con el tope de cambios del historial la dirección no cambia: se va por el navegador.
  if (window.location.hash !== href) window.location.hash = href;
  // `pushState` no avisa con ningún evento.
  else notify();
}

export const goTo = (target: Target) => push(routeHref(target));

/** Cambia la dirección sin añadir otra entrada al historial: para lo que se afina. */
export function replaceTo(target: Target) {
  watch();
  replaceAddress(ownState(), routeHref(target));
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

/** De quién es la entrada, cuando su dirección no lleva identificador. */
export function useEntryOwner(): number | null {
  return useSyncExternalStore(
    subscribe,
    () =>
      readProjectId(window.location.hash) === null
        ? (stateOf(window.history.state).glosaOwner ?? null)
        : null,
    () => null,
  );
}
