// Los mensajes con el worker. Cancelar es terminar el worker y crear otro.
import type { Inventory, ProjectInput } from "./model/input";
import type {
  DiagramGraph,
  DiagramLayout,
  DocDraft,
  ExportOptions,
  StoredProject,
} from "./model/output";
import type { FailReason, FilePath, GrammarId, SymbolId } from "./model/project";

/** Todos llevan `jobId`; se ignoran los de trabajos anteriores. */
export type EngineRequest =
  | { type: "inventory"; jobId: string; input: ProjectInput }
  /** Proyecto guardado, tras recargar. Llega sin comprobar: lo valida el worker. */
  | { type: "open"; jobId: string; stored: unknown }
  /** Lleva la entrada entera: si el worker murió, el nuevo no sabe nada. */
  | {
      type: "analyze";
      jobId: string;
      input: ProjectInput;
      overrides: { path: FilePath; include: boolean }[];
      /** Lo que rompió al worker anterior, para saltarlo. */
      avoid: { files: { path: FilePath; reason: FailReason }[]; grammars: GrammarId[] };
    }
  | { type: "highlight"; jobId: string; path: FilePath }
  | { type: "layout"; jobId: string; graph: DiagramGraph }
  | { type: "patch"; jobId: string; drafts: { symbolId: SymbolId; doc: DocDraft }[] }
  | { type: "export"; jobId: string; options: ExportOptions };

export type EngineEvent =
  | { type: "ready" }
  /** `path`: el archivo que lo ha roto; `null`, ya estaba muerto antes. */
  | { type: "crashed"; jobId: string; path: FilePath | null }
  | {
      type: "progress";
      jobId: string;
      phase: "read" | "load" | "parse" | "link" | "generate";
      done: number;
      total: number;
      path: FilePath | null;
      /** La gramática que se está cargando. */
      grammar: GrammarId | null;
    }
  | { type: "result"; jobId: string; payload: EngineResult }
  | {
      type: "failure";
      jobId: string;
      code: EngineErrorCode;
      params: Record<string, string | number>;
    };

export type EngineResult =
  | { kind: "inventory"; inventory: Inventory }
  /** Respuesta a `analyze` y a `open`. */
  | { kind: "project"; project: StoredProject }
  | { kind: "highlight"; path: FilePath; tokens: { start: number; end: number; name: string }[] }
  | { kind: "layout"; layout: DiagramLayout }
  | { kind: "patch"; text: string; rejected: SymbolId[] }
  | { kind: "export"; fileName: string; mimeType: string; bytes: Uint8Array };

export type EngineErrorCode =
  | "input-unreadable"
  | "input-too-large"
  | "too-many-entries"
  | "too-many-files"
  | "no-supported-files"
  | "runtime-unavailable"
  | "stored-version"
  | "stored-invalid"
  | "no-project"
  | "layout-timeout"
  | "internal";
