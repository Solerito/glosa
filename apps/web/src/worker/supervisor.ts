/**
 * El lado del hilo principal: crea el worker, lo vigila y decide qué hacer cuando algo falla.
 * Sin React; el worker, el reloj y los temporizadores se inyectan.
 */
import { grammarFor, type InputFile } from "./files";
import { DEFAULT_LIMITS, type Limits } from "./limits";
import type { WorkerEvent, WorkerRequest } from "./protocol";
import { buildReport, type Entry, type FatalCode, type JobReport, type SkipReason } from "./report";

export interface WorkerLike {
  onmessage: ((event: { data: WorkerEvent }) => void) | null;
  onerror: ((event: { preventDefault?: () => void }) => void) | null;
  onmessageerror: (() => void) | null;
  postMessage(request: WorkerRequest): void;
  terminate(): void;
}

export interface Clock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SupervisorOptions {
  createWorker: () => WorkerLike;
  clock: Clock;
  limits?: Partial<Limits>;
}

export interface Progress {
  done: number;
  total: number;
  elapsedMs: number;
  restarts: number;
}

export interface Supervisor {
  /** Solo hay un trabajo a la vez: empezar otro cancela el anterior. */
  analyze(files: readonly InputFile[]): Promise<JobReport>;
  cancel(): void;
  progress(): Progress;
  /** Se resuelve con `true` cuando hay un worker arrancado. */
  whenReady(): Promise<boolean>;
  dispose(): void;
}

interface Handle {
  worker: WorkerLike;
  ready: boolean;
  createdAt: number;
  waiting: ((ready: boolean) => void)[];
}

interface Job {
  id: string;
  entries: Entry[];
  done: number;
  startedAt: number;
  restarts: number;
  /** Intentos gastados: por archivo (su posición) o, al cargar, por gramática (su nombre). */
  retries: Map<number | string, number>;
  /** Ya se ha saltado una gramática colgada sin saber si el runtime arranca. */
  blindSkip: boolean;
  workerStartMs: number | null;
  loadMs: JobReport["loadMs"];
  /** El archivo en curso y si ya corre su tiempo. */
  current: { index: number; phase: "loading" | "reading" | "parsing" } | undefined;
  watchdog: unknown;
  totalTimer: unknown;
  resolve: (report: JobReport) => void;
}

