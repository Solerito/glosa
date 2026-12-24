// Límites de los grafos (2.5): un juez propio para el tope y los grupos, los cuatro grafos con el
// modelo barajado y congelado, proyectos raros y los peores casos de tiempo.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildDiagram,
  cyclesOf,
  type DiagramGraph,
  type DiagramRequest,
  type ProjectModel,
  type Relation,
  readStoredProject,
} from "../src";
import { analyze } from "./analyze-helpers";
import {
  architecture,
  calls,
  classes,
  dependencies,
  edgeLines,
  imports,
  importsPackage,
  m,
  moduleOf,
  nodeIds,
  nodeLines,
  project,
  relation,
  s,
  symbol,
} from "./diagram-helpers";
import { ONE_SECOND } from "./readme-helpers";

type Asked = ReadonlyMap<string, "open" | "closed">;

const many = (folder: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${folder}f${String(i).padStart(4, "0")}.ts`);

// El juez. Parte solo de la carpeta de cada caja y de las líneas que hay, sin nada del motor.
function judge(
  graph: DiagramGraph,
  universe: ReadonlyMap<string, string>,
  lines: readonly (readonly [string, string])[],
  asked: Asked,
): void {
  const ids = graph.nodes.map(({ id }) => id);
  const present = new Set(ids);
  expect(present.size).toBe(ids.length);
  expect(ids.length).toBeLessThanOrEqual(150);
  for (const { from, to } of graph.edges) {
    expect([present.has(from), present.has(to)]).toEqual([true, true]);
  }

  const closedNodes = ids.filter((id) => id.startsWith("g:"));
  const under = (id: string, group: string) =>
    (universe.get(id) ?? "") === group || (universe.get(id) ?? "").startsWith(`${group}/`);
  const holder = new Map<string, string>();
  for (const id of universe.keys()) {
    const inside = closedNodes.filter((node) => under(id, node.slice(2)));
    // Cada caja está en un sitio como mucho.
    expect(inside.length + (present.has(id) ? 1 : 0)).toBeLessThanOrEqual(1);
    const at = present.has(id) ? id : inside[0];
    if (at !== undefined) holder.set(id, at);
  }
  for (const node of graph.nodes) {
    if (node.id.startsWith("g:")) {
      const inside = [...universe.keys()].filter((id) => under(id, node.id.slice(2)));
      expect(node.weight).toBe(inside.length);
    } else {
      expect(universe.has(node.id)).toBe(true);
      expect(node.weight).toBe(1);
    }
  }
  const own = ids.filter((id) => universe.has(id));
  expect(own.length + graph.omitted.nodes).toBe(universe.size);

  const distinct = new Map(lines.map((line) => [JSON.stringify(line), line]));
  const expected = new Map<string, number>();
  let ownLines = 0;
  for (const [from, to] of distinct.values()) {
    const a = holder.get(from);
    const b = holder.get(to);
    if (a === undefined || b === undefined) continue;
    const isOwn = a === from && b === to;
    if (isOwn) ownLines += 1;
    else if (a === b) continue;
    const key = JSON.stringify([a, b]);
    expected.set(key, (expected.get(key) ?? 0) + 1);
  }
  expect(ownLines + graph.omitted.edges).toBe(distinct.size);
  expect(
    new Map(graph.edges.map(({ from, to, weight }) => [JSON.stringify([from, to]), weight])),
  ).toEqual(expected);

  // R6: si caben todas y no se pide cerrar, no se cierra ni se oculta nada.
  const wantsClosed = [...asked.values()].includes("closed");
  if (universe.size <= 150 && !wantsClosed) expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });

  const listed = new Map(graph.groups.map(({ id, collapsed }) => [id, collapsed]));
  for (const [id, collapsed] of listed) expect(present.has(id)).toBe(collapsed);
  for (const [id, state] of asked) {
    if (listed.has(id)) expect(listed.get(id)).toBe(state === "closed");
  }

  const depth = (group: string) => group.slice(2).split("/").length;
  const visibleUnder = (group: string) =>
    ids.filter((id) =>
      id.startsWith("g:")
        ? id.slice(2).startsWith(`${group.slice(2)}/`)
        : under(id, group.slice(2)),
    ).length;
  const openGroups = [...listed].flatMap(([id, collapsed]) => (collapsed ? [] : [id]));
  if (asked.size === 0) {
    // R7: ninguna carpeta menos honda se cierra dejando abierta una más honda que ahorraría.
    for (const closed of closedNodes) {
      for (const open of openGroups) {
        if (depth(open) > depth(closed)) expect(visibleUnder(open)).toBeLessThanOrEqual(1);
      }
    }
    // Y no se oculta ninguna caja mientras quede una carpeta que cerrar.
    if (holder.size < universe.size) {
      for (const open of openGroups) expect(visibleUnder(open)).toBeLessThanOrEqual(1);
    }
  }
  // R8: con un solo grupo abierto a mano, mientras se recorte algo suyo, de fuera solo salen
  // carpetas cerradas, para poder abrirlas.
  const [first] = asked;
  if (asked.size === 1 && first?.[1] === "open") {
    const group = first[0].slice(2);
    const dropped = [...universe.keys()].some((id) => under(id, group) && !holder.has(id));
    if (dropped && listed.has(first[0])) {
      for (const id of ids) {
        expect(id.startsWith("g:") ? listed.get(id) === true : under(id, group)).toBe(true);
      }
    }
  }
}

const dirname = (path: string) => path.split("/").slice(0, -1).join("/");

const FOLDERS = [
  "",
  "a/",
  "a/b/",
  "a/b/c/d/e/f/g/h/",
  "a.ts/",
  "a-b/",
  "a b/",
  "á/é/",
  "😀/",
  "__proto__/",
  "constructor/x/",
  "z/y/x/",
];
const GROUP_IDS = [
  ...FOLDERS.filter(Boolean).map((folder) => `g:${folder.slice(0, -1)}`),
  "g:a/b/c",
  "g:z",
  "g:z/y",
  "g:no/existe",
  "g:",
];

describe("R6 a R10: juez propio", () => {
  const block = fc.record({
    folder: fc.constantFrom(...FOLDERS),
    count: fc.oneof(
      { weight: 3, arbitrary: fc.integer({ min: 1, max: 4 }) },
      { weight: 2, arbitrary: fc.integer({ min: 30, max: 200 }) },
    ),
    /** Cada archivo en su propia carpeta. */
    scattered: fc.boolean(),
  });
  const request = fc.oneof(
    { weight: 1, arbitrary: fc.constant([] as [string, "open" | "closed"][]) },
    {
      weight: 2,
      arbitrary: fc.array(
        fc.tuple(
          fc.constantFrom(...GROUP_IDS),
          fc.constantFrom<"open" | "closed">("open", "closed"),
        ),
        { minLength: 1, maxLength: 5 },
      ),
    },
  );
  const end = fc.tuple(fc.nat(), fc.nat(), fc.nat(), fc.boolean());

  it("R6 R7 R8 R9 R10: dependencias con paquetes, ambiguas y carpeta pedida", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(block, { maxLength: 7 }),
        fc.array(end, { maxLength: 120 }),
        request,
        fc.constantFrom(null, "a", "a/b", "z"),
        fc.boolean(),
        async (blocks, ends, wanted, folder, external) => {
          const paths = blocks.flatMap(({ folder, count, scattered }, i) =>
            Array.from({ length: count }, (_, j) =>
              scattered ? `${folder}d${i}-${j}/f.ts` : `${folder}${i}-${j}.ts`,
            ),
          );
          const pick = (n: number) => paths[n % paths.length] as string;
          const relations: Relation[] = [];
          const all: [string, string][] = [];
          const inScope = (path: string) => folder === null || path.startsWith(`${folder}/`);
          if (paths.length > 0) {
            for (const [a, b, c, ambiguous] of ends) {
              const from = pick(a);
              const to = ambiguous ? [pick(b), pick(c)] : [pick(b)];
              relations.push(imports(from, to, ambiguous ? "ambiguous" : "exact"));
              for (const one of to) {
                if (inScope(from) && inScope(one)) all.push([m(from), m(one)]);
              }
              const name = `pkg${c % 5}`;
              relations.push(importsPackage(from, name));
              if (external && inScope(from)) all.push([m(from), `x:${name}`]);
            }
          }
          const universe = new Map(
            paths.filter(inScope).map((path) => [m(path), dirname(path)] as const),
          );
          for (const [, to] of all) if (to.startsWith("x:")) universe.set(to, "");
          // La carpeta pedida no es un grupo: lo suyo va suelto.
          for (const [id, own] of universe) if (own === folder) universe.set(id, "");
          const groups = new Map(wanted);
          const model = project({ modules: paths, relations });

          judge(dependencies(model, { groups, folder, external }), universe, all, groups);
        },
      ),
      { numRuns: 250 },
    );
  }, 120_000);

  it.each([150, 151, 300, 5000])("R6 R9: %i módulos en tres repartos", (count) => {
    const layouts: Record<string, string[]> = {
      "una carpeta": many("solo/", count),
      "sin carpetas": many("", count),
      "una carpeta por archivo": Array.from({ length: count }, (_, i) => `d${i}/f.ts`),
      "carpetas de 1 dentro de una": Array.from({ length: count }, (_, i) => `r/d${i}/f.ts`),
    };
    for (const [name, paths] of Object.entries(layouts)) {
      const universe = new Map(paths.map((path) => [m(path), dirname(path)] as const));
      const lines: [string, string][] = paths.map((path, i) => [
        m(path),
        m(paths[(i * 7 + 1) % count] as string),
      ]);
      const model = project({
        modules: paths,
        relations: paths.map((path, i) => imports(path, paths[(i * 7 + 1) % count] as string)),
      });

      const graph = dependencies(model);

      judge(graph, universe, lines, new Map());
      expect(graph.nodes.length, name).toBeGreaterThan(0);
    }
  });

  it("R8: peticiones contradictorias y de padre cerrado con hijo abierto", () => {
    const paths = [...many("a/", 100), ...many("a/b/", 100), ...many("c/", 100)];
    const model = project({ modules: paths });
    const universe = new Map(paths.map((path) => [m(path), dirname(path)] as const));
    for (const groups of [
      new Map([
        ["g:a", "closed"],
        ["g:a/b", "open"],
        ["g:c", "open"],
      ] as const),
      new Map([
        ["g:a/b", "open"],
        ["g:a", "closed"],
      ] as const),
      new Map([
        ["g:a", "open"],
        ["g:a/b", "open"],
        ["g:c", "open"],
      ] as const),
    ]) {
      judge(dependencies(model, { groups }), universe, [], groups);
    }
  });
});

describe("R6 a R10: clases y llamadas", () => {
  const paths = [...many("a/", 120), ...many("a/b/", 80), ...many("c/", 60), ...many("", 10)];
  const asked = fc.array(
    fc.tuple(
      fc.constantFrom("g:a", "g:a/b", "g:c", "g:no"),
      fc.constantFrom<"open" | "closed">("open", "closed"),
    ),
    { maxLength: 4 },
  );
  const ends = fc.array(fc.tuple(fc.nat({ max: 269 }), fc.nat({ max: 269 })), { maxLength: 80 });

  it("R6 R9 R10: el mismo juez con las clases", async () => {
    await fc.assert(
      fc.asyncProperty(ends, asked, async (links, wanted) => {
        const id = (i: number) => s(paths[i] as string, "C");
        const model = project({
          modules: paths,
          symbols: paths.map((path) => symbol(path, "class", "C")),
          relations: links.map(([a, b]) => relation("extends", id(a), id(b))),
        });
        const universe = new Map(paths.map((path, i) => [id(i), dirname(path)] as const));
        const lines = links.map(([a, b]) => [id(a), id(b)] as const);
        const groups = new Map(wanted);

        judge(classes(model, { groups }), universe, lines, groups);
      }),
      { numRuns: 100 },
    );
  }, 60_000);

  it("R6 R17: en las llamadas, el origen está siempre y lo oculto cuadra", async () => {
    const id = (i: number) => s(paths[i] as string, "f");
    await fc.assert(
      fc.asyncProperty(ends, asked, fc.nat({ max: 269 }), async (links, wanted, origin) => {
        const model = project({
          modules: paths,
          symbols: paths.map((path) => symbol(path, "function", "f")),
          relations: [
            ...paths.map((_, i) => relation("calls", id(origin), id(i))),
            ...links.map(([a, b]) => relation("calls", id(a), id(b))),
          ],
        });

        const graph = calls(model, id(origin), { groups: new Map(wanted) });

        expect(graph.nodes.length).toBeLessThanOrEqual(150);
        expect(nodeIds(graph)).toContain(id(origin));
        const own = graph.nodes.filter(({ ref }) => ref !== null).length;
        expect(own + graph.omitted.nodes).toBe(paths.length);
        for (const edge of graph.edges) {
          expect(nodeIds(graph)).toContain(edge.from);
          expect(nodeIds(graph)).toContain(edge.to);
        }
      }),
      { numRuns: 100 },
    );
  }, 60_000);
});

function frozen<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) frozen(inner);
  }
  return value;
}

describe("R1: barajado y congelado", () => {
  const paths = [
    ...many("apps/web/src/", 70),
    ...many("apps/web/src/ui/", 60),
    ...many("apps/api/", 50),
    ...many("lib/", 3),
    "solo.ts",
  ];
  const pathAt = (i: number) => paths[i % paths.length] as string;
  const symbols = paths.flatMap((path) => [
    symbol(path, "class", "C"),
    symbol(path, "method", "C.a", { order: 1 }),
    symbol(path, "method", "C.b", { order: 1 }),
    symbol(path, "function", "f"),
  ]);
  const relations: Relation[] = paths.flatMap((path, i) => [
    imports(path, pathAt(i * 3 + 1)),
    imports(path, [pathAt(i * 3 + 1), pathAt(i + 5)]),
    importsPackage(path, `pkg${i % 4}`),
    relation("extends", s(path, "C"), s(pathAt(i + 1), "C")),
    relation("calls", s(path, "f"), s(pathAt(i * 5 + 2), "f")),
    relation("calls", s(path, "f"), [s(pathAt(i + 2), "f"), s(pathAt(i + 9), "f")]),
    relation("calls", s(path, "f"), s(pathAt(i + 9), "f")),
  ]);
  const base = project({
    modules: paths,
    symbols,
    relations,
    manifests: ["apps/web/package.json", "apps/api/package.json", "lib/package.json"],
    services: ["db", "cache", "db"],
    endpoints: [{ at: relations[0]?.at as never }],
    tables: ["apps/api/f0001.ts"],
  });
  const scope = { folder: null, tests: false, groups: new Map() };
  const requests: DiagramRequest[] = [
    { kind: "dependencies", external: true, ...scope },
    { kind: "classes", related: true, ...scope },
    {
      kind: "calls",
      from: s("lib/f0000.ts", "f"),
      depth: 4,
      direction: "both",
      possible: true,
      ...scope,
    },
    { kind: "architecture", tests: true },
  ];

  it("R1: los cuatro grafos y los ciclos, iguales con el modelo barajado y sin modificarlo", async () => {
    frozen(base);
    const expected = requests.map((request) => buildDiagram(base, request));
    const cycles = cyclesOf(base);
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 2_000_000 }), async (seed) => {
        let state = seed;
        const shuffle = <T>(list: readonly T[]) => {
          const copy = [...list];
          for (let i = copy.length - 1; i > 0; i -= 1) {
            state = (state * 48_271) % 2_147_483_647;
            const j = state % (i + 1);
            [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
          }
          return copy;
        };
        const model = frozen<ProjectModel>({
          ...base,
          files: shuffle(base.files),
          modules: shuffle(base.modules),
          symbols: shuffle(base.symbols),
          relations: shuffle(base.relations),
        });
        expect(requests.map((request) => buildDiagram(model, request))).toEqual(expected);
        expect(cyclesOf(model)).toEqual(cycles);
      }),
      { numRuns: 25 },
    );
  }, 60_000);
});

describe("ciclos en el límite", () => {
  it("R12 R13: con ambiguas de varios destinos, solo cuenta lo seguro", async () => {
    const names = Array.from({ length: 6 }, (_, i) => `d${i % 2}/${i}.ts`);
    const index = fc.nat({ max: names.length - 1 });
    const link = fc.record({
      from: index,
      to: fc.uniqueArray(index, { minLength: 1, maxLength: 3 }),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(link, { maxLength: 14 }), async (links) => {
        const model = project({
          modules: names,
          relations: links.map(({ from, to }) =>
            imports(
              names[from] as string,
              to.length === 1
                ? (names[to[0] as number] as string)
                : to.map((i) => names[i] as string),
            ),
          ),
        });
        const sure = links.filter(({ to }) => to.length === 1);
        const reaches = (a: number, b: number) => {
          const queue = sure.filter(({ from }) => from === a).map(({ to }) => to[0] as number);
          const seen = new Set(queue);
          for (const node of queue) {
            for (const { from, to } of sure) {
              if (from === node && !seen.has(to[0] as number)) {
                seen.add(to[0] as number);
                queue.push(to[0] as number);
              }
            }
          }
          return seen.has(b);
        };
        const expected = new Set<string>();
        for (const [a] of names.entries()) {
          if (!reaches(a, a)) continue;
          const mates = names.filter((_, b) => reaches(a, b) && reaches(b, a));
          expected.add(mates.map(m).sort().join(" "));
        }

        expect(
          cyclesOf(model)
            .map((cycle) => cycle.join(" "))
            .sort(),
        ).toEqual([...expected].sort());

        // Con las dos carpetas cerradas: la línea junta, marcada si alguna de las suyas lo está.
        const graph = dependencies(model, {
          groups: new Map([
            ["g:d0", "closed"],
            ["g:d1", "closed"],
          ]),
        });
        for (const edge of graph.edges) {
          const marked = sure.some(({ from, to }) => {
            const b = to[0] as number;
            return (
              `g:d${from % 2}` === edge.from &&
              `g:d${b % 2}` === edge.to &&
              reaches(from, b) &&
              reaches(b, from)
            );
          });
          expect(edge.inCycle).toBe(marked);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("R22: una cadena de 100.000 módulos cerrada no desborda la pila", () => {
    const paths = Array.from({ length: 100_000 }, (_, i) => `m${100_000 + i}.ts`);
    const model = project({
      modules: paths,
      relations: paths.map((path, i) => imports(path, paths[(i + 1) % paths.length] as string)),
    });

    const cycles = cyclesOf(model);

    expect(cycles.map((cycle) => cycle.length)).toEqual([100_000]);
    expect(dependencies(model).nodes).toHaveLength(150);
  }, 60_000);
});

describe("clases y llamadas en el límite", () => {
  it("R14: herencia en círculo y consigo misma, con líneas y sin colgarse", () => {
    const model = project({
      modules: ["a.ts"],
      symbols: ["A", "B", "C"].map((name) => symbol("a.ts", "class", name)),
      relations: [
        relation("extends", s("a.ts", "A"), s("a.ts", "B")),
        relation("extends", s("a.ts", "B"), s("a.ts", "C")),
        relation("extends", s("a.ts", "C"), s("a.ts", "A")),
        relation("implements", s("a.ts", "A"), s("a.ts", "A")),
      ],
    });
    const graph = classes(model, { related: true });

    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toHaveLength(4);
    expect(graph.edges.some(({ inCycle }) => inCycle)).toBe(false);
  });

  it("R14: 10.000 miembros son 12 filas y «y 9988 más», y las sobrecargas salen las dos", () => {
    const members = Array.from({ length: 10_000 }, (_, i) =>
      symbol("a.ts", "method", `A.m${i}`, { order: i, signature: `m${i}()` }),
    );
    const overloads = [0, 1].map((n) => ({
      ...symbol("a.ts", "method", "B.f", { order: n, signature: `f(x${n})` }),
      id: `s:a.ts#B.f~${n}`,
    }));
    const model = project({
      modules: ["a.ts"],
      symbols: [
        symbol("a.ts", "class", "A"),
        symbol("a.ts", "class", "B"),
        ...[...members].reverse(),
        ...overloads,
      ],
    });
    const [a, b] = classes(model).nodes;

    expect(a?.rows).toHaveLength(13);
    expect(a?.rows.slice(0, 2)).toEqual(["m0()", "m1()"]);
    expect(a?.rows.at(-1)).toBe("y 9988 más");
    expect(b?.rows).toEqual(["f(x0)", "f(x1)"]);
  });

  it("R14: una firma escrita en varias líneas, con CRLF y BOM, da filas de una línea", async () => {
    const code = [
      "\uFEFFexport class A {",
      "  public f(",
      "    first: string, // uno",
      "    second: {",
      "      a: number;",
      "    },",
      "  ): void {}",
      "  private g = (",
      "    x: number,",
      "  ) => x;",
      "  h:",
      "    | string",
      "    | number = 1;",
      "}",
    ].join("\r\n");
    const { model } = await analyze({ "a.ts": code });

    const rows = classes(model).nodes[0]?.rows ?? [];

    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).not.toMatch(/[\r\n\u2028\uFEFF]/);
      expect(row.length).toBeLessThanOrEqual(80);
    }
  });

  it("R16 R18: profundidad de 1 a 4 en las tres direcciones, contra un recorrido ingenuo", async () => {
    const names = Array.from({ length: 9 }, (_, i) => `f${i}`);
    const index = fc.nat({ max: names.length - 1 });
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(index, index), { maxLength: 22 }),
        fc.constantFrom(1 as const, 2 as const, 3 as const, 4 as const),
        fc.constantFrom("callees" as const, "callers" as const, "both" as const),
        async (links, depth, direction) => {
          const model = project({
            modules: ["a.ts"],
            symbols: names.map((name) => symbol("a.ts", "function", name)),
            relations: links.map(([a, b]) =>
              relation("calls", s("a.ts", `f${a}`), s("a.ts", `f${b}`)),
            ),
          });
          const walk = (pairs: [number, number][]) => {
            let reached = new Set([0]);
            for (let step = 0; step < depth; step += 1) {
              const next = new Set(reached);
              for (const [a, b] of pairs) if (reached.has(a)) next.add(b);
              reached = next;
            }
            return reached;
          };
          const expected = new Set([
            0,
            ...(direction === "callers" ? [] : walk(links)),
            ...(direction === "callees" ? [] : walk(links.map(([a, b]) => [b, a]))),
          ]);
          const id = (i: number) => s("a.ts", `f${i}`);
          const lines = new Set(
            links
              .filter(([a, b]) => expected.has(a) && expected.has(b))
              .map(([a, b]) => `${id(a)} -> ${id(b)} calls`),
          );

          const graph = calls(model, id(0), { depth, direction });

          expect(nodeIds(graph)).toEqual([...expected].sort().map(id));
          expect(edgeLines(graph).sort()).toEqual([...lines].sort());
          expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
        },
      ),
      { numRuns: 300 },
    );
  });

  it("R4 R16: desde un archivo de prueba sale vacío si no se piden las pruebas", () => {
    const model = project({
      modules: ["a.ts", "tests/a.ts"],
      symbols: [symbol("a.ts", "function", "f"), symbol("tests/a.ts", "function", "t")],
      relations: [relation("calls", s("tests/a.ts", "t"), s("a.ts", "f"))],
    });

    expect(calls(model, s("tests/a.ts", "t")).nodes).toEqual([]);
    expect(calls(model, s("tests/a.ts", "t"), { tests: true }).nodes).toHaveLength(2);
    expect(calls(model, s("a.ts", "f"), { direction: "callers" }).nodes).toHaveLength(1);
  });
});

