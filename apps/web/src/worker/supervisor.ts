/**
 * El lado del hilo principal: crea el worker, lo vigila y decide qué hacer cuando algo falla. Sin
 * React; el worker, el reloj y los temporizadores se inyectan.
 */
import type {
  DiagramGraph,
  DiagramLayout,
  DiagramRequest,
  EngineErrorCode,
  EngineEvent,
  EngineRequest,
  ExportOptions,
  FailReason,
  GrammarId,
  Inventory,
  ProjectInput,
  ProjectModel,
  StoredProject,
} from "@glosa/engine";
import { type Built, modelParts, type WebEvent, type WebRequest } from "./diagram-model";

export interface WorkerLike {
  onmessage: ((event: { data: EngineEvent }) => void) | null;
  onerror: ((event: { preventDefault?: () => void }) => void) | null;
  onmessageerror: (() => void) | null;
  postMessage(request: EngineRequest): void;
  terminate(): void;
}

/** El worker de colocar entiende además lo de los diagramas, que es de la web y no del motor. */
interface DrawerWorker extends Pick<WorkerLike, "onerror" | "onmessageerror" | "terminate"> {
  onmessage: ((event: { data: WebEvent }) => void) | null;
  postMessage(request: WebRequest): void;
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
  /** Los tonos de un archivo, con la carga de su gramática. */
  highlightTimeMs: number;
  /** Colocar un diagrama. */
  layoutTimeMs: number;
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
  highlightTimeMs: 5000,
  layoutTimeMs: 5000,
  maxRestarts: 5,
  maxRetries: 2,
};

export type ClientErrorCode =
  EngineErrorCode | "file-unreadable" | "worker-start" | "load-timeout" | "too-many-restarts";

export interface JobError {
  code: ClientErrorCode;
  params: Record<string, string | number>;
}

export type Failure = { status: "failed"; error: JobError };
export type Cancelled = { status: "cancelled" };
export type RestoreOutcome = { status: "done"; project: StoredProject } | Failure | Cancelled;
export type OpenOutcome = { status: "done"; inventory: Inventory } | Failure | Cancelled;
export type AnalyzeOutcome =
  { status: "done"; project: StoredProject; restarts: number } | Failure | Cancelled;

export interface Override {
  path: string;
  include: boolean;
}

/** El motor no lleva el texto en `highlight`: aquí viaja con él, y vale cualquier worker. */
export type HighlightRequest = Extract<EngineRequest, { type: "highlight" }> & {
  language: string;
  source: string;
};
export type HighlightJob = Pick<HighlightRequest, "path" | "language" | "source">;
export type HighlightOutcome =
  | {
      status: "done";
      tokens: Extract<EngineEvent, { type: "result" }>["payload"] extends infer Payload
        ? Payload extends { kind: "highlight"; tokens: infer Tokens }
          ? Tokens
          : never
        : never;
    }
  /** Este archivo se queda sin tonos. */
  | { status: "failed" }
  /** Ahora no se puede: se puede volver a pedir. */
  | { status: "skipped" };

export type LayoutOutcome =
  | { status: "done"; layout: DiagramLayout }
  | { status: "failed"; code: "layout-timeout" | "internal" }
  | Cancelled;

export type DiagramOutcome = ({ status: "done" } & Built) | { status: "failed" } | Cancelled;

type ProgressEvent = Extract<EngineEvent, { type: "progress" }>;

/**
 * El motor no lleva el proyecto en `export`: aquí viaja el modelo, sin las fuentes, y vale
 * cualquier worker.
 */
export type ExportRequest = Extract<EngineRequest, { type: "export" }> & { model: ProjectModel };
export type ExportCount = { done: number; total: number };
export type ExportOutcome =
  | { status: "done"; fileName: string; mimeType: string; bytes: Uint8Array }
  | { status: "failed" }
  | Cancelled;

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
  /** Comprueba en el worker un proyecto guardado. */
  restore(stored: unknown): Promise<RestoreOutcome>;
  cancel(): void;
  progress(): Progress;
  /** Uno cada vez, y nunca mientras hay un trabajo. */
  /** `wanted` deja de ser cierto cuando quien lo pidió ya no está. */
  highlight(request: HighlightJob, wanted?: () => boolean): Promise<HighlightOutcome>;
  /**
   * El zip, en el mismo worker: va antes que los tonos que esperan, y los que se piden mientras
   * tanto esperan a que acabe. Otro trabajo lo cancela.
   */
  exportDocs(
    model: ProjectModel,
    options: ExportOptions,
    onProgress: (count: ExportCount) => void,
  ): Promise<ExportOutcome>;
  /** Si el worker ya lo está haciendo, se termina y se crea otro. */
  cancelExport(): void;
  /**
   * En su propio worker: un diagrama lento no corta un análisis, una exportación ni los tonos.
   * Pedir otro cancela el anterior.
   */
  layout(graph: DiagramGraph): Promise<LayoutOutcome>;
  cancelLayout(): void;
  /**
   * El grafo de un proyecto grande, en el worker de colocar: en la página la bloquearía. El modelo
   * solo viaja la primera vez. Pedir otro cancela el anterior.
   */
  diagram(model: ProjectModel, request: DiagramRequest, cycles: boolean): Promise<DiagramOutcome>;
  cancelDiagram(): void;
  /** Suelta el modelo que se le haya mandado al worker, y la referencia que se guarda aquí. */
  forgetDiagram(): void;
  /** Deja su worker arrancado, para que sin red también se pueda colocar. */
  prepareLayout(): void;
}

