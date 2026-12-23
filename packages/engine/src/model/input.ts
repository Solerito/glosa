// Lo que entra en el motor y el inventario que se enseña antes de analizar.
import type {
  Diagnostic,
  FilePath,
  FileRole,
  LanguageId,
  ProjectOrigin,
  SkipReason,
} from "./project";

/** Un `Blob` sirve tal cual. */
export interface BinarySource {
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type ProjectInput =
  | { kind: "zip"; origin: ProjectOrigin; data: BinarySource }
  | {
      kind: "files";
      origin: ProjectOrigin;
      files: { path: string; data: BinarySource }[];
      omittedFolders: OmittedFolder[];
    };

export interface OmittedFolder {
  path: FilePath;
  reason: SkipReason;
}

export interface Inventory {
  name: string;
  origin: ProjectOrigin;
  files: InventoryFile[];
  omittedFolders: OmittedFolder[];
  diagnostics: Diagnostic[];
}

export interface InventoryFile {
  path: FilePath;
  size: number;
  role: FileRole;
  language: LanguageId | null;
  isTest: boolean;
  /** `locked`: no se puede incluir a mano, por ejemplo un binario. */
  decision: { kind: "include" } | { kind: "skip"; reason: SkipReason; locked: boolean };
}
