// R19 a R21 de la 2.5.
import { describe, expect, it } from "vitest";
import {
  architecture,
  edgeLines,
  groupLines,
  imports,
  importsPackage,
  moduleOf,
  nodeIds,
  nodeLines,
  project,
} from "./diagram-helpers";
import { at } from "./readme-helpers";

const monorepo = () =>
  project({
    manifests: ["package.json", "apps/web/package.json", "packages/engine/package.json"],
    modules: [
      "apps/web/src/a.ts",
      "apps/web/src/b.ts",
      "packages/engine/src/c.ts",
      moduleOf("packages/engine/src/d.py", "python"),
      "packages/engine/c.test.ts",
    ],
    relations: [
      imports("apps/web/src/a.ts", "packages/engine/src/c.ts"),
      imports("apps/web/src/b.ts", "packages/engine/src/c.ts"),
      imports("apps/web/src/b.ts", "packages/engine/src/d.py", "inferred"),
      imports("packages/engine/src/c.ts", "apps/web/src/a.ts"),
      imports("apps/web/src/a.ts", "apps/web/src/b.ts"),
      importsPackage("apps/web/src/a.ts", "react"),
    ],
    endpoints: [{ at: at("apps/web/src/a.ts") }],
    tables: ["packages/engine/schema.prisma", "db/schema.sql"],
  });

