/**
 * El README abierto de un proyecto. Vive fuera de React: sobrevive al cambio de vista aunque el
 * proyecto no se haya podido guardar. Guarda con cada cambio, de uno en uno: esperar a una pausa o al
 * cierre no vale, porque WebKit corta la escritura que se empieza al recargar.
 */
import type {
  ReadmeChoice,
  ReadmeMergeEntry,
  ReadmeSection,
  ReadmeSectionId,
  ReadmeTemplate,
  StoredProject,
} from "@glosa/engine";
import { projectStore } from "../../project/use-project";
import { onDeleted, readDraft, saveDraft } from "../../storage/projects";
import { fitChoices, ownOf } from "./diff/choices";
import { type ExistingReadme, findReadme } from "./diff/existing";
import {
  type Build,
  chosen,
  defaultDraft,
  draftSize,
  insert,
  MAX_DRAFT_CHARS,
  move,
  parseDraft,
  type ReadmeDraft,
  type ReadmeMode,
} from "./draft";

/** Sin escribir este rato, se da por guardado: la línea no parpadea con cada letra. */
export const SETTLED_MS = 500;

/** `gone`: el guardado se ha borrado en otra pestaña. */
export type DraftSave = "idle" | "saving" | "saved" | "failed" | "gone" | "too-large";

/** Lo que hay no está en la base y ahora no puede estar. */
export const isFailure = (save: DraftSave) =>
  save === "failed" || save === "gone" || save === "too-large";

export interface ReadmeState {
  loading: boolean;
  draft: ReadmeDraft;
  /** Las que se están editando. No se guarda. */
  editing: ReadonlySet<ReadmeSectionId>;
  save: DraftSave;
  /** Lo que ha pasado con el borrador guardado al abrirlo. */
  problem: "damaged" | "unreadable" | null;
  /** Elecciones guardadas que ya no encajaban. */
  dropped: number;
  /** Si va en el `.zip`. No se guarda. */
  inZip: boolean;
}

export interface DraftStorage {
  read: (id: string) => Promise<unknown>;
  save: (id: string, draft: ReadmeDraft) => Promise<boolean>;
}

interface Pending {
  target: () => string | null;
  flush: (now?: boolean) => void;
  /** Hay cambios que no se han podido guardar y que cerrar se llevaría. */
  lost: () => boolean;
  forget: () => void;
}

/**
 * Las sesiones con algo que la base todavía no tiene. Se guardan al ocultar la página y, al reabrir
 * su guardado, se sigue con ellas: con una segunda, la vieja podría pisar a la nueva.
 */
const pending = new Set<Pending>();
let watching = false;

function watch() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  const flush = () => {
    for (const session of [...pending]) session.flush(true);
  };
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
}

const someLost = () => [...pending].some((session) => session.lost());
function ask(event: BeforeUnloadEvent) {
  if (!someLost()) return;
  event.preventDefault();
  // Para los navegadores que no miran lo anterior.
  event.returnValue = true;
}
/** El aviso del navegador al cerrar, solo mientras haya algo que se perdería. */
function guard() {
  if (typeof window === "undefined") return;
  if (someLost()) window.addEventListener("beforeunload", ask);
  else window.removeEventListener("beforeunload", ask);
}

// Lo de un guardado borrado desde esta pestaña no tiene ya dónde ir.
onDeleted((id) => {
  for (const session of [...pending]) {
    const target = session.target();
    if (target !== null && (id === null || target === id)) session.forget();
  }
});

/** `renderReadme` del motor: llega con él. */
export type Render = (sections: readonly { markdown: string }[]) => string;

/** El README que ya había y cómo se une: `mergeReadme` y `renderMerge` llegan con el motor. */
export interface Merging {
  existing: ExistingReadme;
  merge: (existing: string, sections: readonly ReadmeSection[]) => ReadmeMergeEntry[];
  render: (
    entries: readonly ReadmeMergeEntry[],
    choices: ReadonlyMap<string, ReadmeChoice>,
  ) => string;
}

