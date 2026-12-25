// R1 a R5 y R11 de la 2.5.
import { describe, expect, it } from "vitest";
import { MAX_DIAGRAM_NODES } from "../src";
import {
  dependencies,
  edgeLines,
  groupLines,
  imports,
  importsPackage,
  m,
  nodeIds,
  nodeLines,
  project,
} from "./diagram-helpers";

const MODULES = ["src/app.ts", "src/data/store.ts", "server.ts"];

const small = () =>
  project({
    modules: MODULES,
    relations: [
      imports("server.ts", "src/app.ts"),
      imports("src/app.ts", "src/data/store.ts"),
      importsPackage("src/app.ts", "express"),
    ],
  });

describe("dependencias", () => {
  it("el tope es 150", () => {
    expect(MAX_DIAGRAM_NODES).toBe(150);
  });

  it("da una caja por módulo y una línea por import, con sus carpetas", () => {
    const graph = dependencies(small());

    expect(graph.kind).toBe("dependencies");
    expect(nodeLines(graph)).toEqual([
      "m:server.ts",
      "m:src/app.ts en g:src",
      "m:src/data/store.ts en g:src/data",
    ]);
    expect(graph.nodes[1]).toMatchObject({ label: "app", rows: [], ref: m("src/app.ts") });
    expect(groupLines(graph)).toEqual(["g:src", "g:src/data"]);
    expect(graph.groups.map(({ label }) => label)).toEqual(["src", "src/data"]);
    expect(edgeLines(graph)).toEqual([
      "m:server.ts -> m:src/app.ts",
      "m:src/app.ts -> m:src/data/store.ts",
    ]);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
    expect(new Set(graph.edges.map(({ id }) => id)).size).toBe(2);
  });

  it("una carpeta sin cajas propias y con una sola dentro no es un grupo aparte", () => {
    const graph = dependencies(project({ modules: ["packages/core/src/a.ts"] }));

    expect(groupLines(graph)).toEqual(["g:packages/core/src"]);
  });

  it("R1: no depende del orden en que llegan módulos y relaciones, ni cambia el modelo", () => {
    const model = small();
    const before = JSON.stringify(model);
    const reversed = {
      ...model,
      modules: [...model.modules].reverse(),
      relations: [...model.relations].reverse(),
      files: [...model.files].reverse(),
    };

    expect(dependencies(reversed, { external: true })).toEqual(
      dependencies(model, { external: true }),
    );
    expect(JSON.stringify(model)).toBe(before);
  });

  it("R2: dos iguales son una línea, con la confianza más segura", () => {
    const graph = dependencies(
      project({
        modules: ["a.ts", "b.ts", "c.ts"],
        relations: [
          imports("a.ts", ["b.ts", "c.ts"]),
          imports("a.ts", "b.ts", "inferred"),
          imports("a.ts", "b.ts", "exact"),
          imports("a.ts", "b.ts", "inferred"),
        ],
      }),
    );

    expect(edgeLines(graph)).toEqual(["m:a.ts -> m:b.ts", "m:a.ts -> m:c.ts ambiguous"]);
  });

  it("R3: una ambigua da una línea a cada destino, marcada como tal", () => {
    const graph = dependencies(
      project({
        modules: ["a.ts", "b.ts", "c.ts"],
        relations: [imports("a.ts", ["b.ts", "c.ts"])],
      }),
    );

    expect(edgeLines(graph)).toEqual(["m:a.ts -> m:b.ts ambiguous", "m:a.ts -> m:c.ts ambiguous"]);
  });

  it("R4: ni pruebas ni paquetes externos si no se piden", () => {
    const model = project({
      modules: ["a.ts", "a.test.ts"],
      relations: [
        imports("a.test.ts", "a.ts"),
        importsPackage("a.ts", "express"),
        importsPackage("a.test.ts", "vitest"),
      ],
    });

    expect(nodeIds(dependencies(model))).toEqual(["m:a.ts"]);
    expect(dependencies(model).omitted).toEqual({ nodes: 0, edges: 0 });
    expect(nodeIds(dependencies(model, { tests: true }))).toEqual(["m:a.test.ts", "m:a.ts"]);
    expect(nodeIds(dependencies(model, { external: true }))).toEqual(["m:a.ts", "x:express"]);
    expect(edgeLines(dependencies(model, { external: true, tests: true }))).toEqual([
      "m:a.test.ts -> m:a.ts",
      "m:a.test.ts -> x:vitest",
      "m:a.ts -> x:express",
    ]);
  });

  it("R11: una caja por paquete, aunque lo importen dos módulos", () => {
    const graph = dependencies(
      project({
        modules: ["a.ts", "b.ts"],
        relations: [importsPackage("a.ts", "zod"), importsPackage("b.ts", "zod")],
      }),
      { external: true },
    );

    expect(graph.nodes.at(-1)).toMatchObject({
      id: "x:zod",
      label: "zod",
      ref: null,
      groupId: null,
      weight: 1,
    });
    expect(edgeLines(graph)).toEqual(["m:a.ts -> x:zod", "m:b.ts -> x:zod"]);
  });

  it("R5: limitado a una carpeta, lo de fuera no sale ni cuenta", () => {
    const model = project({
      modules: ["src/a.ts", "src/lib/b.ts", "src-old/c.ts", "d.ts"],
      relations: [
        imports("src/a.ts", "src/lib/b.ts"),
        imports("src/a.ts", "d.ts"),
        imports("src-old/c.ts", "src/a.ts"),
        importsPackage("d.ts", "express"),
      ],
    });
    const graph = dependencies(model, { folder: "src", external: true });

    expect(nodeLines(graph)).toEqual(["m:src/a.ts", "m:src/lib/b.ts en g:src/lib"]);
    expect(edgeLines(graph)).toEqual(["m:src/a.ts -> m:src/lib/b.ts"]);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
  });

  it.each(["nada", "src/a.ts", "sr"])("una carpeta pedida que no existe (%s), vacío", (folder) => {
    const graph = dependencies(project({ modules: ["src/a.ts"] }), { folder });

    expect(graph).toEqual({
      kind: "dependencies",
      nodes: [],
      groups: [],
      edges: [],
      omitted: { nodes: 0, edges: 0 },
    });
  });

  it("sin módulos, vacío", () => {
    expect(dependencies(project({}))).toMatchObject({
      nodes: [],
      edges: [],
      omitted: { nodes: 0, edges: 0 },
    });
  });

  it("nombres como `__proto__` y `constructor` son una caja más", () => {
    const graph = dependencies(
      project({
        modules: ["__proto__/constructor", "constructor", "toString"],
        relations: [
          imports("constructor", "__proto__/constructor"),
          importsPackage("toString", "__proto__"),
        ],
      }),
      { external: true },
    );

    expect(nodeLines(graph)).toEqual([
      "m:__proto__/constructor en g:__proto__",
      "m:constructor",
      "m:toString",
      "x:__proto__",
    ]);
    expect(edgeLines(graph)).toEqual([
      "m:constructor -> m:__proto__/constructor",
      "m:toString -> x:__proto__",
    ]);
  });

  it("un destino que no está en el modelo no da línea", () => {
    const graph = dependencies(
      project({ modules: ["a.ts"], relations: [imports("a.ts", "no.ts")] }),
    );

    expect(graph.edges).toEqual([]);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
  });

  it("R11: `fs`, `node:fs` y `fs/promises` son el mismo paquete; las direcciones no son paquetes", () => {
    const outside = (name: string) => ({
      ...importsPackage("a.ts", "x"),
      targets: [{ kind: "external" as const, name, packageName: null }],
    });
    const graph = dependencies(
      project({
        modules: ["a.ts"],
        relations: [
          ...["fs", "node:fs", "fs/promises", "node:fs/promises"].map(outside),
          ...["https://esm.sh/react", "data:text/javascript,0", "blob:x"].map(outside),
          outside("bun:test"),
        ],
      }),
      { external: true },
    );

    expect(nodeIds(graph)).toEqual(["m:a.ts", "x:bun:test", "x:fs"]);
    expect(edgeLines(graph)).toEqual(["m:a.ts -> x:bun:test", "m:a.ts -> x:fs"]);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
  });

  it("R5b: cada caja dice qué es y dónde está", () => {
    const model = small();

    expect(
      dependencies(model, { external: true }).nodes.map(({ type, path }) => [type, path]),
    ).toEqual([
      ["module", "server.ts"],
      ["module", "src/app.ts"],
      ["module", "src/data/store.ts"],
      ["package", null],
    ]);
    expect(dependencies(model, { groups: new Map([["g:src", "closed"]]) }).nodes[0]).toMatchObject({
      id: "g:src",
      type: "folder",
      path: "src",
    });
  });
});
