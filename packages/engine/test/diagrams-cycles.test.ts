// R12 y R13 de la 2.5. El juez de la propiedad es ingenuo y no usa nada del motor: «de a se llega a
// b y de b a a».
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cyclesOf } from "../src";
import { dependencies, edgeLines, imports, m, project } from "./diagram-helpers";

describe("ciclos", () => {
  it("marca las líneas de dentro de un ciclo y no las de fuera", () => {
    const model = project({
      modules: ["a.ts", "b.ts", "c.ts"],
      relations: [imports("a.ts", "b.ts"), imports("b.ts", "a.ts"), imports("b.ts", "c.ts")],
    });

    expect(edgeLines(dependencies(model))).toEqual([
      "m:a.ts -> m:b.ts ciclo",
      "m:b.ts -> m:a.ts ciclo",
      "m:b.ts -> m:c.ts",
    ]);
    expect(cyclesOf(model)).toEqual([[m("a.ts"), m("b.ts")]]);
  });

  it("un módulo que se importa a sí mismo es un ciclo de uno", () => {
    const model = project({ modules: ["a.ts"], relations: [imports("a.ts", "a.ts")] });

    expect(edgeLines(dependencies(model))).toEqual(["m:a.ts -> m:a.ts ciclo"]);
    expect(cyclesOf(model)).toEqual([[m("a.ts")]]);
  });

  it("un import ambiguo no hace ciclo ni se marca", () => {
    const model = project({
      modules: ["a.ts", "b.ts", "c.ts"],
      relations: [imports("a.ts", "b.ts"), imports("b.ts", ["a.ts", "c.ts"])],
    });

    expect(edgeLines(dependencies(model)).filter((line) => line.includes("ciclo"))).toEqual([]);
    expect(cyclesOf(model)).toEqual([]);
  });

  it("una línea ambigua entre dos módulos de un ciclo tampoco se marca", () => {
    const model = project({
      modules: ["a.ts", "b.ts", "c.ts", "d.ts"],
      relations: [
        imports("a.ts", "b.ts"),
        imports("b.ts", "c.ts"),
        imports("c.ts", "a.ts"),
        imports("a.ts", ["c.ts", "d.ts"]),
      ],
    });

    expect(edgeLines(dependencies(model))).toContain("m:a.ts -> m:c.ts ambiguous");
  });

  it("de mayor a menor, y a igual tamaño por el primer módulo", () => {
    const pair = (a: string, b: string) => [imports(a, b), imports(b, a)];
    const model = project({
      modules: ["z.ts", "y.ts", "c.ts", "b.ts", "a.ts", "d.ts", "solo.ts"],
      relations: [
        ...pair("z.ts", "y.ts"),
        imports("a.ts", "b.ts"),
        imports("b.ts", "c.ts"),
        imports("c.ts", "a.ts"),
        imports("solo.ts", "solo.ts"),
        ...pair("d.ts", "d.ts"),
      ],
    });

    expect(cyclesOf(model)).toEqual([
      [m("a.ts"), m("b.ts"), m("c.ts")],
      [m("y.ts"), m("z.ts")],
      [m("d.ts")],
      [m("solo.ts")],
    ]);
  });

  it("dos carpetas que se importan entre sí sin ciclo de módulos no se marcan", () => {
    const model = project({
      modules: ["x/a.ts", "x/b.ts", "y/c.ts", "y/d.ts"],
      relations: [imports("x/a.ts", "y/c.ts"), imports("y/d.ts", "x/b.ts")],
    });
    const graph = dependencies(model, {
      groups: new Map([
        ["g:x", "closed"],
        ["g:y", "closed"],
      ]),
    });

    expect(edgeLines(graph)).toEqual(["g:x -> g:y", "g:y -> g:x"]);
  });

  it("una línea junta está en un ciclo si alguna de las suyas lo está", () => {
    const model = project({
      modules: ["x/a.ts", "x/b.ts", "c.ts"],
      relations: [imports("x/a.ts", "c.ts"), imports("x/b.ts", "c.ts"), imports("c.ts", "x/b.ts")],
    });
    const graph = dependencies(model, { groups: new Map([["g:x", "closed"]]) });

    expect(edgeLines(graph)).toEqual(["g:x -> m:c.ts ciclo x2", "m:c.ts -> g:x ciclo"]);
  });

  it("una cadena de 5.000 módulos cerrada sobre sí misma no desborda la pila", () => {
    const paths = Array.from({ length: 5000 }, (_, i) => `m${String(i).padStart(4, "0")}.ts`);
    const model = project({
      modules: paths,
      relations: paths.map((path, i) => imports(path, paths[(i + 1) % paths.length] as string)),
    });

    const [cycle, ...others] = cyclesOf(model);

    expect(cycle).toEqual(paths.map(m));
    expect(others).toEqual([]);
  });

  it("es lo que dice mirar, de dos en dos, si de uno se llega al otro y vuelta", async () => {
    const names = Array.from({ length: 8 }, (_, i) => `${i}.ts`);
    const link = fc.record({
      from: fc.nat({ max: names.length - 1 }),
      to: fc.nat({ max: names.length - 1 }),
      sure: fc.boolean(),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(link, { maxLength: 24 }), async (links) => {
        const model = project({
          modules: names,
          relations: links.map(({ from, to, sure }) =>
            imports(names[from] as string, names[to] as string, sure ? "exact" : "ambiguous"),
          ),
        });
        // Clausura transitiva de lo seguro, sin atajos: camino de uno o más pasos.
        const reach = names.map((_, a) =>
          names.map((_, b) => links.some((l) => l.sure && l.from === a && l.to === b)),
        );
        for (const [k] of names.entries()) {
          for (const row of reach) {
            for (const [j] of names.entries()) row[j] ||= Boolean(row[k] && reach[k]?.[j]);
          }
        }
        const expected = new Set<string>();
        for (const [a] of names.entries()) {
          if (!reach[a]?.[a]) continue;
          const mates = names.filter((_, b) => reach[a]?.[b] && reach[b]?.[a]);
          expected.add(mates.map(m).join(" "));
        }

        const cycles = cyclesOf(model);

        expect(cycles.map((cycle) => cycle.join(" ")).sort()).toEqual([...expected].sort());
        const sizes = cycles.map((cycle) => cycle.length);
        expect(sizes).toEqual([...sizes].sort((a, b) => b - a));

        const graph = dependencies(model);
        const sureLines = new Set(
          links.filter((l) => l.sure).map((l) => `${m(`${l.from}.ts`)} ${m(`${l.to}.ts`)}`),
        );
        for (const { from, to, inCycle } of graph.edges) {
          const a = names.findIndex((name) => m(name) === from);
          const b = names.findIndex((name) => m(name) === to);
          const together = Boolean(reach[a]?.[b] && reach[b]?.[a]);
          expect(inCycle).toBe(together && sureLines.has(`${from} ${to}`));
        }
      }),
      { numRuns: 300 },
    );
  });

  it("sin las pruebas, un ciclo que pasa por una no se ve ni marca nada", () => {
    const model = project({
      modules: ["a.ts", "b.ts", "c.test.ts"],
      relations: [
        imports("a.ts", "b.ts"),
        imports("b.ts", "c.test.ts"),
        imports("c.test.ts", "a.ts"),
      ],
    });

    expect(cyclesOf(model, false)).toEqual([]);
    expect(edgeLines(dependencies(model))).toEqual(["m:a.ts -> m:b.ts"]);
    expect(cyclesOf(model, true)).toEqual([[m("a.ts"), m("b.ts"), m("c.test.ts")]]);
    expect(
      edgeLines(dependencies(model, { tests: true })).every((line) => /ciclo/.test(line)),
    ).toBe(true);
  });

  it("un ciclo que pasa por fuera de la carpeta pedida sigue siendo un ciclo", () => {
    const model = project({
      modules: ["x/a.ts", "x/b.ts", "c.ts"],
      relations: [
        imports("x/a.ts", "x/b.ts"),
        imports("x/b.ts", "c.ts"),
        imports("c.ts", "x/a.ts"),
      ],
    });

    expect(edgeLines(dependencies(model, { folder: "x" }))).toEqual(["m:x/a.ts -> m:x/b.ts ciclo"]);
  });
});
