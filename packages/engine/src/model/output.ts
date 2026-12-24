// Lo que sale del motor además del modelo.
import type { Confidence, FilePath, ModuleId, ProjectModel, SymbolId, SymbolKind } from "./project";

/** Un proyecto guardado: el modelo y el texto de sus archivos, unidos por ruta. */
export interface StoredProject {
  model: ProjectModel;
  sources: [FilePath, string][];
}

/** El texto de los archivos, aparte del modelo. */
export type SourceStore = ReadonlyMap<FilePath, string>;

/** El comentario que falta, antes de darle el formato del lenguaje. */
export interface DocDraft {
  summary: string;
  params: { name: string; text: string }[];
  returns: string | null;
  throws: { type: string; text: string }[];
}
export interface DocInsertion {
  offset: number;
  text: string;
}

export interface DiagramGraph {
  kind: "dependencies" | "classes" | "calls" | "entities" | "architecture";
  nodes: {
    id: string;
    label: string;
    rows: string[];
    groupId: string | null;
    ref: ModuleId | SymbolId | null;
    weight: number;
    /** Qué es: el `kind` de su símbolo o una de las otras. */
    type: SymbolKind | "module" | "package" | "folder" | "part" | "service" | "entity";
    /** El archivo o la carpeta donde está; `null` si no está en ninguno. */
    path: FilePath | null;
  }[];
  groups: { id: string; label: string; collapsed: boolean }[];
  edges: {
    id: string;
    from: string;
    to: string;
    kind: string;
    confidence: Confidence;
    inCycle: boolean;
    /** Cuántas relaciones representa. */
    weight: number;
    /** En el de entidades, los campos de la clave ajena; en los demás, `null`. */
    label: string | null;
  }[];
  /** Siempre visible para el usuario. */
  omitted: { nodes: number; edges: number };
}

export interface DiagramLayout {
  width: number;
  height: number;
  nodes: { id: string; x: number; y: number; width: number; height: number }[];
  groups: { id: string; x: number; y: number; width: number; height: number }[];
  edges: { id: string; points: { x: number; y: number }[] }[];
}

export interface ExportOptions {
  format: "markdown" | "obsidian" | "static-site";
  include: { reference: boolean; diagrams: boolean };
  /** El README editado; `null`, sin README. */
  readme: string | null;
}
