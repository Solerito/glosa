/** Lo que hace el worker con cada mensaje, separado de `self` para poder probarlo. */
import {
  analyzeProject,
  buildDiagram,
  type CodeParser,
  cyclesOf,
  type EngineEvent,
  type EngineRequest,
  exportProject,
  type Highlighter,
  languageAdapters,
  layoutDiagram,
  type OpenedInput,
  openInput,
  type ProjectInput,
  RuntimeCrashedError,
  readStoredProject,
} from "@glosa/engine";
import type { FolderFile } from "../input/sources";
import {
  createModelAssembler,
  type DiagramJob,
  type WebEvent,
  type WebRequest,
} from "./diagram-model";
import { createReadAhead } from "./read-ahead";
import type { ExportRequest, HighlightRequest } from "./supervisor";

type FilesInput = Extract<ProjectInput, { kind: "files" }>;
type BinarySource = FilesInput["files"][number]["data"];

/** Con más, el resto del archivo se queda sin tonos. */
const MAX_TOKENS = 100_000;
const HIGHLIGHT_TIME_MS = 2000;

export interface HandlerContext {
  highlighter?: Highlighter;
  parser: CodeParser;
  /** `transfer`: lo que se entrega sin copiarlo. */
  post: (event: EngineEvent, transfer?: ArrayBuffer[]) => void;
  now: () => number;
  hash: (bytes: Uint8Array) => Promise<string>;
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * La primera parte del `jobId` identifica la entrada: con la misma no se repite el inventario. El
 * resto distingue cada intento.
 */
const inputKey = (jobId: string) => jobId.split(":")[0];

const UNREADABLE = { size: 0, arrayBuffer: () => Promise.reject(new Error("unreadable")) };

/**
 * WebKit compara la fecha del archivo al segundo, y la calcula restando dos relojes: si cae en un
 * segundo exacto, como al descomprimir un zip, cada lectura falla a suertes con `NotFoundError`. Se
 * vuelve a leer; `gaveUp` avisa de que ni así.
 *
 * En 20 000 lecturas de un archivo así con el WebKit de Playwright falló el 39 %, con rachas de 13
 * como mucho, a un milisegundo por fallo. Las 40 dejan margen y, si el archivo ya no está, se
 * rinden enseguida. Si se rinden varios seguidos, es que seguramente faltan de verdad: los demás se
 * leen 14 veces, una más que la peor racha, para gastar menos del tiempo del análisis sin dar por
 * perdido uno que sí está. Un acierto devuelve las 40.
 */
const READ_TRIES = 40;
const LATE_TRIES = 14;
const GIVE_UPS = 3;
function createRetry() {
  let lost = 0;
  return (source: BinarySource, gaveUp?: () => void): BinarySource => ({
    size: source.size,
    async arrayBuffer() {
      for (let left = lost < GIVE_UPS ? READ_TRIES : LATE_TRIES; ; left -= 1) {
        try {
          const bytes = await source.arrayBuffer();
          lost = 0;
          return bytes;
        } catch (error) {
          const gone = (error as { name?: string } | null)?.name === "NotFoundError";
          if (gone && left > 1) continue;
          if (gone) lost += 1;
          gaveUp?.();
          throw error;
        }
      }
    },
  });
}

/**
 * Las fuentes de una carpeta, como las lee el motor: lo que la página marcó como ilegible falla y
 * queda anotado, y el resto se puede pedir por adelantado.
 */
function prepare(input: FilesInput, wrap: (source: BinarySource) => BinarySource) {
  const files = input.files.map(({ path, data, unreadable }: FolderFile) => ({
    path,
    data: wrap(unreadable ? UNREADABLE : data),
  }));
  return { ...input, files };
}

export function createHandler({ parser, highlighter, post, now, hash }: HandlerContext) {
  const ahead = createReadAhead();
  let opened:
    | { key: string | undefined; project: OpenedInput; sources: Map<string, BinarySource> }
    | undefined;

  const assembler = createModelAssembler();
  /** Por el mismo canal salen además los grafos, que no están en el protocolo del motor. */
  const postWeb = post as (event: WebEvent) => void;

  /** Síncrono, como colocar. Las partes del modelo llegan antes, en orden. */
  function diagram(job: DiagramJob) {
    if (job.type === "diagram-forget") return assembler.clear();
    if (job.type !== "diagram") return assembler.add(job);
    const { jobId, request, cycles } = job;
    const model = assembler.model();
    postWeb({
      type: "diagram",
      jobId,
      graph: buildDiagram(model, request),
      cycles: cycles && request.kind === "dependencies" ? cyclesOf(model, request.tests) : [],
    });
  }

  async function open(jobId: string, input: ProjectInput) {
    const key = inputKey(jobId);
    if (opened && opened.key === key) return opened;
    opened = undefined;
    /** El zip no se ha podido leer: el motor no lo distingue de uno dañado. */
    let unread = false;
    const retried = createRetry();
    const source =
      input.kind === "files"
        ? prepare(input, (data) => ahead.wrap(retried(data)))
        : { ...input, data: retried(input.data, () => (unread = true)) };
    const result = await openInput(source, languageAdapters);
    if (!result.ok) {
      if (unread) postWeb({ type: "failure", jobId, code: "file-unreadable", params: {} });
      else post({ type: "failure", jobId, code: result.code, params: result.params });
      return null;
    }
    const files = source.kind === "files" ? source.files : [];
    const sources = new Map(files.map(({ path, data }) => [path, data]));
    opened = { key, project: result.project, sources };
    return opened;
  }

  /** Lo que el motor va a pedir, en su orden. Si la selección no vale, lo dirá él. */
  function coming(
    { project, sources }: NonNullable<typeof opened>,
    { overrides, avoid }: Extract<EngineRequest, { type: "analyze" }>,
  ): BinarySource[] {
    const selection = sources.size > 0 ? project.select(overrides) : null;
    if (!selection?.ok) return [];
    const avoided = new Set(avoid.files.map(({ path }) => path));
    return selection.inventory.files.flatMap(({ path, decision }) =>
      decision.kind === "include" && !avoided.has(path) ? (sources.get(path) ?? []) : [],
    );
  }

  async function highlight({ jobId, path, language, source }: HighlightRequest) {
    const adapter = languageAdapters.find(({ id }) => id === language);
    const asked = adapter
      ? highlighter?.highlight({
          source,
          grammar: adapter.grammarFor(path),
          timeLimitMs: HIGHLIGHT_TIME_MS,
          signal: { aborted: false },
          now,
          maxTokens: MAX_TOKENS,
        })
      : undefined;
    // Un runtime roto se avisa igual que un archivo que lo rompe: hay que terminar el worker.
    const result = await asked?.catch((error: unknown) => {
      if (error instanceof RuntimeCrashedError) return { status: "crashed" as const };
      throw error;
    });
    if (result?.status === "done") {
      post({
        type: "result",
        jobId,
        payload: { kind: "highlight", path, tokens: result.tokens },
      });
    } else if (result?.status === "crashed") {
      post({ type: "crashed", jobId, path });
    } else {
      post({ type: "failure", jobId, code: "internal", params: {} });
    }
  }

  function pack({ jobId, model, options }: ExportRequest) {
    // El zip solo sale del modelo: las fuentes no viajan.
    const result = exportProject({ model, sources: [] }, options, ({ done, total }) =>
      post({
        type: "progress",
        jobId,
        phase: "generate",
        done,
        total,
        path: null,
        grammar: null,
      }),
    );
    if (!result.ok) return post({ type: "failure", jobId, code: "internal", params: {} });
    const { fileName, mimeType, bytes } = result;
    post({ type: "result", jobId, payload: { kind: "export", fileName, mimeType, bytes } }, [
      bytes.buffer as ArrayBuffer,
    ]);
  }

  /** Lo guardado llega sin comprobar. */
  function restore(jobId: string, stored: unknown) {
    const result = readStoredProject(stored);
    if (result.ok) {
      post({ type: "result", jobId, payload: { kind: "project", project: result.project } });
    } else {
      post({ type: "failure", jobId, code: `stored-${result.reason}`, params: {} });
    }
  }

  /** Síncrono y sin forma de cortarlo: si tarda, el supervisor termina el worker. */
  function lay({ jobId, graph }: Extract<EngineRequest, { type: "layout" }>) {
    post({
      type: "result",
      jobId,
      payload: { kind: "layout", layout: layoutDiagram(graph) },
    });
  }

  async function run(request: WebRequest): Promise<void> {
    if (
      request.type === "diagram" ||
      request.type === "diagram-part" ||
      request.type === "diagram-facts" ||
      request.type === "diagram-forget"
    ) {
      return diagram(request);
    }
    if (request.type === "layout") return lay(request);
    if (request.type === "highlight") return highlight(request as HighlightRequest);
    if (request.type === "open") return restore(request.jobId, request.stored);
    if (request.type === "export") return pack(request as ExportRequest);
    if (request.type !== "inventory" && request.type !== "analyze") return;
    const { jobId } = request;
    const current = await open(jobId, request.input);
    if (!current) return;
    const { project } = current;
    if (request.type === "inventory") {
      post({
        type: "result",
        jobId,
        payload: { kind: "inventory", inventory: project.inventory },
      });
      return;
    }
    ahead.plan(coming(current, request));
    const result = await analyzeProject({
      input: project,
      overrides: request.overrides,
      avoid: request.avoid,
      parser,
      hash,
      now,
      // Cancelar es terminar el worker.
      signal: { aborted: false },
      onProgress: (progress) => post({ type: "progress", jobId, ...progress }),
    }).finally(() => ahead.plan());
    if (result.status === "done") {
      post({ type: "result", jobId, payload: { kind: "project", project: result.project } });
    } else if (result.status === "failed") {
      post({ type: "failure", jobId, code: result.code, params: result.params });
    } else if (result.status === "crashed") {
      post({ type: "crashed", jobId, path: result.path });
    }
  }

  return (request: WebRequest): Promise<void> =>
    run(request).catch(() => {
      // Sin el mensaje de la excepción: podría llevar nombres o código.
      const jobId = "jobId" in request ? request.jobId : "diagram:part";
      post({ type: "failure", jobId, code: "internal", params: {} });
    });
}
