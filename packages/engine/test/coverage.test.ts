// R14 a R18 de la 1.5, con modelos escritos a mano.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type DocComment,
  type Endpoint,
  type FileRecord,
  type ModuleNode,
  measureCoverage,
  moduleId,
  type ProjectModel,
  type Relation,
  type SymbolNode,
} from "../src";

const span = {
  startLine: 1,
  startColumn: 0,
  endLine: 1,
  endColumn: 1,
  startOffset: 0,
  endOffset: 1,
};

const doc = (change: Partial<DocComment> = {}): DocComment => ({
  format: "jsdoc",
  summary: "Hace algo.",
  description: "",
  params: [],
  returns: null,
  throws: [],
  examples: [],
  deprecated: null,
  tags: [],
  span,
  ...change,
});

const callable = (complexity: number) => ({
  parameters: [],
  returnType: null,
  throws: [],
  complexity,
  lineCount: 1,
});

/** `a.ts#f`, exportada, sin comentario y en la posición `at`. */
function symbol(name: string, change: Partial<SymbolNode> & { at?: number; path?: string } = {}) {
  const { at = 0, path = "a.ts", ...rest } = change;
  return {
    id: `s:${path}#${name}~0`,
    moduleId: moduleId(path),
    parentId: null,
    kind: "function",
    name,
    qualifiedName: name,
    language: "typescript",
    visibility: "public",
    exported: true,
    modifiers: [],
    decorators: [],
    signature: name,
    typeParameters: [],
    callable: callable(1),
    valueType: null,
    doc: null,
    span: { ...span, startOffset: at, endOffset: at + 1 },
    nameSpan: span,
    bodyHash: "",
    ...rest,
  } satisfies SymbolNode as SymbolNode;
}

type Model = Pick<ProjectModel, "files" | "modules" | "symbols" | "relations" | "endpoints">;

function model(symbols: SymbolNode[], extra: Partial<Model> = {}, tests: string[] = []): Model {
  const paths = [...new Set([...symbols.map((s) => s.moduleId.slice(2)), ...tests])];
  return {
    files: paths.map(
      (path): FileRecord => ({
        path,
        size: 0,
        hash: null,
        role: "source",
        language: "typescript",
        isTest: tests.includes(path),
        status: { kind: "analyzed" },
      }),
    ),
    modules: paths.map(
      (path): ModuleNode => ({
        id: moduleId(path),
        path,
        language: "typescript",
        name: path,
        namespace: null,
        doc: null,
        symbolIds: [],
        exports: [],
        lineCount: 1,
      }),
    ),
    symbols,
    relations: [],
    endpoints: [],
    ...extra,
  };
}

const endpoint = (handlerId: string | null): Endpoint => ({
  method: "GET",
  path: "/x",
  rawPath: "/x",
  framework: "express",
  handlerId,
  confidence: "exact",
  at: { path: "a.ts", span },
});

const call = (to: string, change: Partial<Relation> = {}): Relation => ({
  kind: "calls",
  from: moduleId("a.ts"),
  targets: [{ kind: "symbol", id: to }],
  confidence: "exact",
  at: { path: "a.ts", span },
  ...change,
});

const counted = (input: Model) => measureCoverage(input).missing.map((item) => item.symbolId);

describe("R14: qué cuenta", () => {
  it("lo exportado y lo que atiende un endpoint", () => {
    const own = symbol("own", { exported: false });
    const handler = symbol("handler", { exported: false });
    const input = model([symbol("a", { at: 10 }), own, handler], {
      endpoints: [endpoint(handler.id)],
    });
    expect(counted(input)).toEqual(["s:a.ts#handler~0", "s:a.ts#a~0"]);
  });

  it.each(["enum-member", "property", "field", "constructor", "namespace"] as const)(
    "no cuenta un `%s`",
    (kind) => {
      expect(measureCoverage(model([symbol("a", { kind })])).total).toBe(0);
    },
  );

  it.each(["internal", "hidden", "ignore", "private"])("ni lo marcado con `@%s`", (name) => {
    const marked = symbol("a", { doc: doc({ tags: [{ name, text: "" }] }) });
    expect(measureCoverage(model([marked])).total).toBe(0);
  });

  it("ni lo de un archivo de prueba", () => {
    const input = model([symbol("a", { path: "a.test.ts" })], {}, ["a.test.ts"]);
    expect(measureCoverage(input)).toEqual({ documented: 0, total: 0, byModule: [], missing: [] });
  });
});

