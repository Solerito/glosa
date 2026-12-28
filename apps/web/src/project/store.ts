/**
 * El proyecto abierto. Vive fuera de React porque dura más que una página: se abre en `/` y se ve en
 * `/proyecto`.
 */
import type {
  DiagramGraph,
  DiagramRequest,
  Inventory,
  ProjectInput,
  ProjectModel,
  StoredProject,
} from "@glosa/engine";
import { InputError, type InputErrorCode } from "../input/sources";
import { asksAnother, setProjectId } from "../navigation/fragment";
import type { ProjectStorage, SaveFailure } from "../storage/projects";
import {
  type ClientErrorCode,
  type DiagramOutcome,
  type ExportCount,
  grammarKey,
  type HighlightJob,
  type HighlightOutcome,
  type JobError,
  type LayoutOutcome,
  type Progress,
  type Supervisor,
} from "../worker/supervisor";

export type OpenError = JobError | { code: InputErrorCode; params: JobError["params"] };
export type OpenSource = "zip" | "folder" | "sample" | "github";

export interface Loaded {
  input: ProjectInput;
  inventory: Inventory;
  /** Solo lo que difiere de lo propuesto. */
  overrides: ReadonlyMap<string, boolean>;
}

export type ProjectState =
  | { status: "idle"; error: OpenError | null; source: OpenSource | null }
  | { status: "opening"; source: OpenSource }
  | ({ status: "review" } & Loaded)
  | ({ status: "analyzing" } & Loaded)
  | ({
      status: "failed";
      error: { code: ClientErrorCode; params: JobError["params"] };
      /** Lo que se estaba saltando al rendirse. */
      avoided: Progress["avoided"];
    } & Loaded)
  | ({
      status: "done";
      project: StoredProject;
      restarts: number;
      /** La selección con la que se hizo el resumen. */
      analyzed: Loaded["overrides"];
      /** Con el que se guarda; `null`, no se guarda. */
      id: string | null;
    } & Loaded)
  /** Abriendo uno guardado. */
  | { status: "restoring"; id: string }
  /** Uno guardado ya abierto: no tiene los archivos de los que salió. */
  | { status: "saved"; id: string; project: StoredProject }
  | { status: "missing"; id: string }
  | {
      status: "unreadable";
      id: string;
      code: "stored-version" | "stored-invalid" | "storage" | "failed";
    };

/** `removed`: se ha borrado desde otra pestaña y sigue a la vista. */
export type SaveState = "saving" | "saved" | "removed" | SaveFailure | null;

export type ExportState =
  | { status: "idle" }
  /** `total` 0: todavía preparando. */
  | ({ status: "working" } & ExportCount)
  | { status: "done"; fileName: string }
  | { status: "failed" };

const NO_EXPORT: ExportState = { status: "idle" };

export type SaveFile = (fileName: string, mimeType: string, bytes: Uint8Array) => void;

const EMPTY: ProjectState = { status: "idle", error: null, source: null };

export interface RepoValues {
  address: string;
  ref: string;
}

/**
 * El formulario del repositorio y su descarga. Vive aquí y no en la portada, que se puede desmontar a
 * mitad: solo en memoria.
 */
export interface RepoState {
  /** Lo escrito. */
  values: RepoValues;
  /** Bytes recibidos de la descarga en curso. */
  received: number;
  /** El fallo de la última descarga, aunque el proyecto de antes siga abierto. */
  failure: OpenError | null;
  /** La descarga ha acabado bien con la persona en otra pantalla: la portada enlaza al proyecto. */
  arrived: boolean;
}

const EMPTY_REPO: RepoState = {
  values: { address: "", ref: "" },
  received: 0,
  failure: null,
  arrived: false,
};

/** Un proyecto que no está a la vista, con lo que se sabía de su guardado. */
type Aside = { state: ProjectState; save: SaveState };

