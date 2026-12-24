/**
 * El lado del hilo principal: crea el worker, lo vigila y decide qué hacer cuando algo falla. Sin
 * React; el worker, el reloj y los temporizadores se inyectan.
 */
import type {
  EngineErrorCode,
  EngineEvent,
  EngineRequest,
  FailReason,
  GrammarId,
  Inventory,
  ProjectInput,
  StoredProject,
} from "@glosa/engine";

export interface WorkerLike {
  onmessage: ((event: { data: EngineEvent }) => void) | null;
  onerror: ((event: { preventDefault?: () => void }) => void) | null;
  onmessageerror: (() => void) | null;
  postMessage(request: EngineRequest): void;
  terminate(): void;
}

export interface Clock {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface Limits {
  /** Hasta que el worker anuncia que está listo. */
  bootTimeMs: number;
  /** Inventario, incluida la lectura del zip. */
  openTimeMs: number;
  /** Lectura de un archivo. */
  readTimeMs: number;
  /** Los 2 s por archivo del motor más el margen. */
  parseTimeMs: number;
  /** Carga del runtime y de una gramática. */
  loadTimeMs: number;
  /** Enlazar y generar. */
  stepTimeMs: number;
  maxRestarts: number;
  /** Muertes que no se achacan a un archivo antes de saltarlo. */
  maxRetries: number;
}

export const DEFAULT_LIMITS: Limits = {
  bootTimeMs: 15_000,
  openTimeMs: 60_000,
  readTimeMs: 10_000,
  parseTimeMs: 3000,
  loadTimeMs: 30_000,
  stepTimeMs: 60_000,
  maxRestarts: 5,
  maxRetries: 2,
};

export type ClientErrorCode =
  EngineErrorCode | "worker-start" | "load-timeout" | "too-many-restarts";

export interface JobError {
  code: ClientErrorCode;
  params: Record<string, string | number>;
}

export type Failure = { status: "failed"; error: JobError };
export type Cancelled = { status: "cancelled" };
export type OpenOutcome = { status: "done"; inventory: Inventory } | Failure | Cancelled;
export type AnalyzeOutcome =
  { status: "done"; project: StoredProject; restarts: number } | Failure | Cancelled;

export interface Override {
  path: string;
  include: boolean;
}

type ProgressEvent = Extract<EngineEvent, { type: "progress" }>;

export interface Progress {
  /** `null`: preparando. */
  phase: ProgressEvent["phase"] | null;
  /** Archivos, no gramáticas. */
  done: number;
  total: number;
  path: string | null;
  restarts: number;
  /** Lo que ha roto a un worker y se está saltando. */
  avoided: { path: string; reason: FailReason }[];
}

export interface Supervisor {
  /** Solo hay un trabajo a la vez: empezar otro cancela el anterior. */
  open(input: ProjectInput): Promise<OpenOutcome>;
  analyze(input: ProjectInput, overrides: Override[]): Promise<AnalyzeOutcome>;
  cancel(): void;
  progress(): Progress;
}

interface Job {
  input: ProjectInput;
  /** `null`: es un inventario. */
  overrides: Override[] | null;
  id: string;
  progress: Progress;
  /** El último aviso del intento en curso. */
  last: ProgressEvent | null;
  grammars: Set<GrammarId>;
  retries: Map<string, number>;
  /** Ya se ha saltado una gramática colgada sin saber si el runtime arranca. */
  blindSkip: boolean;
  watchdog: unknown;
  resolve: (outcome: OpenOutcome & AnalyzeOutcome) => void;
}

interface Handle {
  worker: WorkerLike;
  ready: boolean;
}

const idle: Progress = { phase: null, done: 0, total: 0, path: null, restarts: 0, avoided: [] };

export function createSupervisor(options: {
  createWorker: () => WorkerLike;
  clock: Clock;
  limits?: Partial<Limits>;
}): Supervisor {
  const { createWorker, clock } = options;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  /** Cada entrada tiene un número, para que el worker sepa si ya la tiene abierta. */
  const serials = new WeakMap<ProjectInput, number>();
  let inputs = 0;
  let attempts = 0;
  let handle: Handle | undefined;
  let job: Job | undefined;
  let last = idle;
  /** Algún archivo se ha llegado a analizar: el runtime arranca. */
  let runtimeWorks = false;

  function drop() {
    if (!handle) return;
    const { worker } = handle;
    handle = undefined;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  }

  function spawn(): Handle | undefined {
    let worker: WorkerLike;
    try {
      worker = createWorker();
    } catch {
      return undefined;
    }
    const created: Handle = { worker, ready: false };
    worker.onmessage = ({ data }) => {
      if (handle === created) receive(created, data);
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      if (handle === created) broken(created);
    };
    worker.onmessageerror = () => {
      if (handle === created) broken(created);
    };
    handle = created;
    return created;
  }

  function finish(outcome: AnalyzeOutcome | OpenOutcome) {
    const current = job;
    if (!current) return;
    job = undefined;
    clock.clearTimeout(current.watchdog);
    last = current.progress;
    current.resolve(outcome as OpenOutcome & AnalyzeOutcome);
  }

  function fail(code: ClientErrorCode, params: JobError["params"] = {}) {
    // Un worker que ha fallado no se reutiliza.
    drop();
    finish({ status: "failed", error: { code, params } });
  }

  function watch(current: Job, ms: number, expired: () => void) {
    clock.clearTimeout(current.watchdog);
    current.watchdog = clock.setTimeout(() => {
      if (job === current) expired();
    }, ms);
  }

  function send(target: Handle, current: Job) {
    attempts += 1;
    current.id = `${serials.get(current.input)}:${attempts}`;
    current.last = null;
    watch(current, limits.openTimeMs, () => fail("internal"));
    const { input, overrides, id: jobId } = current;
    target.worker.postMessage(
      overrides === null
        ? { type: "inventory", jobId, input }
        : {
            type: "analyze",
            jobId,
            input,
            overrides,
            avoid: { files: current.progress.avoided, grammars: [...current.grammars] },
          },
    );
  }

  /** Arranca un worker para el trabajo, o usa el que ya hay. */
  function start(current: Job) {
    if (handle?.ready) return send(handle, current);
    if (!handle && !spawn()) return fail("worker-start");
    watch(current, limits.bootTimeMs, () => fail("worker-start"));
  }

  /** Otro worker y el análisis desde el principio, con lo que haya que saltar. */
  function restart(current: Job) {
    drop();
    if (current.progress.restarts >= limits.maxRestarts) return fail("too-many-restarts");
    current.progress = {
      ...current.progress,
      restarts: current.progress.restarts + 1,
      phase: null,
      done: 0,
      path: null,
    };
    start(current);
  }

  function avoid(current: Job, path: string, reason: FailReason) {
    const { avoided } = current.progress;
    current.progress = { ...current.progress, avoided: [...avoided, { path, reason }] };
  }

  /** El worker ha muerto sin que se sepa que sea culpa de un archivo concreto. */
  function died(current: Job) {
    const at = current.last;
    if (at?.phase === "parse" && at.path !== null) {
      avoid(current, at.path, "crashed");
      return restart(current);
    }
    const key = (at?.phase === "load" ? at.grammar : at?.path) ?? "";
    const tries = (current.retries.get(key) ?? 0) + 1;
    current.retries.set(key, tries);
    if (tries > limits.maxRetries) {
      if (at?.phase === "load" && at.grammar) current.grammars.add(at.grammar);
      else if (at?.path) avoid(current, at.path, "crashed");
    }
    restart(current);
  }

  function stalled(current: Job) {
    const at = current.last;
    if (at?.phase === "read" && at.path !== null) {
      avoid(current, at.path, "read-error");
    } else if (at?.phase === "parse" && at.path !== null) {
      avoid(current, at.path, "timeout");
    } else if (at?.phase === "load" && at.grammar) {
      // Sin prueba de que el runtime arranca, puede ser él: se prueba con otra gramática, una vez.
      if (!runtimeWorks) {
        if (current.blindSkip || at.total < 2) return fail("load-timeout");
        current.blindSkip = true;
      }
      current.grammars.add(at.grammar);
    } else {
      return fail("internal");
    }
    restart(current);
  }

  /** `error`, `messageerror` o un worker que no llega a arrancar. */
  function broken(source: Handle) {
    const current = job;
    if (!current) return drop();
    if (!source.ready) return fail("worker-start");
    if (current.overrides === null) return fail("internal");
    died(current);
  }

  function track(current: Job, event: ProgressEvent) {
    current.last = event;
    const counts = event.phase === "read" || event.phase === "parse";
    if (event.phase === "parse") runtimeWorks = true;
    current.progress = {
      ...current.progress,
      phase: event.phase,
      path: event.path,
      ...(counts && { done: event.done, total: event.total }),
      ...(event.phase === "link" && { done: current.progress.total }),
    };
    const ms = {
      read: limits.readTimeMs,
      parse: limits.parseTimeMs,
      load: limits.loadTimeMs,
      link: limits.stepTimeMs,
      generate: limits.stepTimeMs,
    }[event.phase];
    watch(current, ms, () => stalled(current));
  }

  function receive(source: Handle, event: EngineEvent) {
    if (event.type === "ready") {
      if (source.ready) return;
      source.ready = true;
      if (job) send(source, job);
      return;
    }
    const current = job;
    if (!current || event.jobId !== current.id) return;

    switch (event.type) {
      case "progress":
        track(current, event);
        break;
      case "result":
        if (event.payload.kind === "inventory" && current.overrides === null) {
          finish({ status: "done", inventory: event.payload.inventory });
        } else if (event.payload.kind === "project") {
          const { restarts } = current.progress;
          finish({ status: "done", project: event.payload.project, restarts });
        }
        break;
      case "failure":
        fail(event.code, event.params);
        break;
      case "crashed":
        if (event.path === null) died(current);
        else {
          avoid(current, event.path, "crashed");
          restart(current);
        }
        break;
    }
  }

  function cancel() {
    if (!job) return;
    drop();
    finish({ status: "cancelled" });
    // Otro worker, ya, para que el siguiente trabajo no espere.
    spawn();
  }

  function run(input: ProjectInput, overrides: Override[] | null) {
    cancel();
    if (!serials.has(input)) {
      inputs += 1;
      serials.set(input, inputs);
    }
    return new Promise<OpenOutcome & AnalyzeOutcome>((resolve) => {
      const current: Job = {
        input,
        overrides,
        id: "",
        progress: idle,
        last: null,
        grammars: new Set(),
        retries: new Map(),
        blindSkip: false,
        watchdog: undefined,
        resolve,
      };
      job = current;
      start(current);
    });
  }

  return {
    open: (input) => run(input, null),
    analyze: run,
    cancel,
    progress: () => job?.progress ?? last,
  };
}
