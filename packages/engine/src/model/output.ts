// Lo que sale del motor además del modelo.
import type { Confidence, FilePath, ModuleId, ProjectModel, SymbolId } from "./project";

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
  }[];
  groups: { id: string; label: string; collapsed: boolean }[];
  edges: {
    id: string;
    from: string;
    to: string;
    kind: string;
    confidence: Confidence;
    inCycle: boolean;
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
