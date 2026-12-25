/** El diagrama de cada proyecto: se prepara y se coloca una vez, y al volver ya está. */
import type { DiagramGraph, ProjectModel, StoredProject } from "@glosa/engine";
import type { LayoutOutcome } from "../../worker/supervisor";

export interface Diagram {
  graph: DiagramGraph;
  /** `null`: sin colocar todavía. */
  outcome: LayoutOutcome | null;
}

const diagrams = new WeakMap<StoredProject, Diagram>();
/** Las entradas del historial en las que se ha dejado la tabla a la vista. */
const tables = new WeakMap<StoredProject, Set<number>>();

export const readyDiagram = (project: StoredProject) => diagrams.get(project) ?? null;

export function keepDiagram(project: StoredProject, diagram: Diagram) {
  diagrams.set(project, diagram);
}

export const wantsTable = (project: StoredProject, entry: number) =>
  tables.get(project)?.has(entry) ?? false;

export function chooseTable(project: StoredProject, entry: number, table: boolean) {
  const entries = tables.get(project) ?? new Set<number>();
  if (table) entries.add(entry);
  else entries.delete(entry);
  tables.set(project, entries);
}

/** El motor se descarga al usarlo. El de dependencias, con sus valores por defecto. */
export async function buildGraph(model: ProjectModel): Promise<DiagramGraph> {
  const { buildDiagram } = await import("@glosa/engine");
  // En su propia tarea: la página atiende entre la descarga y la cuenta.
  await new Promise((resolve) => setTimeout(resolve));
  return buildDiagram(model, {
    kind: "dependencies",
    folder: null,
    tests: false,
    external: false,
    groups: new Map(),
  });
}