export function createProjectStore(
  createSupervisor: () => Supervisor,
  storage?: ProjectStorage,
  saveFile?: SaveFile,
) {
  let state: ProjectState = EMPTY;
  let supervisor: Supervisor | undefined;
  /** Cada acción gasta un número: lo que termina tarde no pinta encima. */
  let generation = 0;
  let download: AbortController | undefined;
  let repo = EMPTY_REPO;
  /** El proyecto que había al empezar a descargar: vuelve si la descarga no sale. */
  let kept: ProjectState | null = null;
  /**
   * Los que se han dejado y que lo guardado no devolvería enteros: con sus archivos o sin guardar.
   * Solo en memoria, y vuelven cuando el historial pide su entrada. De los que ya se sabe cómo han
   * acabado queda uno; los que se están guardando esperan a saberlo. Del más viejo al más nuevo.
   */
  let held: Aside[] = [];
  /** El que se deja al abrir otro: no desplaza a `held` hasta que se sabe cómo acaba. */
  let left: Aside | null = null;
  let save: SaveState = null;
  /** El número de cada proyecto a la vista, por sus archivos o, sin ellos, por su modelo. */
  const owners = new WeakMap<object, number>();
  /** El identificador que llevó un proyecto que sigue abierto y ya no está guardado. */
  const orphaned = new WeakMap<StoredProject, string>();
  let exported = NO_EXPORT;
  /** De qué proyecto es `exported`. */
  let exportOf: StoredProject | null = null;
  let exports = 0;
  /** El proyecto cuyo modelo se ha mandado al worker de los diagramas. */
  let diagramOf: ProjectModel | null = null;
  const listeners = new Set<() => void>();
  const saveListeners = new Set<(id: string, project: StoredProject, ok: boolean) => void>();

  function forgetDiagram() {
    diagramOf = null;
    supervisor?.forgetDiagram();
  }

  function emit() {
    for (const listener of listeners) listener();
  }

  function ownerOf(of: ProjectState): number | null {
    const key = "input" in of ? of.input : "project" in of ? of.project : null;
    if (!key) return null;
    const owner = owners.get(key) ?? Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
    owners.set(key, owner);
    return owner;
  }

  /** `keepAddress`: la entrada a la vista es de otro proyecto y no se toca. */
  function set(next: ProjectState, keepAddress = false) {
    state = next;
    // Lo apartado por una descarga vale mientras dura.
    if (next.status !== "opening") kept = null;
    // El que estaba en memoria ha vuelto a la vista.
    held = held.filter((one) => ownerOf(one.state) !== ownerOf(next));
    // Con otro proyecto a la vista, el zip del anterior no sigue.
    if (exportOf && (!("project" in next) || next.project !== exportOf)) {
      exportOf = null;
      exports += 1;
      exported = NO_EXPORT;
      supervisor?.cancelExport();
    }
    // El modelo del anterior no se queda ocupando memoria.
    if (diagramOf && (!("project" in next) || next.project.model !== diagramOf)) forgetDiagram();
    // Antes de pintar, para que los enlaces ya lo lleven.
    setProjectId("id" in next ? next.id : null, ownerOf(next), keepAddress);
    emit();
  }

  /** El que se deja, si hace falta tenerlo en memoria. */
  function leaving(): Aside | null {
    if (!("input" in state) && !(state.status === "saved" && save === "removed")) return null;
    // Un análisis que se corta al abrir otro vuelve como revisión.
    return {
      state: state.status === "analyzing" ? { status: "review", ...loaded(state) } : state,
      save,
    };
  }

  /** Analizado y sin guardar: si se suelta, se pierde, con lo que lleve escrito. */
  const unsaved = ({ state: of, save: saving }: Aside) =>
    saving === "removed" ? "project" in of : of.status === "done" && saving !== "saved";

  const pending = ({ state: of, save: saving }: Aside) =>
    of.status === "done" && saving === "saving";

  /**
   * Solo cabe uno: a uno sin guardar no le quita el sitio algo que se puede volver a abrir. Los que
   * se están guardando no cuentan hasta que se sabe.
   */
  function prune() {
    const known = held.filter((one) => !pending(one));
    const staying = known.findLast(unsaved) ?? known.at(-1);
    held = held.filter((one) => pending(one) || one === staying);
  }

  function putAside(one: Aside | null) {
    if (!one) return;
    held.push(one);
    prune();
  }

  /** La apertura ha acabado. `back`: el de antes vuelve a la vista y no hay que apartarlo. */
  function settle(back = false) {
    if (!back) putAside(left);
    left = null;
  }

  /** Si la entrada que pide ese identificador, o ese número, es la de `of`. */
  function isAsked(of: ProjectState, id: string | null, owner: number | null): boolean {
    if (id === null) return owner !== null && ownerOf(of) === owner;
    if ("id" in of && of.id === id) return true;
    // Las entradas conservan el identificador que no llegó a guardarse o que se ha borrado.
    return of.status === "done" && of.id === null && orphaned.get(of.project) === id;
  }

  async function persist(id: string, project: StoredProject) {
    if (!storage) return;
    // Primero se pinta el resultado: copiar un proyecto grande lleva su tiempo.
    await new Promise((resolve) => setTimeout(resolve));
    const result = await storage.save(id, project);
    // Aunque ya se vea otro proyecto: la lista de guardados ha podido cambiar.
    for (const listener of saveListeners) listener(id, project, result.ok);
    if (!result.ok) orphaned.set(project, id);
    const ended = (one: Aside): Aside =>
      one.state.status === "done" && one.state.id === id
        ? {
            state: result.ok ? one.state : { ...one.state, id: null },
            save: one.save === "removed" ? one.save : result.ok ? "saved" : result.reason,
          }
        : one;
    held = held.map(ended);
    left = left && ended(left);
    prune();
    // Mientras tanto se puede haber abierto otro, o estar este apartado por una descarga.
    const shown = state.status === "done" && state.id === id;
    const aside = kept?.status === "done" && kept.id === id;
    if (!shown && !aside) return;
    if (save !== "removed") save = result.ok ? "saved" : result.reason;
    if (!result.ok && kept?.status === "done" && aside) kept = { ...kept, id: null };
    if (!result.ok && state.status === "done" && shown) set({ ...state, id: null });
    else emit();
  }

  function setExport(next: ExportState) {
    exported = next;
    emit();
  }

  function newId(): string | null {
    try {
      return storage?.newId() ?? null;
    } catch {
      return null;
    }
  }

  function setRepo(changes: Partial<RepoState>) {
    repo = { ...repo, ...changes };
    emit();
  }

  function begin(): number {
    generation += 1;
    download?.abort();
    download = undefined;
    supervisor?.cancel();
    return generation;
  }

  const loaded = ({ input, inventory, overrides }: Loaded): Loaded => ({
    input,
    inventory,
    overrides,
  });

  return {
    getState: () => state,
    getOwner: () => ownerOf(state),
    /** Si el proyecto de ese número está apartado en memoria. */
    holds: (owner: number) =>
      [left, ...held].some((one) => one !== null && ownerOf(one.state) === owner),
    /** Si el proyecto sigue en memoria, a la vista o apartado. */
    keeps: (project: StoredProject) =>
      [state, left?.state, ...held.map((one) => one.state)].some(
        (one) => one && "project" in one && one.project === project,
      ),
    getServerState: () => EMPTY,
    getRepo: () => repo,
    getServerRepo: () => EMPTY_REPO,
    getSave: () => save,
    getServerSave: (): SaveState => null,
    getExport: () => exported,
    getServerExport: () => NO_EXPORT,

    /** Avisa cada vez que termina un guardado, salga bien o mal. */
    onSaveEnd(listener: (id: string, project: StoredProject, ok: boolean) => void) {
      saveListeners.add(listener);
      return () => {
        saveListeners.delete(listener);
      };
    },

    /** El zip del proyecto a la vista. Con uno en marcha no hace nada: una descarga por vez. */
    async exportDocs(readme: string | null = null): Promise<void> {
      if (state.status !== "done" && state.status !== "saved") return;
      if (exported.status === "working") return;
      const { project } = state;
      exportOf = project;
      exports += 1;
      const mine = exports;
      setExport({ status: "working", done: 0, total: 0 });
      supervisor ??= createSupervisor();
      const outcome = await supervisor.exportDocs(
        project.model,
        { format: "markdown", include: { reference: true, diagrams: false }, readme },
        ({ done, total }) => {
          if (mine === exports) setExport({ status: "working", done, total });
        },
      );
      if (mine !== exports) return;
      if (outcome.status === "cancelled") return setExport(NO_EXPORT);
      if (outcome.status === "failed") return setExport({ status: "failed" });
      try {
        saveFile?.(outcome.fileName, outcome.mimeType, outcome.bytes);
      } catch {
        return setExport({ status: "failed" });
      }
      setExport({ status: "done", fileName: outcome.fileName });
    },

    cancelExport() {
      if (exported.status !== "working") return;
      exports += 1;
      supervisor?.cancelExport();
      setExport(NO_EXPORT);
    },

    /** Deja cargadas las gramáticas y las consultas de color, para que sigan estando sin red. */
    warmUp({ model }: StoredProject) {
      const grammars = new Map<string, HighlightJob>();
      for (const { path, language, status } of model.files) {
        if (!language || status.kind === "failed" || status.kind === "skipped") continue;
        const job = { path, language, source: "" };
        const key = grammarKey(job);
        if (!grammars.has(key)) grammars.set(key, job);
      }
      for (const job of grammars.values()) void supervisor?.highlight(job);
      supervisor?.prepareLayout();
    },

    /**
     * Lo que pide la dirección, por la barra o por el historial: el apartado en memoria, con sus
     * archivos, o el guardado.
     */
    follow(id: string | null, owner: number | null) {
      const back = [left, ...held].find((one) => one && isAsked(one.state, id, owner));
      if (!back) {
        if (id !== null) void this.openSaved(id);
        return;
      }
      if (back === left) left = null;
      else held = held.filter((one) => one !== back);
      settle();
      putAside(leaving());
      if (repo.arrived) setRepo({ arrived: false });
      begin();
      save = back.save;
      set(back.state);
    },

    /** Abre uno guardado. `true`: está abierto. */
    async openSaved(id: string): Promise<boolean> {
      if ((state.status === "done" || state.status === "saved") && state.id === id) return true;
      // Las entradas del historial del proyecto abierto conservan el identificador que ya no vale.
      if (state.status === "done" && state.id === null && orphaned.get(state.project) === id) {
        set(state);
        return true;
      }
      // El aviso de la descarga hablaba del proyecto que se deja.
      if (repo.arrived) setRepo({ arrived: false });
      settle();
      putAside(leaving());
      const mine = begin();
      save = null;
      set({ status: "restoring", id });
      const unreadable = (code: Extract<ProjectState, { status: "unreadable" }>["code"]) => {
        set({ status: "unreadable", id, code });
        return false;
      };
      let stored: unknown;
      try {
        if (!storage) return unreadable("storage");
        stored = await storage.read(id);
      } catch {
        return mine === generation && unreadable("storage");
      }
      if (mine !== generation) return false;
      if (stored === undefined) {
        set({ status: "missing", id });
        return false;
      }
      supervisor ??= createSupervisor();
      const outcome = await supervisor.restore(stored);
      if (mine !== generation || outcome.status === "cancelled") return false;
      if (outcome.status === "failed") {
        const { code } = outcome.error;
        return unreadable(code === "stored-version" || code === "stored-invalid" ? code : "failed");
      }
      set({ status: "saved", id, project: outcome.project });
      return true;
    },

    /** Se ha borrado uno guardado, o todos con `null`. */
    forget(id: string | null) {
      const gone = (other: ProjectState) =>
        "id" in other && other.id !== null && (id === null || other.id === id);
      // Lo borrado desde aquí no vuelve de la memoria.
      held = held.filter((one) => !gone(one.state));
      if (left && gone(left.state)) left = null;
      // El apartado por una descarga tampoco puede volver con lo borrado.
      if (kept && gone(kept)) {
        kept = kept.status === "done" ? { ...kept, id: null } : null;
        save = null;
      }
      if (!gone(state)) return;
      save = null;
      forgetDiagram();
      if (state.status === "done") {
        if (state.id !== null) orphaned.set(state.project, state.id);
        set({ ...state, id: null });
      } else {
        // Una restauración en marcha se corta: si acaba, resucita lo borrado.
        if (state.status === "restoring") begin();
        set(EMPTY);
      }
    },

    /** Lo borrado en otra pestaña: aquí el proyecto se queda como está, y se dice. */
    removedElsewhere(ids: readonly string[]) {
      const gone = (other: ProjectState | null) =>
        other !== null && "id" in other && other.id !== null && ids.includes(other.id);
      held = held.map((one) => (gone(one.state) ? { ...one, save: "removed" as const } : one));
      if (left && gone(left.state)) left = { ...left, save: "removed" };
      prune();
      if (!gone(state) && !gone(kept)) return;
      save = "removed";
      emit();
    },

    /** Cambiar lo escrito quita el error de la descarga anterior. */
    setRepoValues: (values: RepoValues) => setRepo({ values, failure: null }),
    markArrived: () => setRepo({ arrived: true }),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** `true`: hay un proyecto que revisar. */
    async open(
      source: OpenSource,
      read: (signal: AbortSignal, onBytes: (received: number) => void) => Promise<ProjectInput>,
    ): Promise<boolean> {
      // Una descarga puede fallar por cosas ajenas: lo que hubiera abierto no se toca.
      const before = state.status === "opening" ? kept : state;
      kept = null;
      // Una restauración a medias no se aparta: nadie la terminaría.
      if (source === "github" && before && !["idle", "restoring"].includes(before.status)) {
        kept = before.status === "analyzing" ? { status: "review", ...loaded(before) } : before;
      }
      // Abriendo ya otro, el que se dejó sigue pendiente.
      if (state.status !== "opening") left = leaving();
      const mine = begin();
      const controller = new AbortController();
      download = controller;
      setRepo({ received: 0, failure: null, arrived: false });
      set({ status: "opening", source });
      const onBytes = (received: number) => {
        if (mine === generation) setRepo({ received });
      };
      const failed = (error: OpenError) => {
        if (source === "github") setRepo({ failure: error });
        settle(kept !== null);
        set(kept ?? { status: "idle", error, source });
      };
      let input: ProjectInput;
      try {
        input = await read(controller.signal, onBytes);
      } catch (error) {
        if (mine !== generation) return false;
        // Cualquier otro fallo aquí es del navegador al leer: permisos o una carpeta que se ha ido.
        const code = error instanceof InputError ? error.code : "folder-unreadable";
        failed({ code, params: {} });
        return false;
      }
      if (mine !== generation) return false;
      supervisor ??= createSupervisor();
      const outcome = await supervisor.open(input);
      if (mine !== generation || outcome.status === "cancelled") return false;
      if (outcome.status === "failed") {
        failed(outcome.error);
        return false;
      }
      kept = null;
      settle();
      set({ status: "review", input, inventory: outcome.inventory, overrides: new Map() });
      return true;
    },

    setOverrides(overrides: ReadonlyMap<string, boolean>) {
      // El resultado se conserva: cambiar una casilla no tira lo analizado.
      if (state.status === "done") set({ ...state, overrides });
      else if (state.status === "review" || state.status === "failed") {
        set({ status: "review", ...loaded(state), overrides });
      }
    },

    async analyze(): Promise<boolean> {
      if (!("input" in state) || !supervisor) return false;
      const project = loaded(state);
      const mine = begin();
      save = null;
      set({ status: "analyzing", ...project });
      const overrides = Array.from(project.overrides, ([path, include]) => ({ path, include }));
      const outcome = await supervisor.analyze(project.input, overrides);
      if (mine !== generation || outcome.status === "cancelled") return false;
      // Quien se ha ido a la entrada de otro proyecto no pierde esa dirección: manda ella.
      const away = asksAnother(ownerOf(state));
      if (outcome.status === "failed") {
        const { avoided } = supervisor.progress();
        set({ status: "failed", ...project, error: outcome.error, avoided }, away);
        return false;
      }
      const { project: result, restarts } = outcome;
      const id = newId();
      save = id === null ? (storage ? "unavailable" : null) : "saving";
      const analyzed = project.overrides;
      set({ status: "done", ...project, project: result, restarts, analyzed, id }, away);
      if (id !== null) void persist(id, result);
      return !away;
    },

    layout(graph: DiagramGraph): Promise<LayoutOutcome> {
      supervisor ??= createSupervisor();
      return supervisor.layout(graph);
    },
    cancelLayout() {
      supervisor?.cancelLayout();
    },
    diagram(
      model: ProjectModel,
      request: DiagramRequest,
      cycles: boolean,
    ): Promise<DiagramOutcome> {
      supervisor ??= createSupervisor();
      diagramOf = model;
      return supervisor.diagram(model, request, cycles);
    },
    cancelDiagram() {
      supervisor?.cancelDiagram();
    },

    cancel() {
      const previous = state;
      begin();
      if (previous.status === "analyzing") {
        set({ status: "review", ...loaded(previous) }, asksAnother(ownerOf(previous)));
      } else if (previous.status === "opening") {
        settle(kept !== null);
        set(kept ?? EMPTY);
      }
    },

    progress: (): Progress | undefined => supervisor?.progress(),
    highlight: (request: HighlightJob, wanted?: () => boolean): Promise<HighlightOutcome> =>
      supervisor?.highlight(request, wanted) ?? Promise.resolve({ status: "skipped" }),
  };
}

export type ProjectStore = ReturnType<typeof createProjectStore>;