describe("arquitectura", () => {
  it("R19 y R20: una caja por carpeta con manifiesto y una línea por sentido", () => {
    const graph = architecture(monorepo());

    expect(graph.kind).toBe("architecture");
    expect(nodeIds(graph)).toEqual(["p:", "p:apps/web", "p:packages/engine"]);
    expect(graph.nodes.map(({ label }) => label)).toEqual([
      "Raíz del proyecto",
      "apps/web",
      "packages/engine",
    ]);
    expect(graph.nodes.map(({ rows }) => rows)).toEqual([
      // La tabla que no es de ninguna parte.
      ["Tablas: 1"],
      ["Lenguajes: TypeScript", "Módulos: 2", "Endpoints: 1"],
      ["Lenguajes: Python, TypeScript", "Módulos: 2", "Tablas: 1"],
    ]);
    expect(
      graph.nodes.every(
        ({ ref, weight, groupId }) => ref === null && weight === 1 && groupId === null,
      ),
    ).toBe(true);
    // Los ciclos entre partes no se marcan.
    expect(edgeLines(graph)).toEqual([
      "p:apps/web -> p:packages/engine x3",
      "p:packages/engine -> p:apps/web",
    ]);
    expect(graph.groups).toEqual([]);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
  });

  it("con las pruebas pedidas, cuentan", () => {
    const graph = architecture(monorepo(), true);

    expect(graph.nodes[2]?.rows).toContain("Módulos: 3");
  });

  it("con un solo manifiesto, las carpetas de primer nivel con código", () => {
    const graph = architecture(
      project({
        manifests: ["package.json"],
        modules: ["server.ts", "api/a.ts", "api/deep/b.ts", "web/c.ts"],
        relations: [imports("server.ts", "api/a.ts"), imports("api/a.ts", "api/deep/b.ts")],
        tables: ["prisma/schema.prisma"],
      }),
    );

    expect(nodeIds(graph)).toEqual(["p:", "p:api", "p:web"]);
    expect(graph.nodes[0]?.rows).toEqual(["Lenguajes: TypeScript", "Módulos: 1", "Tablas: 1"]);
    expect(edgeLines(graph)).toEqual(["p: -> p:api"]);
  });

  it("dentro de `src` si todo el código está ahí", () => {
    const graph = architecture(
      project({
        manifests: ["package.json"],
        modules: ["src/app.ts", "src/data/a.ts", "src/routes/x/b.ts"],
        relations: [imports("src/app.ts", "src/data/a.ts")],
        tables: ["prisma/schema.prisma"],
      }),
    );

    expect(nodeIds(graph)).toEqual(["p:", "p:src", "p:src/data", "p:src/routes"]);
    expect(graph.nodes.map(({ label }) => label)).toEqual([
      "Raíz del proyecto",
      "src",
      "src/data",
      "src/routes",
    ]);
    expect(edgeLines(graph)).toEqual(["p:src -> p:src/data"]);
  });

  it("un manifiesto saltado, de prueba o que no es de proyecto no hace parte", () => {
    const model = project({
      manifests: ["package.json", "a/package-lock.json", "tests/package.json", "b/package.json"],
      modules: ["a/x.ts", "b/y.ts"],
    });
    for (const file of model.files) {
      if (file.path === "b/package.json") file.status = { kind: "skipped", reason: "gitignore" };
    }

    expect(nodeIds(architecture(model))).toEqual(["p:a", "p:b"]);
  });

  it.each(["pyproject.toml", "App.csproj", "requirements-dev.txt"])(
    "`%s` también declara una parte",
    (name) => {
      const graph = architecture(
        project({
          manifests: [`x/y/${name}`, "package.json"],
          modules: ["x/y/a.py", "b.py"],
        }),
      );

      expect(nodeIds(graph)).toEqual(["p:", "p:x/y"]);
    },
  );

  it("R21: los servicios de Docker, en un grupo aparte y sin líneas", () => {
    const graph = architecture(
      project({ modules: ["api/a.ts"], services: ["db", "constructor", "__proto__"] }),
    );

    expect(nodeLines(graph)).toEqual([
      "d:__proto__ en docker",
      "d:constructor en docker",
      "d:db en docker",
      "p:api",
    ]);
    expect(groupLines(graph)).toEqual(["docker"]);
    expect(graph.groups[0]).toEqual({
      id: "docker",
      label: "Servicios de Docker",
      collapsed: false,
    });
    expect(graph.nodes[2]).toMatchObject({ label: "db", rows: [], ref: null });
    expect(graph.edges).toEqual([]);
  });

  it("con más de 150 partes, se agrupan por la carpeta que las contiene", () => {
    const names = Array.from({ length: 200 }, (_, i) => `p${String(i).padStart(3, "0")}`);
    const graph = architecture(
      project({
        manifests: names.map((name) => `packages/${name}/package.json`),
        modules: names.map((name) => `packages/${name}/a.ts`),
        relations: [imports("packages/p000/a.ts", "packages/p001/a.ts")],
      }),
    );

    expect(nodeLines(graph)).toEqual(["g:packages x200"]);
    expect(graph.omitted).toEqual({ nodes: 200, edges: 1 });
  });

  it("sin nada, vacío", () => {
    expect(architecture(project({}))).toEqual({
      kind: "architecture",
      nodes: [],
      groups: [],
      edges: [],
      omitted: { nodes: 0, edges: 0 },
    });
  });

  it("R19: un manifiesto en una carpeta sin código no cuenta", () => {
    const graph = architecture(
      project({
        manifests: ["package.json", "docs/requirements.txt"],
        modules: ["api/a.ts", "web/b.ts"],
        tables: ["docs/schema.sql"],
      }),
    );

    expect(nodeIds(graph)).toEqual(["p:", "p:api", "p:web"]);
    expect(graph.nodes[0]?.rows).toEqual(["Tablas: 1"]);
  });

  it("un archivo suelto en la raíz no quita la regla de `src`", () => {
    const graph = architecture(
      project({
        manifests: ["package.json"],
        modules: ["vite.config.ts", "src/data/a.ts", "src/routes/b.ts"],
      }),
    );

    expect(nodeIds(graph)).toEqual(["p:", "p:src/data", "p:src/routes"]);
  });

  it("R19: ni ejemplos ni datos de prueba son partes, salvo que se pidan las pruebas", () => {
    const model = project({
      manifests: [
        "a/package.json",
        "b/package.json",
        "fixtures/x/package.json",
        "examples/y/package.json",
      ],
      modules: [
        "a/x.ts",
        "b/y.ts",
        "fixtures/x/a.ts",
        "examples/y/a.ts",
        // Dentro del código, `templates` es una carpeta más.
        "a/templates/t.ts",
      ],
      endpoints: [{ at: at("fixtures/x/a.ts") }],
    });

    const graph = architecture(model);

    expect(nodeIds(graph)).toEqual(["p:a", "p:b"]);
    expect(graph.nodes[0]?.rows).toEqual(["Lenguajes: TypeScript", "Módulos: 2"]);
    expect(nodeIds(architecture(model, true))).toEqual([
      "p:a",
      "p:b",
      "p:examples/y",
      "p:fixtures/x",
    ]);
  });

  it("R5b: partes, servicios y carpetas dicen qué son y dónde están", () => {
    const graph = architecture(
      project({
        manifests: ["a/package.json"],
        modules: ["a/x.ts", "b.ts"],
        services: ["db"],
      }),
    );

    expect(graph.nodes.map(({ id, type, path }) => [id, type, path])).toEqual([
      ["d:db", "service", "compose.yaml"],
      ["p:", "part", null],
      ["p:a", "part", "a"],
    ]);
  });

  it("R6: los servicios no hacen agrupar partes que caben", () => {
    const names = Array.from({ length: 140 }, (_, i) => `p${String(i).padStart(3, "0")}`);
    const graph = architecture(
      project({
        manifests: names.map((name) => `packages/${name}/package.json`),
        modules: names.map((name) => `packages/${name}/a.ts`),
        services: Array.from({ length: 30 }, (_, i) => `s${i}`),
      }),
    );

    expect(graph.nodes.filter(({ type }) => type === "part")).toHaveLength(140);
    expect(graph.nodes.filter(({ type }) => type === "service")).toHaveLength(10);
    expect(graph.omitted.nodes).toBe(20);
  });
});
