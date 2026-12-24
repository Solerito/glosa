// R6 a R10 de la 2.5: el tope, los grupos y lo que queda oculto.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { DiagramGraph } from "../src";
import {
  calls,
  dependencies,
  edgeLines,
  groupLines,
  imports,
  m,
  nodeIds,
  nodeLines,
  project,
  relation,
  s,
  symbol,
} from "./diagram-helpers";

const many = (folder: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${folder}f${String(i).padStart(4, "0")}.ts`);

const open = (...ids: string[]) => new Map(ids.map((id) => [id, "open" as const]));
const close = (...ids: string[]) => new Map(ids.map((id) => [id, "closed" as const]));

describe("tope y grupos", () => {
  it("con 150 salen todas; con 151 se agrupa", () => {
    const fits = dependencies(project({ modules: many("src/", 150) }));
    expect(fits.nodes).toHaveLength(150);
    expect(groupLines(fits)).toEqual(["g:src"]);
    expect(fits.omitted).toEqual({ nodes: 0, edges: 0 });

    const grouped = dependencies(project({ modules: many("src/", 151) }));
    expect(nodeLines(grouped)).toEqual(["g:src x151"]);
    expect(grouped.nodes[0]).toMatchObject({ label: "src", rows: [], ref: null });
    expect(groupLines(grouped)).toEqual(["g:src cerrado"]);
    expect(grouped.omitted).toEqual({ nodes: 151, edges: 0 });
  });

  it("R7: cierra las carpetas más hondas primero, hasta que quepan", () => {
    const graph = dependencies(
      project({
        modules: [...many("a/", 60), ...many("a/deep/er/", 60), ...many("b/", 60)],
      }),
    );

    expect(groupLines(graph)).toEqual(["g:a", "g:a/deep/er cerrado", "g:b"]);
    expect(graph.nodes).toHaveLength(121);
    expect(graph.nodes.find(({ id }) => id === "g:a/deep/er")).toMatchObject({
      weight: 60,
      groupId: "g:a",
    });
  });

  it("de las igual de hondas, primero la que más cajas ahorra", () => {
    const graph = dependencies(
      project({ modules: [...many("a/", 10), ...many("b/", 100), ...many("c/", 50)] }),
    );

    expect(groupLines(graph)).toEqual(["g:a", "g:b cerrado", "g:c"]);
  });

  it("R10: las líneas de un grupo cerrado se juntan por destino y tipo, y las de dentro no salen", () => {
    const model = project({
      modules: ["x/a.ts", "x/b.ts", "x/c.ts", "d.ts", "e.ts", "f.ts"],
      relations: [
        imports("x/a.ts", "d.ts"),
        imports("x/b.ts", "d.ts", "inferred"),
        imports("x/c.ts", ["d.ts", "e.ts"]),
        imports("x/a.ts", "x/b.ts"),
        imports("f.ts", "x/a.ts"),
        imports("d.ts", "e.ts"),
      ],
    });
    const graph = dependencies(model, { groups: close("g:x") });

    expect(nodeLines(graph)).toEqual(["g:x x3", "m:d.ts", "m:e.ts", "m:f.ts"]);
    expect(edgeLines(graph)).toEqual([
      "g:x -> m:d.ts x3",
      "g:x -> m:e.ts ambiguous",
      "m:d.ts -> m:e.ts",
      "m:f.ts -> g:x",
    ]);
    // Siete líneas en total y solo una tiene línea propia.
    expect(graph.omitted).toEqual({ nodes: 3, edges: 6 });
  });

  it("R8: se puede cerrar un grupo aunque todo quepa", () => {
    const graph = dependencies(project({ modules: ["x/y/a.ts", "x/b.ts", "c.ts"] }), {
      groups: close("g:x"),
    });

    expect(nodeLines(graph)).toEqual(["g:x x2", "m:c.ts"]);
    expect(groupLines(graph)).toEqual(["g:x cerrado"]);
    expect(graph.omitted).toEqual({ nodes: 2, edges: 0 });
  });

  it("R8: si al abrirlo no cabe, se cierran otros antes que él", () => {
    const model = project({ modules: [...many("a/", 100), ...many("b/", 90)] });

    expect(groupLines(dependencies(model))).toEqual(["g:a cerrado", "g:b"]);
    const graph = dependencies(model, { groups: open("g:a") });
    expect(groupLines(graph)).toEqual(["g:a", "g:b cerrado"]);
    expect(graph.nodes).toHaveLength(101);
  });

  it("abrir un grupo abre los que lo contienen", () => {
    const model = project({ modules: [...many("a/", 100), ...many("a/b/", 90), "c.ts"] });

    const graph = dependencies(model, { groups: open("g:a/b") });

    expect(groupLines(graph)).toEqual(["g:a", "g:a/b"]);
    expect(graph.nodes).toHaveLength(149);
    expect(graph.omitted.nodes).toBe(191 - 149);
  });

  it("uno cerrado a mano manda sobre el abierto que lleva dentro", () => {
    const graph = dependencies(project({ modules: ["a/x.ts", "a/b/y.ts"] }), {
      groups: new Map([
        ["g:a", "closed"],
        ["g:a/b", "open"],
      ]),
    });

    expect(nodeLines(graph)).toEqual(["g:a x2"]);
    expect(groupLines(graph)).toEqual(["g:a cerrado"]);
  });

  it("1.000 módulos en una carpeta: cerrada es una caja y abierta son 150 contándola", () => {
    const model = project({
      modules: many("src/", 1000),
      relations: [imports("src/f0900.ts", "src/f0999.ts"), imports("src/f0901.ts", "src/f0999.ts")],
    });

    expect(nodeLines(dependencies(model))).toEqual(["g:src x1000"]);

    const graph = dependencies(model, { groups: open("g:src") });
    expect(graph.nodes).toHaveLength(149);
    expect(groupLines(graph)).toEqual(["g:src"]);
    expect(graph.omitted).toEqual({ nodes: 851, edges: 0 });
    // Las más conectadas, primero.
    expect(nodeIds(graph)).toContain(m("src/f0999.ts"));
    expect(nodeIds(graph)).toContain(m("src/f0900.ts"));
    expect(nodeIds(graph)).toContain(m("src/f0901.ts"));
    expect(graph.edges).toHaveLength(2);
  });

  it("sin carpetas que cerrar, enseña las 150 más conectadas", () => {
    const paths = many("", 200);
    const graph = dependencies(
      project({ modules: paths, relations: [imports("f0198.ts", "f0199.ts")] }),
    );

    expect(graph.nodes).toHaveLength(150);
    expect(nodeIds(graph).slice(-2)).toEqual([m("f0198.ts"), m("f0199.ts")]);
    expect(graph.omitted).toEqual({ nodes: 50, edges: 0 });
  });

  it("con más de 150 carpetas de primer nivel, también hay tope", () => {
    const modules = Array.from({ length: 200 }, (_, i) => [`d${i}/a.ts`, `d${i}/b.ts`]).flat();
    const graph = dependencies(project({ modules }));

    expect(graph.nodes).toHaveLength(150);
    expect(graph.nodes.every(({ weight }) => weight === 2)).toBe(true);
    expect(graph.groups).toHaveLength(150);
    expect(graph.omitted.nodes).toBe(400);
  });

  it("una carpeta que se llama casi igual que otra no queda dentro de ella", () => {
    const model = project({ modules: ["a/b/x.ts", "a-b/y.ts", "a/c/z.ts", "a.ts"] });

    expect(groupLines(dependencies(model))).toEqual(["g:a-b", "g:a", "g:a/b", "g:a/c"]);
    expect(nodeLines(dependencies(model, { groups: close("g:a") }))).toEqual([
      "g:a x2",
      "m:a-b/y.ts en g:a-b",
      "m:a.ts",
    ]);
  });

  it("un grupo que no existe no cambia nada", () => {
    const model = project({ modules: ["a/x.ts"] });

    expect(dependencies(model, { groups: close("g:no", "__proto__") })).toEqual(
      dependencies(model),
    );
  });
});

// El juez: rehace a partir de las rutas lo que hay dentro de cada caja, sin usar el motor.
function check(
  graph: DiagramGraph,
  paths: string[],
  links: [string, string][],
  groups: ReadonlyMap<string, "open" | "closed">,
): void {
  const ids = new Set(nodeIds(graph));
  expect(ids.size).toBe(graph.nodes.length);
  expect(graph.nodes.length).toBeLessThanOrEqual(150);
  for (const { from, to } of graph.edges) {
    expect(ids.has(from)).toBe(true);
    expect(ids.has(to)).toBe(true);
  }

  const closed = graph.nodes.filter(({ id }) => id.startsWith("g:"));
  for (const node of closed) {
    const inside = paths.filter((path) => path.startsWith(`${node.id.slice(2)}/`));
    expect(node.weight).toBe(inside.length);
  }
  const boxOf = (path: string): string | null => {
    if (ids.has(m(path))) return m(path);
    return closed.find(({ id }) => path.startsWith(`${id.slice(2)}/`))?.id ?? null;
  };
  // Cada módulo está en una caja como mucho.
  for (const path of paths) {
    const boxes = closed.filter(({ id }) => path.startsWith(`${id.slice(2)}/`)).length;
    expect(boxes + (ids.has(m(path)) ? 1 : 0)).toBeLessThanOrEqual(1);
  }

  const shown = paths.filter((path) => ids.has(m(path))).length;
  expect(shown + graph.omitted.nodes).toBe(paths.length);

  const total = new Set(links.map(([from, to]) => `${from} ${to}`));
  const expected = new Map<string, number>();
  let own = 0;
  for (const link of total) {
    const [from = "", to = ""] = link.split(" ");
    const a = boxOf(from);
    const b = boxOf(to);
    if (a === null || b === null) continue;
    const isOwn = !a.startsWith("g:") && !b.startsWith("g:");
    if (isOwn) own += 1;
    else if (a === b) continue;
    expected.set(`${a} ${b}`, (expected.get(`${a} ${b}`) ?? 0) + 1);
  }
  expect(own + graph.omitted.edges).toBe(total.size);
  expect(new Map(graph.edges.map((edge) => [`${edge.from} ${edge.to}`, edge.weight]))).toEqual(
    expected,
  );

  const listed = new Map(graph.groups.map(({ id, collapsed }) => [id, collapsed]));
  for (const node of closed) expect(listed.get(node.id)).toBe(true);
  for (const [id, collapsed] of listed) expect(ids.has(id)).toBe(collapsed);
  for (const { groupId } of graph.nodes) {
    if (groupId !== null) expect(listed.get(groupId)).toBe(false);
  }
  for (const [id, state] of groups) {
    if (!listed.has(id)) continue;
    if (state === "closed") expect(listed.get(id)).toBe(true);
    // Abierto de verdad, salvo que uno de fuera se haya cerrado a mano: entonces ni se lista.
    else expect(listed.get(id)).toBe(false);
  }
}

describe("propiedad: tope, total, extremos y grupos pedidos", () => {
  const folder = fc.constantFrom(
    "",
    "a/",
    "a/b/",
    "a/b/c/",
    "a/d/",
    "e/",
    "e/f/g/",
    "h/",
    "a-b/",
    "a.b/c/",
  );
  const block = fc.record({ folder, count: fc.integer({ min: 1, max: 120 }) });
  const ids = ["g:a-b", "g:a.b/c", "g:a", "g:a/b", "g:a/b/c", "g:a/d", "g:e", "g:e/f/g", "g:h"];
  const requests = fc.array(
    fc.tuple(fc.constantFrom(...ids), fc.constantFrom<"open" | "closed">("open", "closed")),
    { maxLength: 4 },
  );
  const pairs = fc.array(fc.tuple(fc.nat(), fc.nat()), { maxLength: 200 });

  it("se cumple con grupos abiertos y cerrados a mano", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(block, { maxLength: 6 }),
        pairs,
        requests,
        async (blocks, ends, asked) => {
          const paths = blocks.flatMap(({ folder, count }, i) => many(`${folder}${i}-`, count));
          const links = paths.length
            ? ends.map(([a, b]): [string, string] => [
                paths[a % paths.length] as string,
                paths[b % paths.length] as string,
              ])
            : [];
          const groups = new Map(asked);
          const model = project({
            modules: paths,
            relations: links.map(([from, to]) => imports(from, to)),
          });

          const graph = dependencies(model, { groups });

          check(graph, paths, links, groups);
          // Si caben todas y no se pide cerrar ninguna, no se cierra ninguna.
          if (paths.length <= 150 && !asked.some(([, state]) => state === "closed")) {
            expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it("R8: al abrir uno que no cabe, los demás siguen a la vista, cerrados", () => {
    const model = project({ modules: [...many("src/", 1000), ...many("lib/", 100), "one/a.ts"] });

    const graph = dependencies(model, { groups: open("g:src") });

    expect(groupLines(graph)).toEqual(["g:lib cerrado", "g:one cerrado", "g:src"]);
    expect(nodeLines(graph).slice(0, 2)).toEqual(["g:lib x100", "g:one"]);
    // 147 de `src`, dos carpetas cerradas y el marco de la abierta.
    expect(graph.nodes).toHaveLength(149);
    expect(graph.omitted.nodes).toBe(1101 - 147);
  });

  it("R8: con más de 150 carpetas cerradas, lo abierto conserva sitio", () => {
    const model = project({
      modules: [
        ...many("big/", 1000),
        ...Array.from({ length: 200 }, (_, i) => [`d${i}/a.ts`, `d${i}/b.ts`]).flat(),
      ],
    });

    const graph = dependencies(model, { groups: open("g:big") });

    expect(graph.nodes).toHaveLength(149);
    expect(graph.nodes.filter(({ type }) => type === "folder")).toHaveLength(100);
    expect(graph.nodes.filter(({ type }) => type === "module")).toHaveLength(49);
  });

  it("R8: en las llamadas, una carpeta cerrada a mano tampoco desaparece", () => {
    const names = Array.from({ length: 200 }, (_, i) => `f${i}`);
    const model = project({
      modules: ["a.ts", "z/b.ts"],
      symbols: [
        ...["zz", ...names].map((name) => symbol("a.ts", "function", name)),
        symbol("z/b.ts", "function", "far"),
      ],
      relations: [
        ...names.map((name) => relation("calls", s("a.ts", "zz"), s("a.ts", name))),
        relation("calls", s("a.ts", "f0"), s("z/b.ts", "far")),
      ],
    });

    const graph = calls(model, s("a.ts", "zz"), { depth: 2, groups: close("g:z") });

    expect(nodeIds(graph)).toContain("g:z");
    expect(graph.nodes).toHaveLength(150);
  });
});
