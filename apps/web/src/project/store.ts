/**
 * El proyecto abierto. Vive fuera de React porque dura más que una página: se abre en `/` y se ve en
 * `/proyecto`.
 */
import type { Inventory, ProjectInput, StoredProject } from "@glosa/engine";
import { InputError, type InputErrorCode } from "../input/sources";
import type {
  ClientErrorCode,
  HighlightJob,
  HighlightOutcome,
  JobError,
  Progress,
  Supervisor,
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
    } & Loaded);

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

export function createProjectStore(createSupervisor: () => Supervisor) {
  let state: ProjectState = EMPTY;
  let supervisor: Supervisor | undefined;
  /** Cada acción gasta un número: lo que termina tarde no pinta encima. */
  let generation = 0;
  let download: AbortController | undefined;
  let repo = EMPTY_REPO;
  /** El proyecto que había al empezar a descargar: vuelve si la descarga no sale. */
  let kept: ProjectState | null = null;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  function set(next: ProjectState) {
    state = next;
    emit();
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
    getServerState: () => EMPTY,
    getRepo: () => repo,
    getServerRepo: () => EMPTY_REPO,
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
      if (source === "github" && before && before.status !== "idle") {
        kept = before.status === "analyzing" ? { status: "review", ...loaded(before) } : before;
      }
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
      if (state.status === "idle" || state.status === "opening" || !supervisor) return false;
      const project = loaded(state);
      const mine = begin();
      set({ status: "analyzing", ...project });
      const overrides = Array.from(project.overrides, ([path, include]) => ({ path, include }));
      const outcome = await supervisor.analyze(project.input, overrides);
      if (mine !== generation || outcome.status === "cancelled") return false;
      if (outcome.status === "failed") {
        const { avoided } = supervisor.progress();
        set({ status: "failed", ...project, error: outcome.error, avoided });
        return false;
      }
      const { project: result, restarts } = outcome;
      set({ status: "done", ...project, project: result, restarts, analyzed: project.overrides });
      return true;
    },

    cancel() {
      const previous = state;
      begin();
      if (previous.status === "analyzing") set({ status: "review", ...loaded(previous) });
      else if (previous.status === "opening") set(kept ?? EMPTY);
    },

    progress: (): Progress | undefined => supervisor?.progress(),
    highlight: (request: HighlightJob, wanted?: () => boolean): Promise<HighlightOutcome> =>
      supervisor?.highlight(request, wanted) ?? Promise.resolve({ status: "skipped" }),
  };
}

export type ProjectStore = ReturnType<typeof createProjectStore>;
