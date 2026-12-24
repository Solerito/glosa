// R22 de la 2.5: lo que tardan los cuatro grafos con el modelo grande, y que un nombre hostil no los
// cuelgue.
import { describe, expect, it } from "vitest";
import { buildDiagram, cyclesOf, type DiagramRequest, type Relation } from "../src";
import { analyze, fixtureFiles } from "./analyze-helpers";
import {
  dependencies,
  imports,
  m,
  moduleOf,
  project,
  relation,
  s,
  symbol,
} from "./diagram-helpers";
import { ONE_SECOND } from "./readme-helpers";

const MODULES = 5000;
const PER_MODULE = 20;
const RELATIONS = 150_000;

/** Una secuencia fija: la prueba mide siempre lo mismo. */
function sequence() {
  let seed = 1;
  return (max: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % max;
  };
}

/** 5.000 módulos, 100.000 símbolos y 150.000 relaciones, con una cadena de imports que los recorre. */
function large() {
  const next = sequence();
  const paths = Array.from(
    { length: MODULES },
    (_, i) => `packages/p${i % 20}/src/f${i % 37}/m${i}.ts`,
  );
  const symbols = paths.flatMap((path) => [
    symbol(path, "class", "C"),
    ...Array.from({ length: 9 }, (_, i) => symbol(path, "method", `C.m${i}`, { order: i })),
    ...Array.from({ length: PER_MODULE - 10 }, (_, i) => symbol(path, "function", `f${i}`)),
  ]);
  const path = (i: number) => paths[i] as string;
  const fun = () => s(path(next(MODULES)), `f${next(10)}`);
  const relations: Relation[] = paths.map((from, i) => imports(from, path((i + 1) % MODULES)));
  for (let i = 0; i < 40_000; i += 1) {
    relations.push(imports(path(next(MODULES)), path(next(MODULES))));
  }
  for (const [i, from] of paths.entries()) {
    relations.push(relation("extends", s(from, "C"), s(path((i + 1) % MODULES), "C")));
  }
  // Una función muy llamada y que llama mucho: el peor origen.
  const hub = s(path(0), "f0");
  for (let i = 0; i < 2000; i += 1) {
    relations.push(relation("calls", hub, fun()), relation("calls", fun(), hub));
  }
  while (relations.length < RELATIONS) relations.push(relation("calls", fun(), fun()));
  const model = project({
    modules: paths,
    symbols,
    relations,
    manifests: Array.from({ length: 20 }, (_, i) => `packages/p${i}/package.json`),
  });
  return { model, hub };
}

function requests(hub: string): DiagramRequest[] {
  const scope = { folder: null, tests: false, groups: new Map() };
  return [
    { kind: "dependencies", external: true, ...scope },
    { kind: "classes", related: false, ...scope },
    { kind: "calls", from: hub, depth: 4, direction: "both", possible: true, ...scope },
    { kind: "architecture", tests: false },
  ];
}

const timed = <T>(run: () => T): [T, number] => {
  const start = performance.now();
  const result = run();
  return [result, performance.now() - start];
};

describe("R22: tiempo", () => {
  it("cada grafo del modelo grande tarda 1 s como mucho", () => {
    const { model, hub } = large();
    expect([model.modules.length, model.symbols.length, model.relations.length]).toEqual([
      MODULES,
      MODULES * PER_MODULE,
      RELATIONS,
    ]);

    for (const request of requests(hub)) {
      const [graph, time] = timed(() => buildDiagram(model, request));
      console.log(`grande ${request.kind}: ${Math.round(time)} ms`);
      expect(graph.nodes.length).toBeGreaterThan(0);
      expect(graph.nodes.length).toBeLessThanOrEqual(150);
      expect(time).toBeLessThan(ONE_SECOND);
    }
  }, 60_000);

  it("con un proyecto normal, 50 ms", async () => {
    const { model } = await analyze(fixtureFiles("sample"));
    const hub = model.symbols.find(({ name }) => name === "bookAppointment")?.id ?? "";

    for (const request of requests(hub)) {
      const [graph, time] = timed(() => buildDiagram(model, request));
      console.log(`sample ${request.kind}: ${time.toFixed(1)} ms`);
      expect(graph.nodes.length).toBeGreaterThan(0);
      expect(time).toBeLessThan(ONE_SECOND / 20);
    }
  });

  it("miles de rutas larguísimas e igual de largas no lo cuelgan", () => {
    const base = "a".repeat(20_000);
    const paths = Array.from({ length: 1500 }, (_, i) => `${base}/${10_000 + i}.ts`);
    const model = project({
      modules: paths.map((path) => moduleOf(path)),
      relations: paths.map((path, i) => imports(path, paths[(i + 1) % paths.length] as string)),
    });

    const [graph, time] = timed(() => dependencies(model));
    const [cycles, cyclesTime] = timed(() => cyclesOf(model));
    console.log(`rutas largas: ${Math.round(time)} ms y ${Math.round(cyclesTime)} ms`);

    expect(graph.nodes.map(({ id }) => id)).toEqual([`g:${base}`]);
    expect(cycles[0]?.[0]).toBe(m(paths[0] as string));
    expect(time).toBeLessThan(ONE_SECOND);
  }, 120_000);

  it("carpetas metidas una en otra 3.000 veces no desbordan la pila ni se hacen eternas", () => {
    const paths = Array.from({ length: 3000 }, (_, i) => `${"a/".repeat(i + 1)}f.ts`);
    const model = project({ modules: paths });

    const [graph, time] = timed(() => dependencies(model));
    console.log(`escalera: ${Math.round(time)} ms`);

    expect(graph.nodes.length).toBeLessThanOrEqual(150);
    expect(graph.omitted.nodes + graph.nodes.filter(({ ref }) => ref !== null).length).toBe(3000);
    expect(time).toBeLessThan(ONE_SECOND);
  }, 60_000);
});
