// El diagrama de entidades (R11 y R14 de la 2.6).
import { describe, expect, it } from "vitest";
import {
  buildDiagram,
  type DataEntity,
  type DiagramGraph,
  type DiagramRequest,
  type EntityField,
  type EntityRelation,
  type ProjectModel,
} from "../src";
import { project } from "./diagram-helpers";
import { at } from "./readme-helpers";

const field = (name: string, type = "int", primaryKey = false): EntityField => ({
  name,
  type,
  nullable: false,
  primaryKey,
  unique: false,
});

const to = (
  toEntity: string,
  fromFields: string[],
  cardinality: EntityRelation["cardinality"] = "one-to-many",
): EntityRelation => ({
  toEntity,
  fromFields,
  toFields: fromFields.map(() => "id"),
  cardinality,
});

const entity = (
  path: string,
  name: string,
  fields: EntityField[] = [],
  relations: EntityRelation[] = [],
): DataEntity => ({
  name,
  source: path.endsWith(".prisma") ? "prisma" : "sql",
  fields,
  relations,
  at: at(path),
});

const model = (entities: DataEntity[]): ProjectModel => ({ ...project({}), entities });

const draw = (
  entities: DataEntity[],
  rest: Partial<Extract<DiagramRequest, { kind: "entities" }>> = {},
): DiagramGraph =>
  buildDiagram(model(entities), {
    kind: "entities",
    folder: null,
    tests: false,
    groups: new Map(),
    ...rest,
  });

const lines = (graph: DiagramGraph) =>
  graph.edges.map(({ from, to: end, kind, label }) => `${from} -> ${end} ${kind} ${label}`);