const NOTHING_TO_MERGE: Merging = {
  existing: { status: "none" },
  merge: () => [],
  render: () => "",
};

export function createReadmeSession(
  build: Build,
  render: Render,
  storage: DraftStorage,
  /** Si su proyecto sigue abierto: sin guardado, cerrarlo es lo único que perdería los cambios. */
  inView: () => boolean = () => true,
  merging: Merging = NOTHING_TO_MERGE,
  /** `redactSecrets` del motor: aquí solo para avisar. */
  hasSecret: (text: string) => boolean = () => false,
) {
  let state: ReadmeState = {
    loading: false,
    draft: defaultDraft(build, "complete"),
    editing: new Set(),
    save: "idle",
    problem: null,
    dropped: 0,
    inZip: true,
  };
  /** Unir un README de 1 MB cuesta: solo se repite si cambia qué secciones hay o si tienen datos. */
  let merged: { key: string; entries: ReadmeMergeEntry[] } | undefined;

  function entries(draft: ReadmeDraft = state.draft): ReadmeMergeEntry[] {
    const { existing } = merging;
    if (existing.status !== "read") return [];
    const sections = chosen(draft, build).map(({ section, markdown, edited }): ReadmeSection => {
      // Lo escrito a mano es un dato: cuenta para añadirla.
      const state = !edited ? section.state : markdown.trim() === "" ? "empty" : "ready";
      return { ...section, markdown, state };
    });
    const key = JSON.stringify([draft.template, sections.map(({ id, state }) => [id, state])]);
    if (merged?.key !== key) {
      merged = { key, entries: merging.merge(existing.text, sections) };
    }
    const byId = new Map(sections.map((section) => [section.id, section]));
    return merged.entries.map((entry) =>
      entry.generated
        ? { ...entry, generated: byId.get(entry.generated.id) ?? entry.generated }
        : entry,
    );
  }

  const isMerging = (draft: ReadmeDraft = state.draft) =>
    merging.existing.status === "read" && draft.mode === "merge";

  /** El README que se ve, se copia, se descarga y va en el zip: sale solo de aquí. */
  function result(draft: ReadmeDraft = state.draft): string {
    if (!isMerging(draft)) return render(chosen(draft, build));
    const list = entries(draft);
    return merging.render(list, fitChoices(list, draft.choices).byEntry);
  }

  /** El guardado con el que va; `null`, el proyecto no está guardado. */
  let target: string | null = null;
  /** Ya se ha mirado, o se ha cambiado algo: leer ahora pisaría lo hecho. */
  let opened = false;
  let dirty = false;
  let changes = 0;
  /** Hay una escritura en marcha: al acabar sale lo que haya cambiado. */
  let writing = false;
  let settled: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  /** Se apunta mientras tenga algo que la base no tiene. */
  function track(): void {
    if (dirty || writing) pending.add(session);
    else pending.delete(session);
    guard();
  }

  function set(next: Partial<ReadmeState>): void {
    state = { ...state, ...next };
    track();
    for (const listener of listeners) listener();
  }

  /** `now`: la página se va y no se espera a la escritura en marcha. */
  function flush(now = false): void {
    if (!dirty || target === null || (writing && !now)) return;
    const { draft } = state;
    if (draftSize(draft) > MAX_DRAFT_CHARS) {
      set({ save: "too-large" });
      return;
    }
    dirty = false;
    writing = true;
    const mine = changes;
    const to = target;
    const finished = (result: "written" | "gone" | "failed") => {
      writing = false;
      // El guardado se ha borrado mientras tanto: lo que diga ya no cuenta.
      if (to !== target) {
        track();
        return;
      }
      if (result !== "written") {
        dirty = true;
        if (mine === changes) {
          set({ save: result });
          return;
        }
      } else {
        // Ya hay uno que se entiende, y se ha podido escribir.
        if (state.problem) set({ problem: null });
        if (state.save === "failed" || state.save === "gone") set({ save: "saving" });
      }
      // Lo cambiado mientras tanto.
      if (dirty) {
        flush();
        return;
      }
      track();
      clearTimeout(settled);
      settled = setTimeout(() => {
        if (mine === changes && target !== null) set({ save: "saved" });
      }, SETTLED_MS);
    };
    storage.save(to, draft).then(
      (written) => finished(written ? "written" : "gone"),
      () => finished("failed"),
    );
  }

  function change(draft: ReadmeDraft, more: Partial<ReadmeState> = {}) {
    opened = true;
    dirty = true;
    changes += 1;
    watch();
    // Un fallo no se quita hasta que se guarda: si no, parpadearía con cada letra.
    const save =
      draftSize(draft) > MAX_DRAFT_CHARS
        ? "too-large"
        : state.save === "failed" || state.save === "gone"
          ? state.save
          : "saving";
    set({ ...more, draft, save });
    flush();
  }

  async function load(id: string) {
    set({ loading: true });
    const known = build("complete").map((section) => section.id);
    try {
      const stored = await storage.read(id);
      const draft = stored === undefined ? null : parseDraft(stored, known);
      if (draft) {
        // Las de secciones que ahora no están esperan a que vuelvan: se miran como si estuvieran.
        const out = draft.choices.filter(({ section }) => !draft.sections.includes(section));
        const fitting = fitChoices(entries(draft), draft.choices).fitting;
        if (out.length > 0) {
          const sections = [...draft.sections, ...out.map(({ section }) => section)];
          fitting.push(...fitChoices(entries({ ...draft, sections }), out).fitting);
        }
        const dropped = draft.choices.length - fitting.length;
        set({ loading: false, draft: { ...draft, choices: fitting }, dropped, save: "saved" });
      } else set({ loading: false, problem: stored === undefined ? null : "damaged" });
    } catch {
      set({ loading: false, problem: "unreadable" });
    }
  }

  const session = {
    getState: () => state,
    target: () => target,
    /** Si lo que hay es ya lo de ese guardado, con su borrador leído. */
    isRead: (id: string | null) => target === id && !state.loading,
    hasSecret,
    lost: () => (dirty || writing) && (target === null ? inView() : isFailure(state.save)),

    /** Su guardado se ha borrado: sigue en pantalla como un proyecto sin guardar. */
    forget() {
      target = null;
      dirty = false;
      set({ save: "idle", problem: null });
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    build,
    flush,
    existing: merging.existing,
    entries,
    isMerging,
    result,

    setMode(mode: ReadmeMode) {
      change({ ...state.draft, mode });
    },

    choose(id: string, value: ReadmeChoice) {
      const entry = entries().find((other) => other.id === id);
      const section = entry?.generated?.id;
      if (!entry || !section) return;
      const rest = state.draft.choices.filter((choice) => choice.section !== section);
      change({ ...state.draft, choices: [...rest, { section, own: ownOf(entry), value }] });
    },

    setInZip(inZip: boolean) {
      set({ inZip });
    },

    /** El guardado del proyecto, cuando lo hay. La primera vez se lee su borrador. */
    attach(id: string | null) {
      if (id === target) return;
      target = id;
      if (id === null) {
        set(state.save !== "too-large" ? { save: "idle" } : {});
        return;
      }
      if (!opened) {
        opened = true;
        void load(id);
        return;
      }
      flush();
      // Quien mira `isRead` tiene que enterarse aunque no haya nada que escribir.
      set({});
    },

    setTemplate(template: ReadmeTemplate) {
      const { sections } = defaultDraft(build, template);
      // Lo elegido en las que salen se conserva y se aplica si vuelven.
      change({ ...state.draft, template, sections });
    },

    move(id: ReadmeSectionId, by: -1 | 1) {
      change({ ...state.draft, sections: move(state.draft.sections, id, by) });
    },

    remove(id: ReadmeSectionId) {
      const sections = state.draft.sections.filter((other) => other !== id);
      const choices = state.draft.choices.filter((choice) => choice.section !== id);
      change({ ...state.draft, sections, choices });
    },

    add(id: ReadmeSectionId) {
      const order = build(state.draft.template).map((section) => section.id);
      const sections = insert(state.draft.sections, id, order);
      let { choices } = state.draft;
      // Al unir, «Añadir» la añade de verdad, sin datos o ya tratada. Junto a un trozo tuyo, el
      // tuyo se queda.
      const entry =
        isMerging() &&
        entries({ ...state.draft, sections }).find((other) => other.generated?.id === id);
      if (entry) {
        const value = entry.existing ? "both" : "generated";
        choices = choices.filter((choice) => choice.section !== id);
        choices.push({ section: id, own: ownOf(entry), value });
      }
      change({ ...state.draft, sections, choices });
    },

    /** Lo escrito. Igual que lo generado, deja de contar como editado. */
    write(id: ReadmeSectionId, text: string) {
      const generated = build(state.draft.template).find((section) => section.id === id);
      const texts = { ...state.draft.texts };
      if (text === generated?.markdown) delete texts[id];
      else texts[id] = text;
      change({ ...state.draft, texts });
    },

    revert(id: ReadmeSectionId) {
      const texts = { ...state.draft.texts };
      delete texts[id];
      const editing = new Set(state.editing);
      editing.delete(id);
      change({ ...state.draft, texts }, { editing });
    },

    toggleEditing(id: ReadmeSectionId) {
      const editing = new Set(state.editing);
      if (!editing.delete(id)) editing.add(id);
      set({ editing });
    },
  };
  return session;
}

export type ReadmeSession = ReturnType<typeof createReadmeSession>;

const cache = new WeakMap<StoredProject, Promise<ReadmeSession>>();
const ready = new WeakMap<StoredProject, ReadmeSession>();

/** Si queda una con cambios sin guardar de este guardado, el proyecto reabierto sigue con ella. */
function adopt(project: StoredProject, target: string | null) {
  if (target === null || cache.has(project)) return;
  const found = [...pending].find((session) => session.target() === target);
  if (!found) return;
  const session = found as ReadmeSession;
  ready.set(project, session);
  cache.set(project, Promise.resolve(session));
}

let following = false;
/**
 * El guardado puede acabar con otra pantalla delante, y abrir otro proyecto antes de volver: lo
 * escrito mientras tanto se manda a la base en cuanto hay dónde.
 */
function followSaves() {
  if (following) return;
  following = true;
  projectStore.onSaveEnd((id, project, ok) => {
    if (ok) ready.get(project)?.attach(id);
  });
}

export function readySession(project: StoredProject, target: string | null) {
  adopt(project, target);
  return ready.get(project) ?? null;
}

/** Uno por proyecto. El motor se descarga al usarlo. */
export function loadSession(project: StoredProject, target: string | null): Promise<ReadmeSession> {
  adopt(project, target);
  followSaves();
  let session = cache.get(project);
  if (!session) {
    session = import("@glosa/engine").then((engine) => {
      const { buildReadme, renderReadme, mergeReadme, renderMerge, redactSecrets } = engine;
      const built = new Map<ReadmeTemplate, ReturnType<Build>>();
      const build: Build = (template) => {
        let sections = built.get(template);
        if (!sections) {
          sections = buildReadme(project.model, template).sections;
          built.set(template, sections);
        }
        return sections;
      };
      // También el apartado en memoria: cerrar se lo llevaría.
      const inView = () => projectStore.keeps(project) && ready.get(project) === created;
      const storage = { read: readDraft, save: saveDraft };
      const existing = findReadme(project, (text) => redactSecrets(text).count > 0);
      const created: ReadmeSession = createReadmeSession(
        build,
        renderReadme,
        storage,
        inView,
        { existing, merge: mergeReadme, render: renderMerge },
        (text) => redactSecrets(text).count > 0,
      );
      ready.set(project, created);
      return created;
    });
    cache.set(project, session);
    // Si falla la descarga, se puede reintentar.
    session.catch(() => cache.delete(project));
  }
  return session;
}