describe("arquitectura en el límite", () => {
  it("R19: un `src` dentro de `src` y un solo manifiesto en la raíz", () => {
    const model = project({
      modules: ["src/src/a.ts", "src/api/b.ts", "src/c.ts"],
      manifests: ["package.json"],
    });

    expect(nodeIds(architecture(model))).toEqual(["p:src", "p:src/api", "p:src/src"]);
  });

  it("R19 R20: una parte dentro de otra se queda con lo suyo", () => {
    const model = project({
      modules: ["a/x.ts", "a/b/y.ts", "a/bc/z.ts"],
      relations: [imports("a/x.ts", "a/b/y.ts"), imports("a/bc/z.ts", "a/b/y.ts")],
      manifests: ["a/package.json", "a/b/package.json"],
    });
    const graph = architecture(model);

    expect(nodeIds(graph)).toEqual(["p:a", "p:a/b"]);
    expect(edgeLines(graph)).toEqual(["p:a -> p:a/b x2"]);
  });

  it("R6 R21: 10.000 servicios de Docker no pasan de 150 cajas y cuentan lo oculto", () => {
    const services = Array.from({ length: 10_000 }, (_, i) => `s${i}`);
    const graph = architecture(project({ modules: ["x/a.ts"], services }));

    expect(graph.nodes).toHaveLength(150);
    expect(graph.nodes.length + graph.omitted.nodes).toBe(10_001);
    expect(graph.edges).toEqual([]);
  });

  it("R19: muchos servicios de Docker no hacen desaparecer las partes del proyecto", () => {
    const model = project({
      modules: ["packages/a/x.ts", "packages/b/y.ts", "packages/c/z.ts"],
      manifests: ["a", "b", "c"].map((name) => `packages/${name}/package.json`),
      services: Array.from({ length: 160 }, (_, i) => `s${i}`),
    });

    const parts = nodeLines(architecture(model)).filter((line) => !line.startsWith("d:"));

    expect(parts).not.toEqual([]);
  });

  it("un proyecto guardado con 200.000 servicios no hace que lance", () => {
    const services = Array.from({ length: 200_000 }, (_, i) => `s${i}`);
    const model = project({ modules: ["compose.yaml"], services });
    expect(readStoredProject({ model, sources: [] }).ok).toBe(true);

    expect(() => architecture(model)).not.toThrow();
  }, 60_000);
});