describe("diagrama de entidades", () => {
  it("R14: una caja por tabla, con la clave y la ajena señaladas, y una línea por relación", () => {
    const graph = draw([
      entity(
        "s.sql",
        "posts",
        [field("id", "int", true), field("author_id"), field("reviewer_id"), field("note", "")],
        [to("users", ["author_id"]), to("users", ["reviewer_id"], "one-to-one")],
      ),
      entity("s.sql", "users", [field("id", "int", true)]),
    ]);

    expect(graph.kind).toBe("entities");
    expect(graph.nodes).toEqual([
      {
        id: "e:s.sql#posts",
        label: "posts",
        rows: ["id: int · PK", "author_id: int · FK", "reviewer_id: int · FK", "note"],
        groupId: null,
        ref: null,
        weight: 1,
        type: "entity",
        path: "s.sql",
      },
      expect.objectContaining({ id: "e:s.sql#users", rows: ["id: int · PK"] }),
    ]);
    expect(lines(graph)).toEqual([
      "e:s.sql#posts -> e:s.sql#users one-to-many author_id",
      "e:s.sql#posts -> e:s.sql#users one-to-one reviewer_id",
    ]);
    expect(graph.edges.map(({ weight, confidence }) => [weight, confidence])).toEqual([
      [1, "exact"],
      [1, "exact"],
    ]);
    expect(graph.omitted).toEqual({ nodes: 0, edges: 0 });
  });

  it("dos relaciones sin columnas entre las mismas tablas son dos líneas, sin etiqueta", () => {
    const many = to("b", [], "many-to-many");

    expect(
      lines(draw([entity("s.prisma", "a", [], [many, many]), entity("s.prisma", "b")])),
    ).toEqual([
      "e:s.prisma#a -> e:s.prisma#b many-to-many null",
      "e:s.prisma#a -> e:s.prisma#b many-to-many null",
    ]);
  });

  it("una clave compuesta que también es ajena y 20 campos como mucho", () => {
    const fields = Array.from({ length: 23 }, (_, i) => field(`c${i}`, "int", i === 0));
    const [node] = draw([entity("s.sql", "a", fields, [to("a", ["c0"])])]).nodes;

    expect(node?.rows).toHaveLength(21);
    expect(node?.rows[0]).toBe("c0: int · PK, FK");
    expect(node?.rows[20]).toBe("y 3 más");
  });

  it("un tipo larguísimo se corta y la marca se ve", () => {
    const [node] = draw([entity("s.sql", "a", [field("x", "y".repeat(200), true)])]).nodes;

    expect(node?.rows[0]).toMatch(/^x: y+… · PK$/);
    expect(node?.rows[0]?.length).toBeLessThanOrEqual(90);
  });

  it("R11: cada relación llega a la tabla de su esquema", () => {
    const schema = (path: string, other: string) => [
      entity(path, "user"),
      entity(other, "post", [field("u")], [to("user", ["u"])]),
    ];
    const graph = draw([
      ...schema("a/migrations/1/m.sql", "a/migrations/2/m.sql"),
      ...schema("b/s.sql", "b/s.sql"),
      ...schema("b/s.prisma", "b/s.prisma"),
    ]);

    expect(lines(graph)).toEqual([
      "e:a/migrations/2/m.sql#post -> e:a/migrations/1/m.sql#user one-to-many u",
      "e:b/s.prisma#post -> e:b/s.prisma#user one-to-many u",
      "e:b/s.sql#post -> e:b/s.sql#user one-to-many u",
    ]);
    expect(graph.groups.map(({ id }) => id)).toEqual(["g:a/migrations", "g:b"]);
  });

  it("carpeta y pruebas filtran, como en los demás", () => {
    const entities = [entity("a/s.sql", "a"), entity("b/s.sql", "b"), entity("tests/s.sql", "t")];
    const withTest = model(entities);
    withTest.files = [
      {
        path: "tests/s.sql",
        size: 1,
        hash: null,
        role: "schema",
        language: null,
        isTest: true,
        status: { kind: "analyzed" },
      },
    ];
    const request = { kind: "entities", groups: new Map(), folder: null, tests: false } as const;

    expect(buildDiagram(withTest, request).nodes.map(({ label }) => label)).toEqual(["a", "b"]);
    expect(buildDiagram(withTest, { ...request, tests: true }).nodes).toHaveLength(3);
    expect(draw(entities, { folder: "b" }).nodes.map(({ label }) => label)).toEqual(["b"]);
  });

  it("no depende del orden del modelo", () => {
    const entities = [
      entity("b/s.sql", "z", [], [to("y", ["n"]), to("y", ["m"])]),
      entity("b/s.sql", "y"),
      entity("a/s.sql", "x"),
    ];

    expect(draw([...entities].reverse())).toEqual(draw(entities));
  });

  it("R14: con más de 150 se agrupa por carpeta", () => {
    const entities = Array.from({ length: 160 }, (_, i) =>
      entity(i < 100 ? "a/s.sql" : "b/s.sql", `t${i}`),
    );
    const graph = draw(entities);

    expect(graph.nodes).toHaveLength(61);
    expect(graph.groups).toContainEqual({ id: "g:a", label: "a", collapsed: true });
    expect(graph.omitted).toEqual({ nodes: 100, edges: 0 });
  });

  it("R14: y si no basta, quedan las más conectadas", () => {
    const entities = Array.from({ length: 200 }, (_, i) =>
      entity("s.sql", `t${i}`, [field("x")], i >= 198 ? [to(`t${i - 198}`, ["x"])] : []),
    );
    const graph = draw(entities);
    const labels = graph.nodes.map(({ label }) => label);

    expect(graph.nodes).toHaveLength(150);
    expect(labels).toEqual(expect.arrayContaining(["t198", "t199", "t0", "t1"]));
    expect(graph.edges).toHaveLength(2);
    expect(graph.omitted).toEqual({ nodes: 50, edges: 0 });
  });

  it("un grupo cerrado esconde sus líneas y las cuenta", () => {
    const entities = [
      entity("a/s.sql", "a", [field("x"), field("y")], [to("b", ["x"]), to("b", ["y"])]),
      entity("a/s.sql", "b"),
      entity("s.sql", "c"),
    ];
    const closed = draw(entities, { groups: new Map([["g:a", "closed"]]) });

    expect(closed.nodes.map(({ id, weight }) => [id, weight])).toEqual([
      ["e:s.sql#c", 1],
      ["g:a", 2],
    ]);
    expect(closed.edges).toEqual([]);
    expect(closed.omitted).toEqual({ nodes: 2, edges: 2 });
  });
});
