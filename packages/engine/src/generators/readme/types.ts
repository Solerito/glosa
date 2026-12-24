// Los contratos del generador de README (2.2).
import type { SourceRef } from "../../model/project";

export type ReadmeTemplate = "essential" | "complete" | "portfolio";
export type ReadmeSectionId =
  | "intro"
  | "demo"
  | "stack"
  | "decisions"
  | "requirements"
  | "install"
  | "environment"
  | "usage"
  | "docker"
  | "tests"
  | "endpoints"
  | "structure"
  | "license";

export interface ReadmeSection {
  id: ReadmeSectionId;
  /** El título, sin `##`; en `intro`, el del documento. Sin escapar. */
  title: string;
  /** Con su título y sin salto final. */
  markdown: string;
  state: "ready" | "pending" | "empty";
  included: boolean;
  data: { text: string; sources: SourceRef[]; conflict: boolean }[];
  /** Qué falta, en español y sin Markdown. */
  pending: string[];
  /** Elementos que no caben. */
  omitted: number;
}

export interface ReadmeDocument {
  template: ReadmeTemplate;
  sections: ReadmeSection[];
}

export type ReadmeChoice = "existing" | "generated" | "both";

export interface ReadmeMergeEntry {
  /** Único y estable para el mismo README y las mismas secciones. */
  id: string;
  /** Al menos uno de los dos no es `null`. */
  existing: { heading: string | null; markdown: string } | null;
  generated: ReadmeSection | null;
  /** Dónde se trata ya lo mismo: la entrada que lo lleva y el título que lo dice. */
  coveredBy: { entryId: string; heading: string } | null;
  /** La elección por defecto. */
  choice: ReadmeChoice;
}