describe("R22: peores casos", () => {
  const measured = (name: string, model: ProjectModel, requests: DiagramRequest[]) => {
    for (const request of requests) {
      // La primera, sin contar: es la que compila.
      buildDiagram(model, request);
      const start = performance.now();
      const graph = buildDiagram(model, request);
      const time = performance.now() - start;
      console.log(`${name} ${request.kind}: ${Math.round(time)} ms`);
      expect(graph.nodes.length).toBeLessThanOrEqual(150);
      expect(time).toBeLessThan(ONE_SECOND);
    }
  };
  const scope = { folder: null, tests: false, groups: new Map() };
  const both = (from: string): DiagramRequest => ({
    kind: "calls",
    from,
    depth: 4,
    direction: "both",
    possible: true,
    ...scope,
  });

  it("un símbolo con 100.000 llamadas", () => {
    const names = Array.from({ length: 99_999 }, (_, i) => `f${i}`);
    const hub = s("a.ts", "hub");
    const model = project({
      modules: ["a.ts"],
      symbols: ["hub", ...names].map((name) => symbol("a.ts", "function", name)),
      relations: [
        ...names.map((name) => relation("calls", hub, s("a.ts", name))),
        ...names.slice(0, 50_000).map((name) => relation("calls", s("a.ts", name), hub)),
      ],
    });

    measured("100.000 llamadas", model, [both(hub)]);
  }, 60_000);

  it("un módulo que importan 5.000", () => {
    const paths = many("src/", 5000);
    const model = project({
      modules: [...paths, "hub.ts"],
      relations: paths.map((path) => imports(path, "hub.ts")),
    });

    measured("5.000 importadores", model, [
      { kind: "dependencies", external: false, ...scope },
      { kind: "dependencies", external: false, ...scope, groups: new Map([["g:src", "open"]]) },
      { kind: "architecture", tests: false },
    ]);
  }, 60_000);

  it("5.000 rutas y nombres de 20.000 caracteres", () => {
    const base = "a".repeat(20_000);
    const paths = Array.from({ length: 5000 }, (_, i) => `${base}/${10_000 + i}.ts`);
    const model = project({
      modules: paths.map((path) => moduleOf(path)),
      symbols: paths.slice(0, 200).map((path) => symbol(path, "class", `N${"n".repeat(20_000)}`)),
      relations: paths.map((path, i) => imports(path, paths[(i + 1) % paths.length] as string)),
    });

    measured("nombres largos", model, [
      { kind: "dependencies", external: false, ...scope },
      { kind: "classes", related: false, ...scope },
      { kind: "architecture", tests: false },
    ]);
  }, 120_000);

  it("una escalera de 5.000 carpetas con dos archivos en cada una", () => {
    const paths = Array.from({ length: 5000 }, (_, i) =>
      i < 2500 ? `${"a/".repeat(i + 1)}f.ts` : `${"a/".repeat(i - 2499)}g.ts`,
    );
    const model = project({ modules: paths });

    measured("escalera doble", model, [{ kind: "dependencies", external: false, ...scope }]);
  }, 120_000);

  it("5.000 manifiestos y 100.000 miembros en una clase", () => {
    const paths = Array.from({ length: 5000 }, (_, i) => `p${i}/a.ts`);
    const model = project({
      modules: paths,
      manifests: paths.map((_, i) => `p${i}/package.json`),
      symbols: [
        symbol("p0/a.ts", "class", "A"),
        ...Array.from({ length: 99_999 }, (_, i) =>
          symbol("p0/a.ts", "method", `A.m${i}`, { order: 99_999 - i }),
        ),
      ],
    });

    measured("muchos", model, [
      { kind: "architecture", tests: false },
      { kind: "classes", related: false, ...scope },
    ]);
  }, 120_000);
});
