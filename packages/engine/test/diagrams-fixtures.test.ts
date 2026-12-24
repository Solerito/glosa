// Los grafos de los proyectos de `fixtures/`, analizados como en el worker, frente a los esperados.
import { describe, expect, it } from "vitest";
import {
  buildDiagram,
  cyclesOf,
  type DiagramGraph,
  type DiagramRequest,
  type ProjectModel,
} from "../src";
import { analyze, fixtureFiles } from "./analyze-helpers";
import { architecture, classes, dependencies, edgeLines, nodeLines } from "./diagram-helpers";

function written(title: string, graph: DiagramGraph): string {
  const list = (lines: string[]) => (lines.length === 0 ? ["(nada)"] : lines);
  return [
    `## ${title}`,
    "",
    "Grupos",
    ...list(graph.groups.map(({ id, collapsed }) => `  ${id}${collapsed ? " cerrado" : ""}`)),
    "Cajas",
    ...list(nodeLines(graph).map((line) => `  ${line}`)),
    ...graph.nodes.flatMap(({ id, rows }) =>
      rows.length === 0 ? [] : [`  ${id} = ${rows.join(" | ")}`],
    ),
    "Líneas",
    ...list(edgeLines(graph).map((line) => `  ${line}`)),
    `Ocultas: ${graph.omitted.nodes} cajas y ${graph.omitted.edges} líneas`,
    "",
  ].join("\n");
}

/** La primera función o método, por `id`, que más llama: así siempre es la misma. */
function busiest(model: ProjectModel): string | null {
  const callable = new Set(
    model.symbols.flatMap(({ id, kind }) => (kind === "function" || kind === "method" ? [id] : [])),
  );
  const count = new Map<string, number>();
  for (const { kind, from } of model.relations) {
    if (kind === "calls" && callable.has(from)) count.set(from, (count.get(from) ?? 0) + 1);
  }
  const [first] = [...count].sort(([a, n], [b, m]) => m - n || (a < b ? -1 : 1));
  return first?.[0] ?? null;
}

describe("grafos de los proyectos de prueba", () => {
  it("no dependen del orden en que llega el modelo, ni lo cambian", async () => {
    const { model } = await analyze(fixtureFiles("sample"));
    const before = JSON.stringify(model);
    const reversed: ProjectModel = {
      ...model,
      files: [...model.files].reverse(),
      modules: [...model.modules].reverse(),
      symbols: [...model.symbols].reverse(),
      relations: [...model.relations].reverse(),
      endpoints: [...model.endpoints].reverse(),
    };
    const from = busiest(model) ?? "";
    const scope = { folder: null, tests: false, groups: new Map() };
    const requests: DiagramRequest[] = [
      { kind: "dependencies", external: true, ...scope },
      { kind: "classes", related: false, ...scope },
      { kind: "calls", from, depth: 4, direction: "both", possible: true, ...scope },
      { kind: "architecture", tests: true },
    ];

    for (const request of requests) {
      expect(buildDiagram(reversed, request)).toEqual(buildDiagram(model, request));
    }
    expect(cyclesOf(reversed)).toEqual(cyclesOf(model));
    expect(JSON.stringify(model)).toBe(before);
  });

  it.each(["sample", "ts-api", "ts-basic", "ts-workspace", "js-basic"])("%s", async (name) => {
    const { model } = await analyze(fixtureFiles(name));
    const from = busiest(model);
    const report = [
      written("Dependencias", dependencies(model, { external: true })),
      written("Clases", classes(model)),
      ...(from === null
        ? []
        : [
            written(
              `Llamadas desde ${from}`,
              buildDiagram(model, {
                kind: "calls",
                from,
                depth: 2,
                direction: "both",
                possible: true,
                tests: false,
                groups: new Map(),
              }),
            ),
          ]),
      written("Arquitectura", architecture(model)),
      "## Ciclos",
      "",
      ...cyclesOf(model).map((cycle) => cycle.join(" ")),
      "",
    ].join("\n");

    await expect(report).toMatchFileSnapshot(`expected/diagrams-${name}.md`);
  });
});
