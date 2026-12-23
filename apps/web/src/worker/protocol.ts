/**
 * Mensajes entre el supervisor y el worker, locales a la web. El protocolo definitivo, con
 * `EngineRequest` y `EngineEvent` en el motor, se cierra en la tarea 1.1.
 *
 * El worker no recibe rutas: cada archivo va por su posición (`index`).
 */
import type { GrammarName } from "./files";

export interface QueuedFile {
  index: number;
  grammar: GrammarName;
  file: Blob;
}

export interface WorkerRequest {
  type: "analyze";
  jobId: string;
  files: QueuedFile[];
  fileTimeMs: number;
}

export type FileResult =
  | {
      status: "parsed";
      readMs: number;
      parseMs: number;
      walkMs: number;
      nodes: number;
      /** Nodos `ERROR` o ausentes. */
      errorNodes: number;
    }
  | { status: "timeout" }
  | { status: "read-error" }
  | { status: "failed" };

export type WorkerEvent =
  | { type: "ready" }
  /** Empieza a cargar una gramática, y con la primera, el runtime. */
  | { type: "loading"; jobId: string; index: number; grammar: GrammarName }
  | { type: "loaded"; jobId: string; grammar: GrammarName; ms: number }
  | { type: "grammar-failed"; jobId: string; grammar: GrammarName }
  | { type: "reading"; jobId: string; index: number }
  /** A partir de aquí corre el tiempo del archivo. */
  | { type: "parsing"; jobId: string; index: number }
  | { type: "file"; jobId: string; index: number; result: FileResult }
  /** Este archivo ha roto el runtime: no se reintenta. */
  | { type: "crashed"; jobId: string; index: number }
  /** El runtime ya estaba muerto: este archivo no se ha analizado. */
  | { type: "runtime-crashed"; jobId: string; index: number }
  | { type: "runtime-load-failed"; jobId: string }
  | { type: "done"; jobId: string };
