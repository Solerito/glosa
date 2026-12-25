// Lo que se le puede pedir a un grafo.
import type { FilePath, SymbolId } from "../../model/project";

/** Cajas a la vista como mucho, contando los grupos cerrados (R6 de la 2.5). */
export const MAX_DIAGRAM_NODES = 150;

export interface DiagramScope {
  folder: FilePath | null;
  tests: boolean;
  /** Lo que se ha pedido abrir o cerrar a mano, por `groups[].id`. */
  groups: ReadonlyMap<string, "open" | "closed">;
}

export type DiagramRequest =
  | ({ kind: "dependencies"; external: boolean } & DiagramScope)
  | ({ kind: "classes"; related: boolean } & DiagramScope)
  | ({
      kind: "calls";
      from: SymbolId;
      depth: 1 | 2 | 3 | 4;
      direction: "callees" | "callers" | "both";
      possible: boolean;
    } & Omit<DiagramScope, "folder">)
  | { kind: "architecture"; tests: boolean }
  | ({ kind: "entities" } & DiagramScope);
