/** R16 de la 2.8: preparar el grafo de un proyecto de 5.000 módulos, en la página. */
import { buildDiagram, type ProjectModel } from "@glosa/engine";
import { expect, it } from "vitest";

const LIMIT_MS = process.env.CI ? 300 : 100;

it("R16: prepares the graph of 5,000 modules without holding the page for 100 ms", () => {
  const modules = Array.from({ length: 5000 }, (_, i) => {
    const path = `src/area-${i % 20}/part-${i % 300}/module-${i}.ts`;
    return { id: `m:${path}`, name: `module-${i}.ts`, path };
  });
  const relations = modules.flatMap((module, i) =>
    [1, 7, 131, 977].map((step) => ({
      kind: "imports",
      from: module.id,
      targets: [{ kind: "module", id: modules[(i + step) % modules.length]?.id }],
      confidence: "exact",
    })),
  );
  const files = modules.map(({ path }) => ({ path, isTest: false }));
  const model = { modules, relations, files } as unknown as ProjectModel;

  const started = performance.now();
  const graph = buildDiagram(model, {
    kind: "dependencies",
    folder: null,
    tests: false,
    external: false,
    groups: new Map(),
  });
  const took = performance.now() - started;
  console.log(
    `grafo de 5.000 módulos: ${took.toFixed(0)} ms, ${graph.nodes.length} cajas, ${graph.edges.length} líneas`,
  );
  expect(graph.nodes.length).toBeLessThanOrEqual(150);
  expect(took).toBeLessThan(LIMIT_MS);
});
