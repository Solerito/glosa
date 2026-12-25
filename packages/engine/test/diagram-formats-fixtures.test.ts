// Los cinco diagramas de cada proyecto de `fixtures/`, colocados y exportados (R14 de la 2.7).
import { describe, expect, it } from "vitest";
import {
  buildDiagram,
  type DiagramRequest,
  layoutDiagram,
  type ProjectModel,
  renderMermaid,
  renderSvg,
} from "../src";
import { analyze, fixtureFiles } from "./analyze-helpers";
import { checkLayout } from "./diagram-graphs";
import { readMermaid } from "./mermaid-judge";
import { parseXml } from "./xml";

/** La primera función o método, por `id`, que más llama. */
function busiest(model: ProjectModel): string {
  const count = new Map<string, number>();
  for (const { kind, from } of model.relations) {
    if (kind === "calls" && from.startsWith("s:")) count.set(from, (count.get(from) ?? 0) + 1);
  }
  const [first] = [...count].sort(([a, n], [b, m]) => m - n || (a < b ? -1 : 1));
  return first?.[0] ?? "";
}

function requests(model: ProjectModel): DiagramRequest[] {
  const scope = { folder: null, tests: false, groups: new Map() };
  return [
    { kind: "dependencies", external: true, ...scope },
    { kind: "classes", related: false, ...scope },
    {
      kind: "calls",
      from: busiest(model),
      depth: 2,
      direction: "both",
      possible: true,
      ...scope,
    },
    { kind: "entities", ...scope },
    { kind: "architecture", tests: false },
  ];
}

describe("formatos de los proyectos de prueba", () => {
  // Los de Python y C# aún no se analizan.
  const names = ["sample", "ts-api", "ts-basic", "ts-workspace", "js-basic", "db-basic", "facts"];

  it.each(names)("%s", async (name) => {
    const { model } = await analyze(fixtureFiles(name));

    for (const request of requests(model)) {
      const graph = buildDiagram(model, request);
      const layout = layoutDiagram(graph);
      checkLayout(graph, layout);
      parseXml(renderSvg(graph, layout, { theme: "light", title: name }));
      const read = await readMermaid(renderMermaid(graph));
      expect([read.boxes.length, read.lines.length, read.extras], request.kind).toEqual([
        graph.nodes.length,
        graph.edges.length,
        [],
      ]);
    }
  });
});
