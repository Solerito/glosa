// Los grafos de un proyecto (2.5). Puro: no cambia el modelo, y la misma petición da lo mismo.
import type { DiagramGraph } from "../../model/output";
import type { ProjectModel } from "../../model/project";
import { architectureDiagram } from "./architecture";
import { callsDiagram } from "./calls";
import { classesDiagram } from "./classes";
import { dependenciesDiagram } from "./dependencies";
import { entitiesDiagram } from "./entities";
import type { DiagramRequest } from "./types";

export function buildDiagram(model: ProjectModel, request: DiagramRequest): DiagramGraph {
  switch (request.kind) {
    case "dependencies":
      return dependenciesDiagram(model, request);
    case "classes":
      return classesDiagram(model, request);
    case "calls":
      return callsDiagram(model, request);
    case "architecture":
      return architectureDiagram(model, request);
    case "entities":
      return entitiesDiagram(model, request);
  }
}