describe("R15: sobrecargas y qué es estar documentado", () => {
  it("son una sola cosa, documentada si alguna lo está", () => {
    const second = { ...symbol("f", { at: 10, doc: doc() }), id: "s:a.ts#f~1" };
    const report = measureCoverage(model([symbol("f"), second]));
    expect([report.documented, report.total, report.missing]).toEqual([1, 1, []]);
  });

  it("uno `static` y otro que no lo es son dos", () => {
    const one = symbol("A.m", { kind: "method" });
    const two = { ...symbol("A.m", { kind: "method", modifiers: ["static"] }), id: "s:a.ts#A.m~1" };
    expect(measureCoverage(model([one, two])).total).toBe(2);
  });

  it.each([
    ["resumen", doc(), 1],
    ["descripción", doc({ summary: "", description: "Más." }), 1],
    ["`@inheritDoc`", doc({ summary: "", tags: [{ name: "inheritDoc", text: "" }] }), 1],
    ["solo etiquetas", doc({ summary: "", tags: [{ name: "since", text: "1" }] }), 0],
  ])("con %s", (_, written, documented) => {
    expect(measureCoverage(model([symbol("a", { doc: written })])).documented).toBe(documented);
  });
});

describe("R16 y R17: importancia y motivos", () => {
  it("3 por exportado, 3 por endpoint, llamadas y complejidad, con un decimal", () => {
    const a = symbol("a", { callable: callable(13) });
    const relations = [
      call(a.id),
      call(a.id, { kind: "instantiates" }),
      call(a.id, { confidence: "inferred" }),
      // Ni las dudosas, ni las de una prueba, ni las que no son llamadas.
      call(a.id, { confidence: "ambiguous" }),
      call(a.id, { at: { path: "a.test.ts", span } }),
      call(a.id, { kind: "extends" }),
    ];
    const input = model([a], { relations, endpoints: [endpoint(a.id)] }, ["a.test.ts"]);
    expect(measureCoverage(input).missing).toEqual([
      { symbolId: a.id, importance: 8.8, reasons: ["exported", "endpoint", "called", "complex"] },
    ]);
  });

  it("las llamadas cuentan hasta 10 y la complejidad hasta 20", () => {
    const a = symbol("a", { callable: callable(99) });
    const relations = Array.from({ length: 30 }, () => call(a.id));
    expect(measureCoverage(model([a], { relations })).missing[0]?.importance).toBe(10);
  });

  it("sin `callable` no hay complejidad", () => {
    const a = symbol("a", { kind: "interface", callable: null });
    expect(measureCoverage(model([a])).missing).toEqual([
      { symbolId: a.id, importance: 3, reasons: ["exported"] },
    ]);
  });
});

describe("R18: orden y sumas", () => {
  it("de más a menos importancia; a igualdad, por ruta y posición", () => {
    const input = model([
      symbol("z", { path: "b.ts" }),
      symbol("y", { at: 20 }),
      symbol("x", { at: 10 }),
      symbol("big", { path: "c.ts", callable: callable(15) }),
    ]);
    expect(counted(input)).toEqual(["s:c.ts#big~0", "s:a.ts#x~0", "s:a.ts#y~0", "s:b.ts#z~0"]);
  });

  it("las sumas cuadran", async () => {
    const written = fc.record({
      path: fc.constantFrom("a.ts", "b.ts", "c.test.ts"),
      exported: fc.boolean(),
      documented: fc.boolean(),
      complexity: fc.integer({ min: 1, max: 30 }),
    });
    await fc.assert(
      fc.property(fc.array(written, { maxLength: 30 }), (items) => {
        const symbols = items.map(({ path, exported, documented, complexity }, i) =>
          symbol(`f${i}`, {
            path,
            at: i,
            exported,
            doc: documented ? doc() : null,
            callable: callable(complexity),
          }),
        );
        const report = measureCoverage(model(symbols, {}, ["c.test.ts"]));
        const sum = (of: "documented" | "total") =>
          report.byModule.reduce((all, module) => all + module[of], 0);
        expect(sum("total")).toBe(report.total);
        expect(sum("documented")).toBe(report.documented);
        expect(report.missing).toHaveLength(report.total - report.documented);
        expect(report.byModule.every(({ total }) => total > 0)).toBe(true);
        const order = report.missing.map(({ importance }) => importance);
        expect(order).toEqual([...order].sort((a, b) => b - a));
      }),
    );
  });
});

describe("R14: lo oculto oculta sus miembros", () => {
  it.each(["internal", "hidden", "ignore", "private"])("`@%s` en una clase", (name) => {
    const type = symbol("A", { kind: "class", doc: doc({ tags: [{ name, text: "" }] }) });
    const method = symbol("A.m", { kind: "method", parentId: type.id, at: 10 });
    const inner = symbol("A.m.f", { parentId: method.id, at: 20 });
    // Los hijos pueden llegar antes que sus padres.
    expect(measureCoverage(model([inner, method, type])).total).toBe(0);
  });

  it("unos padres en círculo terminan", () => {
    const one = symbol("A", { at: 0 });
    const two = symbol("B", { at: 10, parentId: one.id });
    expect(measureCoverage(model([{ ...one, parentId: two.id }, two])).total).toBe(2);
  });
});
