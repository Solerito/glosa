/** Lo que el lienzo y la tabla dicen igual de una caja. */
import type { DiagramGraph } from "@glosa/engine";
import type { Target } from "../../navigation/fragment";
import { diagramTexts as texts } from "../../texts/es-diagrams";

type Node = DiagramGraph["nodes"][number];

/** A dónde lleva su documentación; `null`: no tiene. */
export const targetOf = ({ type, path, ref }: Node): Target | null => {
  if (ref === null) return null;
  return type === "module" && path !== null ? { module: path } : { symbol: ref };
};

/** Las carpetas, por su `id` de grupo. Otros grupos no lo son. */
export const isFolder = (groupId: string) => groupId.startsWith("g:");

/** La carpeta o el grupo en el que se dibuja, por su nombre; `null` si va suelta. */
export function groupOf(
  graph: DiagramGraph,
): (node: Node) => { lead: string; name: string } | null {
  const labels = new Map(graph.groups.map(({ id, label }) => [id, label]));
  return ({ groupId }) => {
    const name = groupId === null ? undefined : labels.get(groupId);
    if (groupId === null || name === undefined) return null;
    return { lead: isFolder(groupId) ? texts.inFolder : texts.inOtherGroup, name };
  };
}