export function createSupervisor(options: SupervisorOptions): Supervisor {
  const { createWorker, clock } = options;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  let handle: Handle | undefined;
  let job: Job | undefined;
  let last: Progress = { done: 0, total: 0, elapsedMs: 0, restarts: 0 };
  let jobs = 0;
  /**
   * Alguna gramática cargada o algún archivo devuelto. No se olvida al cambiar de worker: el
   * siguiente pide los mismos archivos al mismo origen, así que la prueba sigue valiendo.
   */
  let runtimeWorks = false;

  function drop() {
    if (!handle) return;
    const { worker, waiting } = handle;
    handle = undefined;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
    for (const resolve of waiting) resolve(false);
  }

  function spawn(): Handle | undefined {
    let worker: WorkerLike;
    try {
      worker = createWorker();
    } catch {
      return undefined;
    }
    const created: Handle = { worker, ready: false, createdAt: clock.now(), waiting: [] };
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

  function settle(current: Job, index: number, reason: SkipReason) {
    const entry = current.entries[index];
    if (!entry || entry.outcome) return;
    entry.outcome = { status: "skipped", reason };
    current.done += 1;
  }

  function snapshot(current: Job): Progress {
    return {
      done: current.done,
      total: current.entries.length,
      elapsedMs: clock.now() - current.startedAt,
      restarts: current.restarts,
    };
  }

  function finish(status: JobReport["status"], error: FatalCode | null, truncated = false) {
    const current = job;
    if (!current) return;
    job = undefined;
    clock.clearTimeout(current.watchdog);
    clock.clearTimeout(current.totalTimer);
    last = snapshot(current);
    current.resolve(
      buildReport(current.entries, {
        status,
        error,
        truncated,
        totalMs: last.elapsedMs,
        workerStartMs: current.workerStartMs,
        loadMs: current.loadMs,
        restarts: current.restarts,
      }),
    );
  }

  function fail(code: FatalCode) {
    drop();
    finish("failed", code);
  }

  function watch(current: Job, ms: number, expired: () => void) {
    clock.clearTimeout(current.watchdog);
    current.watchdog = clock.setTimeout(() => {
      if (job === current) expired();
    }, ms);
  }

  /** Manda al worker listo todo lo que queda, o cierra el trabajo si no queda nada. */
  function send(target: Handle, current: Job) {
    const files = current.entries.flatMap(({ input, grammar, outcome }, index) =>
      grammar && !outcome ? [{ index, grammar, file: input.file }] : [],
    );
    if (files.length === 0) return finish("done", null);
    watch(current, limits.loadTimeMs, stalledLoad);
    target.worker.postMessage({
      type: "analyze",
      jobId: current.id,
      files,
      fileTimeMs: limits.fileTimeMs,
    });
  }

  /** Arranca un worker para el trabajo, o usa el que ya hay. */
  function start(current: Job) {
    if (handle?.ready) return send(handle, current);
    const target = handle ?? spawn();
    if (!target) return fail("worker-start");
    watch(current, limits.bootTimeMs, () => fail("worker-start"));
  }

  function restart(current: Job) {
    drop();
    current.restarts += 1;
    current.current = undefined;
    // Sin nada pendiente no hace falta otro worker.
    if (current.entries.every((entry) => !entry.grammar || entry.outcome)) {
      return finish("done", null);
    }
    start(current);
  }

  /**
   * Otro worker y lo mismo, con tope para que no haya bucle. Si ha muerto cargando, el tope es de
   * la gramática: con uno por archivo se repetiría con cada archivo de ese lenguaje.
   */
  function retry(current: Job, index: number, reason: SkipReason) {
    const loading = current.current?.phase === "loading";
    const grammar = loading ? current.entries[index]?.grammar : undefined;
    const key = grammar ?? index;
    const tries = (current.retries.get(key) ?? 0) + 1;
    current.retries.set(key, tries);
    if (tries > limits.maxRetries) {
      if (grammar) skipGrammar(current, grammar);
      else settle(current, index, reason);
    }
    restart(current);
  }

  function skipAndRestart(current: Job, index: number, reason: SkipReason) {
    settle(current, index, reason);
    restart(current);
  }

  function stalledLoad() {
    const current = job;
    if (!current) return;
    const stalled = current.current && current.entries[current.current.index]?.grammar;
    if (!stalled) return fail("load-timeout");
    // Sin prueba de que el runtime arranca, puede ser él: se prueba con otra gramática, una vez.
    if (!runtimeWorks) {
      const another = current.entries.some(
        ({ grammar, outcome }) => grammar && grammar !== stalled && !outcome,
      );
      if (current.blindSkip || !another) return fail("load-timeout");
      current.blindSkip = true;
    }
    skipGrammar(current, stalled);
    restart(current);
  }

  function skipGrammar(current: Job, grammar: string) {
    current.entries.forEach((entry, index) => {
      if (entry.grammar === grammar) settle(current, index, "grammar-failed");
    });
  }

  /** `error`, `messageerror` o un worker que no llega a arrancar. */
  function broken(source: Handle) {
    const current = job;
    if (!current) return drop();
    if (!source.ready) return fail("worker-start");
    const at = current.current;
    if (at?.phase === "parsing") return skipAndRestart(current, at.index, "worker-error");
    const index =
      at?.index ?? current.entries.findIndex((entry) => entry.grammar && !entry.outcome);
    retry(current, index, "worker-error");
  }

  function receive(source: Handle, event: WorkerEvent) {
    if (event.type === "ready") {
      if (source.ready) return;
      source.ready = true;
      for (const resolve of source.waiting.splice(0)) resolve(true);
      if (job) {
        job.workerStartMs ??= clock.now() - source.createdAt;
        send(source, job);
      }
      return;
    }
    const current = job;
    if (!current || event.jobId !== current.id) return;

    switch (event.type) {
      case "loading":
        current.current = { index: event.index, phase: "loading" };
        watch(current, limits.loadTimeMs, stalledLoad);
        break;
      case "loaded":
        runtimeWorks = true;
        current.loadMs[event.grammar] = event.ms;
        break;
      case "grammar-failed":
        skipGrammar(current, event.grammar);
        current.current = undefined;
        break;
      case "reading":
        current.current = { index: event.index, phase: "reading" };
        watch(current, limits.readTimeMs, () => skipAndRestart(current, event.index, "read-error"));
        break;
      case "parsing":
        current.current = { index: event.index, phase: "parsing" };
        watch(current, limits.fileTimeMs + limits.watchdogMarginMs, () =>
          skipAndRestart(current, event.index, "timeout"),
        );
        break;
      case "file": {
        runtimeWorks = true;
        const entry = current.entries[event.index];
        if (!entry || entry.outcome) break;
        entry.outcome =
          event.result.status === "parsed"
            ? event.result
            : { status: "skipped", reason: event.result.status };
        current.done += 1;
        current.current = undefined;
        watch(current, limits.loadTimeMs, stalledLoad);
        break;
      }
      case "crashed":
        skipAndRestart(current, event.index, "crashed");
        break;
      case "runtime-crashed":
        retry(current, event.index, "runtime-crashed");
        break;
      case "runtime-load-failed":
        fail("runtime-load");
        break;
      case "done":
        current.entries.forEach((_, index) => {
          settle(current, index, "failed");
        });
        finish("done", null);
        break;
    }
  }

  function cancel() {
    if (!job) return;
    drop();
    finish("cancelled", null);
    // Otro worker, ya, para que el siguiente análisis no espere.
    spawn();
  }

  function plan(files: readonly InputFile[]): Entry[] {
    let accepted = 0;
    return files.map((input) => {
      const grammar = grammarFor(input.path);
      let reason: SkipReason | undefined;
      if (!grammar) reason = "unsupported";
      else if (input.size > limits.maxFileBytes) reason = "too-large";
      else if (accepted >= limits.maxFiles) reason = "too-many-files";
      else accepted += 1;
      return { input, grammar, outcome: reason && { status: "skipped", reason } };
    });
  }

  return {
    analyze(files) {
      cancel();
      return new Promise((resolve) => {
        const entries = plan(files);
        jobs += 1;
        const current: Job = {
          id: `job-${jobs}`,
          entries,
          done: entries.filter((entry) => entry.outcome).length,
          startedAt: clock.now(),
          restarts: 0,
          retries: new Map(),
          blindSkip: false,
          workerStartMs: null,
          loadMs: {},
          current: undefined,
          watchdog: undefined,
          totalTimer: undefined,
          resolve,
        };
        job = current;
        if (current.done === entries.length) return finish("done", null);
        current.totalTimer = clock.setTimeout(() => {
          if (job !== current) return;
          current.entries.forEach((_, index) => {
            settle(current, index, "total-time");
          });
          drop();
          finish("done", null, true);
        }, limits.totalTimeMs);
        start(current);
      });
    },
    cancel,
    progress: () => (job ? snapshot(job) : last),
    whenReady() {
      if (!handle) return Promise.resolve(false);
      if (handle.ready) return Promise.resolve(true);
      const { waiting } = handle;
      return new Promise((resolve) => waiting.push(resolve));
    },
    dispose() {
      drop();
      finish("cancelled", null);
    },
  };
}