interface Job {
  /** `null`: se abre un proyecto guardado, que va en `stored`. */
  input: ProjectInput | null;
  stored: unknown;
  /** `null`: es un inventario o un guardado. */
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
  /** Lo que ya ha coloreado: su gramática está cargada. */
  tinted: Set<string>;
}

/** La gramática depende del lenguaje y de la extensión. */
export const grammarKey = ({ language, path }: HighlightJob) =>
  `${language}:${path.slice(path.lastIndexOf("."))}`;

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

  interface Tint {
    request: HighlightJob;
    id: string;
    timer: unknown;
    wanted: () => boolean;
    resolve: (outcome: HighlightOutcome) => void;
  }
  const waiting: Tint[] = [];
  let tint: Tint | undefined;
  let tints = 0;

  interface Packing {
    request: ExportRequest;
    /** Ya lo tiene el worker. */
    sent: boolean;
    timer: unknown;
    onProgress: (count: ExportCount) => void;
    resolve: (outcome: ExportOutcome) => void;
  }
  let packing: Packing | undefined;
  let packs = 0;

  function endPacking(outcome: ExportOutcome) {
    const current = packing;
    if (!current) return;
    packing = undefined;
    clock.clearTimeout(current.timer);
    current.resolve(outcome);
  }

  function expectPacking(current: Packing, ms: number) {
    clock.clearTimeout(current.timer);
    current.timer = clock.setTimeout(() => {
      if (packing !== current) return;
      endPacking({ status: "failed" });
      drop();
      nextTask();
    }, ms);
  }

  function stopPacking() {
    if (!packing) return false;
    const { sent } = packing;
    endPacking({ status: "cancelled" });
    // Ocupado con el zip no atiende: se termina. Con unos tonos, no hace falta.
    if (sent) drop();
    return sent;
  }

  function sendPacking(current: Packing) {
    const target = handle ?? spawn();
    if (!target) {
      endPacking({ status: "failed" });
      return nextTask();
    }
    // Al estar listo vuelve a pasar por aquí.
    if (!target.ready) return;
    current.sent = true;
    expectPacking(current, limits.stepTimeMs);
    try {
      target.worker.postMessage(current.request);
    } catch {
      // Copiar un modelo enorme puede agotar la memoria.
      endPacking({ status: "failed" });
      nextTask();
    }
  }

  function packed(event: EngineEvent & { jobId: string }) {
    const current = packing;
    if (!current) return;
    if (event.type === "progress") {
      expectPacking(current, limits.stepTimeMs);
      current.onProgress({ done: event.done, total: event.total });
      return;
    }
    if (event.type === "result" && event.payload.kind === "export") {
      const { fileName, mimeType, bytes } = event.payload;
      endPacking({ status: "done", fileName, mimeType, bytes });
    } else if (event.type === "failure" || event.type === "crashed") {
      endPacking({ status: "failed" });
      // Puede haber sido la memoria: el siguiente empieza en uno limpio.
      drop();
    } else return;
    nextTask();
  }

  function settle(outcome: HighlightOutcome) {
    const current = tint;
    if (!current) return;
    tint = undefined;
    clock.clearTimeout(current.timer);
    current.resolve(outcome);
  }

  function skipAll() {
    for (const { resolve } of waiting.splice(0)) resolve({ status: "skipped" });
    settle({ status: "skipped" });
  }

  function nextTask() {
    // Lo que esperaban vistas que ya no están no se pide.
    while (!tint && waiting[0] && !waiting[0].wanted()) {
      waiting.shift()?.resolve({ status: "skipped" });
    }
    if (tint || job) return;
    if (packing) {
      if (!packing.sent) sendPacking(packing);
      return;
    }
    if (waiting.length === 0) return;
    const target = handle ?? spawn();
    if (!target) return skipAll();
    // Al estar listo vuelve a pasar por aquí.
    if (!target.ready) return;
    const current = waiting.shift() as Tint;
    tint = current;
    // La primera vez de cada gramática hay que descargarla y compilarla.
    const loading = target.tinted.has(grammarKey(current.request)) ? 0 : limits.loadTimeMs;
    current.timer = clock.setTimeout(() => {
      if (tint !== current) return;
      // Colgado en este archivo: se termina ese worker y siguen los demás en otro.
      settle({ status: "failed" });
      drop();
      nextTask();
    }, limits.highlightTimeMs + loading);
    const message: HighlightRequest = {
      type: "highlight",
      jobId: current.id,
      ...current.request,
    };
    target.worker.postMessage(message);
  }

  function highlighted(event: EngineEvent & { jobId: string }) {
    if (event.type === "result" && event.payload.kind === "highlight") {
      if (tint) handle?.tinted.add(grammarKey(tint.request));
      settle({ status: "done", tokens: event.payload.tokens });
    } else if (event.type === "failure" || event.type === "crashed") {
      settle({ status: "failed" });
      // Un runtime roto no sirve para el siguiente.
      if (event.type === "crashed") drop();
    } else return;
    nextTask();
  }

  function drop() {
    if (!handle) return;
    const { worker } = handle;
    handle = undefined;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
    settle({ status: "skipped" });
  }

  function spawn(): Handle | undefined {
    let worker: WorkerLike;
    try {
      worker = createWorker();
    } catch {
      return undefined;
    }
    const created: Handle = { worker, ready: false, tinted: new Set<string>() };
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
    current.id = `${current.input ? serials.get(current.input) : "saved"}:${attempts}`;
    current.last = null;
    watch(current, limits.openTimeMs, () => fail("internal"));
    const { input, overrides, id: jobId } = current;
    if (input === null) {
      return target.worker.postMessage({ type: "open", jobId, stored: current.stored });
    }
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
    if (!current) {
      settle({ status: "failed" });
      if (packing && (packing.sent || !source.ready)) endPacking({ status: "failed" });
      drop();
      // Sin haber arrancado, otro intento tampoco lo haría.
      if (source.ready) nextTask();
      else skipAll();
      return;
    }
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
      else nextTask();
      return;
    }
    if (packing?.sent && event.jobId === packing.request.jobId) return packed(event);
    if (tint && event.jobId === tint.id) return highlighted(event);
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

  interface Laying {
    graph: DiagramGraph;
    id: string;
    timer: unknown;
    resolve: (outcome: LayoutOutcome) => void;
  }
  /** `stale`: un diagrama que ya no se espera y que el worker sigue colocando. */
  let drawer:
    | {
        worker: DrawerWorker;
        ready: boolean;
        stale?: Laying;
        /** El modelo que ya tiene entero. */
        model?: ProjectModel;
        loading?: boolean;
        /** Cada envío del modelo lleva su número: soltarlo corta el que esté a medias. */
        loads: number;
        /** Grafos pedidos y sin contestar: hasta que acaba, no atiende otra cosa. */
        preparing: number;
      }
    | undefined;
  interface Building {
    model: ProjectModel;
    request: DiagramRequest;
    cycles: boolean;
    id: string;
    /** Ya se le ha pedido al worker. */
    sent: boolean;
    timer: unknown;
    resolve: (outcome: DiagramOutcome) => void;
  }
  let building: Building | undefined;
  let builds = 0;
  let laying: Laying | undefined;
  let layouts = 0;

  function endLayout(outcome: LayoutOutcome) {
    const current = laying;
    if (!current) return;
    laying = undefined;
    clock.clearTimeout(current.timer);
    current.resolve(outcome);
  }

  function dropDrawer() {
    if (!drawer) return;
    const { worker, stale } = drawer;
    clock.clearTimeout(stale?.timer);
    drawer = undefined;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
    // Con otro worker hay que volver a pedirlo.
    if (building) building.sent = false;
  }

  function endBuild(outcome: DiagramOutcome) {
    const current = building;
    if (!current) return;
    building = undefined;
    clock.clearTimeout(current.timer);
    current.resolve(outcome);
  }

  /** El diagrama que se espera sigue sin worker: se arranca otro. */
  function revive() {
    if (building && !drawer) {
      spawnDrawer();
      if (!drawer) endBuild({ status: "failed" });
    }
  }

  /** El modelo, a trozos y soltando el hilo entre uno y otro. */
  function load(target: NonNullable<typeof drawer>, model: ProjectModel) {
    target.loading = true;
    target.model = undefined;
    target.loads += 1;
    const mine = target.loads;
    const parts = modelParts(model);
    const step = () => {
      if (drawer !== target || target.loads !== mine) return;
      try {
        const next = parts.next();
        if (next.done) {
          target.loading = false;
          target.model = model;
          return sendBuild();
        }
        target.worker.postMessage(next.value);
      } catch {
        endBuild({ status: "failed" });
        dropDrawer();
        return;
      }
      clock.setTimeout(step, 0);
    };
    step();
  }

  function sendBuild() {
    const current = building;
    if (!current || current.sent || !drawer?.ready || drawer.loading) return;
    if (drawer.model !== current.model) return load(drawer, current.model);
    current.sent = true;
    const { id: jobId, request, cycles } = current;
    try {
      drawer.worker.postMessage({ type: "diagram", jobId, request, cycles });
      drawer.preparing += 1;
    } catch {
      endBuild({ status: "failed" });
    }
  }

  function failLayout(code: "layout-timeout" | "internal") {
    dropDrawer();
    endLayout({ status: "failed", code });
    revive();
  }

  function watchLayout(current: Laying, ms: number, code: "layout-timeout" | "internal") {
    clock.clearTimeout(current.timer);
    current.timer = clock.setTimeout(() => {
      // Si es el que ya no se esperaba, lo pendiente se vuelve a pedir en el worker nuevo.
      if (drawer?.stale === current) dropDrawer();
      else if (laying === current) failLayout(code);
      else return;
      // Colocando no atiende: otro, ya.
      if (code === "layout-timeout" && !drawer) spawnDrawer();
    }, ms);
  }

  /** Con el worker listo, lo que se espera ya lo tiene: se manda al pedirlo o al estar listo. */
  function sendLayout() {
    const current = laying;
    if (!current || !drawer?.ready) return;
    // Detrás de uno que ya no se espera, sus 5 s empiezan cuando aquel acabe. Detrás de un grafo,
    // también: mientras, solo se vigila que el worker no se haya quedado colgado.
    if (!drawer.stale) {
      const ms = drawer.preparing > 0 ? limits.stepTimeMs : limits.layoutTimeMs;
      watchLayout(current, ms, "layout-timeout");
    }
    try {
      drawer.worker.postMessage({ type: "layout", jobId: current.id, graph: current.graph });
    } catch {
      failLayout("internal");
    }
  }

  function spawnDrawer() {
    let worker: DrawerWorker;
    try {
      worker = createWorker() as DrawerWorker;
    } catch {
      return;
    }
    const created: NonNullable<typeof drawer> = { worker, ready: false, loads: 0, preparing: 0 };
    /** Ha acabado con un grafo: los 5 s de lo que se coloca empiezan ahora. */
    const prepared = () => {
      created.preparing -= 1;
      if (created.preparing > 0 || created.stale || !laying) return;
      watchLayout(laying, limits.layoutTimeMs, "layout-timeout");
    };
    worker.onmessage = ({ data }) => {
      // Este worker contesta además a lo de los diagramas.
      if (drawer !== created) return;
      if (data.type === "ready") {
        if (created.ready) return;
        created.ready = true;
        sendLayout();
        sendBuild();
      } else if (data.type === "diagram") {
        prepared();
        if (data.jobId !== building?.id) return;
        endBuild({ status: "done", graph: data.graph, cycles: data.cycles });
      } else if (data.type === "failure" && data.jobId === "diagram:part") {
        // Le falta un trozo del modelo: otro worker, y la próxima vez se manda entero.
        endBuild({ status: "failed" });
        dropDrawer();
        spawnDrawer();
        if (!drawer) endLayout({ status: "failed", code: "internal" });
      } else if (data.type === "failure" && data.jobId.startsWith("diagram:")) {
        prepared();
        if (data.jobId === building?.id) endBuild({ status: "failed" });
      } else if (data.type === "result" || data.type === "failure") {
        // Contestan en orden: con cualquier respuesta, el que ya no se esperaba ha terminado.
        clock.clearTimeout(created.stale?.timer);
        created.stale = undefined;
        if (!laying) return;
        if (data.jobId !== laying.id) {
          watchLayout(laying, limits.layoutTimeMs, "layout-timeout");
        } else if (data.type === "failure") {
          failLayout("internal");
        } else if (data.payload.kind === "layout") {
          endLayout({ status: "done", layout: data.payload.layout });
        }
      }
    };
    const dead = () => {
      if (drawer !== created) return;
      // Puede haber sido la memoria: no se vuelve a intentar solo.
      endBuild({ status: "failed" });
      failLayout("internal");
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      dead();
    };
    worker.onmessageerror = dead;
    drawer = created;
  }

  /**
   * Colocar es síncrono y solo se corta terminando el worker, y sin red el siguiente puede no
   * arrancar. Por eso se le deja acabar con el plazo que ya tenía.
   */
  function cancelLayout() {
    const current = laying;
    if (!current) return;
    const busy = drawer?.ready ? drawer : undefined;
    if (busy && !busy.stale) busy.stale = current;
    else {
      clock.clearTimeout(current.timer);
      // Con dos que nadie quiere por delante, ya no va a acabar pronto.
      if (busy) {
        dropDrawer();
        spawnDrawer();
      }
    }
    laying = undefined;
    current.resolve({ status: "cancelled" });
  }

  function cancel() {
    if (!job) return;
    drop();
    finish({ status: "cancelled" });
    // Otro worker, ya, para que el siguiente trabajo no espere.
    spawn();
  }

  function run(input: ProjectInput | null, overrides: Override[] | null, stored?: unknown) {
    cancel();
    stopPacking();
    // Un worker ocupado con unos tonos podría no llegar a atender el trabajo.
    if (tint) drop();
    skipAll();
    if (input && !serials.has(input)) {
      inputs += 1;
      serials.set(input, inputs);
    }
    return new Promise<OpenOutcome & AnalyzeOutcome>((resolve) => {
      const current: Job = {
        input,
        stored,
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
    analyze: (input, overrides) => run(input, overrides),
    restore: (stored) => run(null, null, stored),
    cancel,
    progress: () => job?.progress ?? last,
    layout(graph) {
      cancelLayout();
      return new Promise((resolve) => {
        layouts += 1;
        const id = `layout:${layouts}`;
        const current: Laying = { graph, id, timer: undefined, resolve };
        laying = current;
        watchLayout(current, limits.bootTimeMs, "internal");
        if (!drawer) spawnDrawer();
        if (!drawer) failLayout("internal");
        else sendLayout();
      });
    },
    cancelLayout,
    diagram(model, request, cycles) {
      endBuild({ status: "cancelled" });
      return new Promise((resolve) => {
        builds += 1;
        const id = `diagram:${builds}`;
        const current: Building = {
          model,
          request,
          cycles,
          id,
          sent: false,
          timer: undefined,
          resolve,
        };
        building = current;
        current.timer = clock.setTimeout(() => {
          if (building !== current) return;
          endBuild({ status: "failed" });
          dropDrawer();
          spawnDrawer();
        }, limits.bootTimeMs + limits.stepTimeMs);
        if (!drawer) spawnDrawer();
        if (!drawer) endBuild({ status: "failed" });
        else sendBuild();
      });
    },
    cancelDiagram: () => endBuild({ status: "cancelled" }),
    forgetDiagram() {
      endBuild({ status: "cancelled" });
      if (!drawer || !(drawer.model || drawer.loading)) return;
      drawer.model = undefined;
      drawer.loading = false;
      drawer.loads += 1;
      try {
        drawer.worker.postMessage({ type: "diagram-forget" });
      } catch {
        dropDrawer();
      }
    },
    prepareLayout() {
      if (!drawer) spawnDrawer();
    },
    exportDocs(model, options, onProgress) {
      if (job) return Promise.resolve({ status: "cancelled" });
      stopPacking();
      return new Promise((resolve) => {
        packs += 1;
        const current: Packing = {
          request: { type: "export", jobId: `export:${packs}`, options, model },
          sent: false,
          timer: undefined,
          onProgress,
          resolve,
        };
        packing = current;
        // Lo que puede tardar en arrancar el worker o en acabar los tonos que esté haciendo.
        expectPacking(current, limits.bootTimeMs + limits.highlightTimeMs + limits.loadTimeMs);
        nextTask();
      });
    },
    cancelExport() {
      // Otro worker, ya, para que lo siguiente no espere.
      if (stopPacking()) spawn();
      nextTask();
    },
    highlight(request, wanted = () => true) {
      if (job) return Promise.resolve({ status: "skipped" });
      return new Promise((resolve) => {
        tints += 1;
        waiting.push({ request, id: `highlight:${tints}`, timer: undefined, wanted, resolve });
        nextTask();
      });
    },
  };
}
