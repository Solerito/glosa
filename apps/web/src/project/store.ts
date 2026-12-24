/**
 * El proyecto abierto. Vive fuera de React porque dura más que una página: se abre en `/` y se ve en
 * `/proyecto`.
 */
import type { Inventory, ProjectInput, StoredProject } from "@glosa/engine";
import { InputError, type InputErrorCode } from "../input/sources";
import type { ClientErrorCode, JobError, Progress, Supervisor } from "../worker/supervisor";

export type OpenError = JobError | { code: InputErrorCode; params: JobError["params"] };
export type OpenSource = "zip" | "folder" | "sample";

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

export function createProjectStore(createSupervisor: () => Supervisor) {
  let state: ProjectState = EMPTY;
  let supervisor: Supervisor | undefined;
  /** Cada acción gasta un número: lo que termina tarde no pinta encima. */
  let generation = 0;
  let download: AbortController | undefined;
  const listeners = new Set<() => void>();

  function set(next: ProjectState) {
    state = next;
    for (const listener of listeners) listener();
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
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** `true`: hay un proyecto que revisar. */
    async open(
      source: OpenSource,
      read: (signal: AbortSignal) => Promise<ProjectInput>,
    ): Promise<boolean> {
      const mine = begin();
      const controller = new AbortController();
      download = controller;
      set({ status: "opening", source });
      const failed = (error: OpenError) => set({ status: "idle", error, source });
      let input: ProjectInput;
      try {
        input = await read(controller.signal);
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
      else if (previous.status === "opening") set(EMPTY);
    },

    progress: (): Progress | undefined => supervisor?.progress(),
  };
}

export type ProjectStore = ReturnType<typeof createProjectStore>;
