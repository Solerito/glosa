/**
 * Lo que se recuerda de los diagramas de cada proyecto, solo en memoria: cada petición ya preparada
 * y colocada, y lo que se ha elegido en cada entrada del historial.
 */
import type { DiagramRequest, ProjectModel, StoredProject } from "@glosa/engine";
import type { Built } from "../../worker/diagram-model";
import type { DiagramOutcome, LayoutOutcome } from "../../worker/supervisor";
import type { Params } from "./params";

export interface Diagram extends Built {
  /** `null`: sin colocar todavía. */
  outcome: LayoutOutcome | null;
}

/** Cuántas peticiones de un proyecto se recuerdan. */
export const MAX_KEPT = 8;
/** Con más módulos, símbolos y relaciones, prepararlo en la página la bloquearía. */
export const LARGE_MODEL = 20_000;

/** Los filtros que no van en la dirección, los grupos abiertos o cerrados a mano y la tabla. */
export interface Choices {
  tests: boolean;
  external: boolean;
  related: boolean;
  possible: boolean;
  groups: ReadonlyMap<string, "open" | "closed">;
  table: boolean;
}

export const DEFAULT_CHOICES: Choices = {
  tests: false,
  external: false,
  related: false,
  possible: true,
  groups: new Map(),
  table: false,
};

const diagrams = new WeakMap<StoredProject, Map<string, Diagram>>();
const choices = new WeakMap<StoredProject, Map<number, Choices>>();
const latest = new WeakMap<StoredProject, Choices>();

export const requestKey = (request: DiagramRequest) =>
  JSON.stringify(request, (_, value) => (value instanceof Map ? [...value].sort() : value));

/** Leerlo es usarlo: pasa al final, y sobra lo que más tiempo lleva sin usarse. */
export function readyDiagram(project: StoredProject, key: string): Diagram | null {
  const kept = diagrams.get(project);
  const found = kept?.get(key);
  if (!kept || !found) return null;
  kept.delete(key);
  kept.set(key, found);
  return found;
}

export function keepDiagram(project: StoredProject, key: string, diagram: Diagram) {
  const kept = diagrams.get(project) ?? new Map<string, Diagram>();
  // Al final va lo último usado: sobra lo primero.
  kept.delete(key);
  kept.set(key, diagram);
  const oldest = kept.keys().next().value;
  if (kept.size > MAX_KEPT && oldest !== undefined) kept.delete(oldest);
  diagrams.set(project, kept);
}

/** Una entrada nueva sigue con los filtros que había, sin grupos tocados y con el dibujo. */
export function choicesOf(project: StoredProject, entry: number): Choices {
  const entries = choices.get(project) ?? new Map<number, Choices>();
  choices.set(project, entries);
  let found = entries.get(entry);
  if (!found) {
    found = { ...(latest.get(project) ?? DEFAULT_CHOICES), groups: new Map(), table: false };
    entries.set(entry, found);
  }
  return found;
}

export function choose(project: StoredProject, entry: number, changed: Partial<Choices>) {
  const next = { ...choicesOf(project, entry), ...changed };
  choices.get(project)?.set(entry, next);
  latest.set(project, next);
}

/** `null`: de llamadas sin función elegida, que no hay nada que pedir. */
export function requestFor(params: Params, chosen: Choices): DiagramRequest | null {
  const { kind, folder, symbol, depth, direction } = params;
  const { tests, external, related, possible, groups } = chosen;
  switch (kind) {
    case "dependencies":
      return { kind, folder, tests, external, groups };
    case "classes":
      return { kind, folder, tests, related, groups };
    case "calls":
      if (symbol === null) return null;
      return { kind, from: symbol, depth, direction, possible, tests, groups };
    case "entities":
      return { kind, folder, tests, groups };
    case "architecture":
      return { kind, tests };
  }
}

type Ask = (
  model: ProjectModel,
  request: DiagramRequest,
  cycles: boolean,
) => Promise<DiagramOutcome>;

/**
 * El grafo de una petición: en la página si el proyecto es pequeño y, si no, en el worker.
 * `wanted` deja de ser cierto cuando ya se ha pedido otro. `null`: cancelado.
 */
export async function buildGraph(
  model: ProjectModel,
  request: DiagramRequest,
  ask: Ask,
  wanted: () => boolean = () => true,
): Promise<Built | null> {
  const size = model.modules.length + model.symbols.length + model.relations.length;
  if (size > LARGE_MODEL) {
    const outcome = await ask(model, request, true);
    if (outcome.status === "failed") throw new Error("diagram");
    return outcome.status === "done" ? { graph: outcome.graph, cycles: outcome.cycles } : null;
  }
  const { buildDiagram, cyclesOf } = await import("@glosa/engine");
  // En su propia tarea: la página atiende entre la descarga y la cuenta.
  await new Promise((resolve) => setTimeout(resolve));
  if (!wanted()) return null;
  return {
    graph: buildDiagram(model, request),
    cycles: request.kind === "dependencies" ? cyclesOf(model, request.tests) : [],
  };
}
