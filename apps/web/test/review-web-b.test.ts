// @vitest-environment happy-dom
/** Fallos del repaso (3.9) de textos, referencia y buscador. Cada prueba lleva el número del suyo. */
import {
  analyzeProject,
  buildDiagram,
  buildReference,
  createCodeParser,
  createSectionRenderer,
  type DiagramGraph,
  type DiagramRequest,
  languageAdapters,
  layoutDiagram,
  openInput,
  type StoredProject,
} from "@glosa/engine";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { ReferenceHome } from "../src/components/reference/home";
import { ModuleView } from "../src/components/reference/module";
import { SymbolView } from "../src/components/reference/symbol";
import { SafeMarkdown } from "../src/components/safe-markdown";
import { Coverage } from "../src/components/screens/coverage";
import { DiagramCanvas } from "../src/features/diagrams/canvas/diagram-canvas";
import { DiagramTable } from "../src/features/diagrams/diagram-table";
import { bareOf, emptyOf } from "../src/features/diagrams/empty";
import { loadFunctions } from "../src/features/diagrams/functions";
import type { Params } from "../src/features/diagrams/params";
import { DEFAULT_CHOICES, requestFor } from "../src/features/diagrams/session";
import { indexReference, type ReferenceData } from "../src/project/reference";
import { createProjectStore } from "../src/project/store";
import { summarizeModel } from "../src/project/summary";
import { buildSearchIndex, searchDocuments } from "../src/search";
import type { ProjectStorage } from "../src/storage/projects";
import { diagramTexts } from "../src/texts/es-diagrams";
import { exportTexts } from "../src/texts/es-export";
import { privacyTexts } from "../src/texts/es-privacy";
import { analysisTexts, limitTexts, reviewTexts, summaryTexts } from "../src/texts/es-project";
import { codeTexts } from "../src/texts/es-reference";
import { createHandler, sha256 } from "../src/worker/handler";
import type { Supervisor } from "../src/worker/supervisor";

afterEach(cleanup);

async function analyze(files: Record<string, string>) {
  const opened = await openInput(
    {
      kind: "files",
      origin: { kind: "folder", folderName: "demo" },
      files: Object.entries(files).map(([path, text]) => ({ path, data: new Blob([text]) })),
      omittedFolders: [],
    },
    languageAdapters,
  );
  if (!opened.ok) throw new Error(opened.code);
  const result = await analyzeProject({
    input: opened.project,
    overrides: [],
    avoid: { files: [], grammars: [] },
    parser: createCodeParser(nodeHost),
    hash: sha256,
    now: () => 0,
    signal: { aborted: false },
    onProgress: () => {},
  });
  if (result.status !== "done") throw new Error(result.status);
  const { project } = result;
  const reference = buildReference(project.model);
  const section = createSectionRenderer(project.model, reference);
  return { project, data: indexReference(project, reference, section) };
}

type Analyzed = Awaited<ReturnType<typeof analyze>>;

function entryOf(data: ReferenceData, name: string) {
  const found = [...data.symbols.values()].find(
    ({ symbol }) => symbol.declarations[0]?.qualifiedName === name,
  );
  if (!found) throw new Error(name);
  return found;
}

const showSymbol = ({ project, data }: Analyzed, name: string) =>
  render(createElement(SymbolView, { project, data, entry: entryOf(data, name) }));

function showModule({ project, data }: Analyzed, path: string) {
  const file = data.files.get(path);
  if (!file) throw new Error(path);
  return render(createElement(ModuleView, { project, data, file, line: null }));
}

const page = () => document.body.textContent ?? "";
const section = (name: string) =>
  screen.queryByRole("heading", { level: 2, name })?.closest("section")?.textContent ?? "";

/** El modelo con un archivo de código que no se ha podido leer. */
function withFailed({ project }: Analyzed, path: string): StoredProject {
  const files = project.model.files.map((file) =>
    file.path === path
      ? { ...file, status: { kind: "failed" as const, reason: "timeout" as const } }
      : file,
  );
  return { ...project, model: { ...project.model, files } };
}

const truncated = ({ project }: Analyzed): StoredProject => ({
  ...project,
  model: {
    ...project.model,
    diagnostics: [
      { severity: "warning", code: "limit-reached", params: { limit: "total-time" }, at: null },
    ],
  },
});

const params = (changed: Partial<Params> = {}): Params => ({
  kind: "dependencies",
  folder: null,
  symbol: null,
  depth: 2,
  direction: "both",
  ignored: [],
  ...changed,
});

const graphOf = (project: StoredProject, asked: Params) =>
  buildDiagram(project.model, requestFor(asked, DEFAULT_CHOICES) as DiagramRequest);

const tableOf = (graph: DiagramGraph) =>
  render(createElement(DiagramTable, { graph, onOpen: () => {} }));

describe("review 3.9: what is claimed", () => {
  it("1: the reference says the result is partial when time ran out", async () => {
    const analyzed = await analyze({ "a.ts": "export const a = 1;\n" });
    const project = truncated(analyzed);
    const data = indexReference(project, buildReference(project.model));
    render(createElement(ReferenceHome, { data }));
    expect(page()).toContain("Resultado parcial");
  });

  it("32: an empty diagram says how many files have not been read", async () => {
    const analyzed = await analyze({
      "a.ts": "export const a = 1;\n",
      "b.ts": "export const b = 2;\n",
    });
    const project = withFailed(analyzed, "b.ts");
    for (const kind of ["dependencies", "classes"] as const) {
      const asked = params({ kind });
      const graph = graphOf(project, asked);
      const said =
        graph.nodes.length === 0
          ? emptyOf(project.model, asked, DEFAULT_CHOICES)
          : bareOf(project.model, asked, DEFAULT_CHOICES, graph);
      expect(said?.note, kind).toContain("1 archivo de código no se ha podido leer");
    }
    // Con todo leído no hay nada que avisar.
    const whole = params();
    const graph = graphOf(analyzed.project, whole);
    expect(bareOf(analyzed.project.model, whole, DEFAULT_CHOICES, graph)?.note).toBeUndefined();
  });

  it("69: coverage with an unread file does not say that everything is documented", async () => {
    const analyzed = await analyze({
      "a.ts": "/** A. */\nexport const a = 1;\n",
      "b.ts": "export const b = 2;\n",
    });
    const project = withFailed(analyzed, "b.ts");
    // Como sale del motor: lo de `b` no se cuenta.
    project.model.coverage = {
      documented: 1,
      total: 1,
      byModule: project.model.coverage.byModule.slice(0, 1),
      missing: [],
    };
    render(createElement(Coverage, { project }));
    expect(page()).toContain("1 archivo de código no se ha podido leer");
    expect(screen.queryByText("Todo lo público está documentado")).toBeNull();
    expect(page()).toContain("Todo lo público de lo que se ha leído está documentado");
  });

  it("73: a module that imports a JSON is not said to import nothing", async () => {
    const analyzed = await analyze({
      "a.ts": 'import data from "./data.json";\nimport "./style.css";\nexport const a = data;\n',
      "data.json": "{}\n",
      "style.css": "a {}\n",
    });
    showModule(analyzed, "a.ts");
    expect(section("Importa")).not.toContain("No importa nada");
    expect(section("Importa")).toContain("JSON");
  });

  it("74: a lone function only claims the direct calls", async () => {
    const analyzed = await analyze({
      "a.ts": "export function f() {}\nexport const list = [1].map(f);\n",
    });
    const { model } = analyzed.project;
    const symbol = model.symbols.find(({ name }) => name === "f")?.id as string;
    for (const direction of ["both", "callers", "callees"] as const) {
      const asked = params({ kind: "calls", symbol, direction });
      const found = bareOf(model, asked, DEFAULT_CHOICES, graphOf(analyzed.project, asked));
      expect(found?.text, direction).toMatch(/llamada directa|directamente/);
      expect(found?.note, direction).toContain("como valor");
    }
  });

  it("75: the two texts about possible calls are true when nothing is listed", () => {
    expect(diagramTexts.ambiguous.calls).not.toContain("no mira los tipos");
    expect(limitTexts["call-targets"]).not.toContain("no se listan todos");
    expect(limitTexts["call-targets"]).toContain("no se lista ninguno");
  });

  it("76: with members left out, it does not say that nothing is hidden", async () => {
    const methods = Array.from({ length: 20 }, (_, at) => `  m${at}() {}`).join("\n");
    const analyzed = await analyze({ "a.ts": `export class A {\n${methods}\n}\n` });
    const asked = params({ kind: "classes" });
    const graph = graphOf(analyzed.project, asked);
    expect(graph.nodes[0]?.rows.at(-1)).toMatch(/^y \d+ más$/);
    expect(diagramTexts.nothingHidden).not.toContain("Nada se oculta");
    expect(diagramTexts.nothingHidden).toMatch(/cajas? ni líneas?/);
  });

  it("77: the touch help only promises documentation when a box leads to it", () => {
    const node = { rows: [], groupId: null, weight: 1, path: null };
    const help = (ref: string | null) => {
      const graph: DiagramGraph = {
        kind: "entities",
        nodes: [{ ...node, id: "a", label: "A", type: "entity", ref }],
        groups: [],
        edges: [],
        omitted: { nodes: 0, edges: 0 },
      };
      render(
        createElement(DiagramCanvas, {
          graph,
          layout: layoutDiagram(graph),
          label: "Diagrama",
          onOpen: () => {},
          onToggleGroup: () => {},
        }),
      );
      const found = page();
      cleanup();
      return found;
    };
    expect(help(null)).toContain("Con un dedo se desplaza la página");
    expect(help(null)).not.toContain("Toca una caja");
    expect(help("a")).toContain("Toca una caja para ver su documentación");
  });

  it("79: the cut of the notes does not speak of the first lines", async () => {
    const calls = Array.from({ length: 30 }, (_, at) => `  g${at}();`).join("\n");
    const made = Array.from({ length: 30 }, (_, at) => `function g${at}() {}`).join("\n");
    const filler = "\n".repeat(70);
    const analyzed = await analyze({
      "a.ts": `${made}\n${filler}export function f() {\n${calls}\n}\n`,
    });
    showSymbol(analyzed, "f");
    expect(page()).not.toContain("las primeras 24 líneas");
    expect(page()).toContain("Solo se anotan 24 sitios: hay más llamadas o errores sin nota.");
  });

  it("80: privacy says what stays in the browser history", () => {
    const said = privacyTexts.stays.body.join(" ");
    expect(said).toContain("historial");
    expect(said).toContain("Si el navegador sincroniza el historial, viajan con él a tu cuenta.");
    expect(said).toContain("«Borrar todo» no las quita");
  });

  it("136: the table calls a deduced relation possible", async () => {
    const analyzed = await analyze({
      "a.ts":
        "export class Repo {\n  save() {}\n}\nexport function run(repo: any) {\n  repo.save();\n}\n",
    });
    const run = analyzed.project.model.symbols.find(({ name }) => name === "run")?.id as string;
    const graph = graphOf(analyzed.project, params({ kind: "calls", symbol: run }));
    expect(graph.edges.map(({ confidence }) => confidence)).toEqual(["inferred"]);
    tableOf(graph);
    expect(page()).toContain("Certeza Posible");
    expect(page()).not.toContain("Segura");
    cleanup();
    tableOf({ ...graph, edges: graph.edges.map((edge) => ({ ...edge, confidence: "exact" })) });
    expect(page()).toContain("Certeza Segura");
  });

  it("148: a module marks the imports that are only possible", async () => {
    const analyzed = await analyze({
      "a.ts": 'import "./b";\n',
      "b.ts": "export const b = 1;\n",
    });
    const mark = (path: string, key: "imports" | "importedBy") => {
      const module = analyzed.data.files.get(path)?.module;
      module?.[key].forEach((link) => {
        link.confidence = "ambiguous";
      });
    };
    showModule(analyzed, "a.ts");
    expect(section("Importa")).not.toContain("posible");
    cleanup();
    mark("a.ts", "imports");
    mark("b.ts", "importedBy");
    showModule(analyzed, "a.ts");
    expect(section("Importa")).toContain("posible");
    cleanup();
    showModule(analyzed, "b.ts");
    expect(section("Lo importan")).toContain("posible");
  });
});

describe("review 3.9: names and plurals", () => {
  it("2: column names in the table and code in the preview are not translated", async () => {
    tableOf({
      kind: "entities",
      nodes: ["a", "b"].map((id) => ({
        id,
        label: id,
        rows: [],
        groupId: null,
        ref: null,
        weight: 1,
        type: "entity" as const,
        path: null,
      })),
      groups: [],
      edges: [
        {
          id: "e",
          from: "a",
          to: "b",
          kind: "one-to-many",
          confidence: "exact",
          inCycle: false,
          weight: 1,
          label: "owner_id",
        },
      ],
      omitted: { nodes: 0, edges: 0 },
    });
    expect(screen.getByText("owner_id").closest("[translate]")?.getAttribute("translate")).toBe(
      "no",
    );
    cleanup();
    render(createElement(SafeMarkdown, { source: "Usa `runIt()`:\n\n```\nnpm start\n```\n" }));
    for (const text of ["runIt()", "npm start"]) {
      const found = await screen.findByText(text);
      expect(found.closest("[translate]")?.getAttribute("translate"), text).toBe("no");
    }
  });

  it("33: every text agrees with one", () => {
    expect(reviewTexts.omitted(1, "1 carpeta")).toBe(
      "Además, hay 1 carpeta que no se ha recorrido.",
    );
    expect(reviewTexts.omitted(2, "2 carpetas")).toContain("que no se han recorrido");
    expect(summaryTexts.documented(100, "1", "1")).toBe(
      "100 % documentado: 1 de 1 símbolo público.",
    );
    expect(diagramTexts.box("A", "", 1, 1, false)).toBe("A. Entra 1, sale 1.");
    expect(diagramTexts.box("A", "", 0, 2, false)).toBe("A. Entran 0, salen 2.");
    expect(diagramTexts.hidden(1, 1)).toBe("Se ocultan 1 caja y 1 línea.");
    expect(diagramTexts.hidden(1, 5)).toBe("Se ocultan 1 caja y 5 líneas.");
    expect(diagramTexts.hidden(1, 0)).toBe("Se oculta 1 caja.");
    expect(diagramTexts.hidden(0, 1)).toBe("Se oculta 1 línea.");
    expect(diagramTexts.hidden(3, 1)).toBe("Se ocultan 3 cajas y 1 línea.");
    expect(codeTexts.cut(1)).toContain("falta 1 carácter");
    expect(codeTexts.cut(2)).toContain("faltan 2 caracteres");
    expect(analysisTexts.count("0", "1")).toBe("0 de 1 archivo.");
    expect(analysisTexts.count("0", "2")).toBe("0 de 2 archivos.");
    expect(exportTexts.count("0", "1")).toBe("0 de 1 archivo.");
  });

  it("8: kinds in masculine agree on screen", async () => {
    const source = `export class Box {
  static size = 1;
  static async open() { Box.close(); }
  static close() {}
}
export function shut() {}
export function all() { shut(); Box.open(); }
`;
    const analyzed = await analyze({ "a.ts": source });
    showSymbol(analyzed, "Box.open");
    expect(page()).toContain("Método, exportado, estático, asíncrono");
    expect(screen.queryByRole("heading", { name: "Quién lo llama" })).not.toBeNull();
    cleanup();
    showSymbol(analyzed, "shut");
    expect(page()).toContain("Función, exportada");
    expect(screen.queryByRole("heading", { name: "Quién la llama" })).not.toBeNull();
    cleanup();
    showSymbol(analyzed, "Box");
    expect(section("Miembros")).toContain("Campo, exportado");
    expect(section("Miembros")).toContain("Método, exportado");
    cleanup();
    render(createElement(Coverage, { project: analyzed.project }));
    expect(page()).not.toContain("la llaman");
    expect(page()).toContain("se llama desde otras partes");
  });
});

describe("review 3.9: overloads and comments", () => {
  it("41: what is copied is what the zip carries, after indexing the reference", async () => {
    const analyzed = await analyze({
      "a.ts": `export class Box {
  constructor() {}
}
export function make() { return new Box(); }
`,
    });
    const { project, data } = analyzed;
    const zip = createSectionRenderer(project.model);
    const box = entryOf(data, "Box");
    const id = box.symbol.declarations[0]?.id as string;
    const builder = box.symbol.children[0]?.declarations[0]?.id as string;
    for (const asked of [{ symbol: builder }, { symbol: id }, { module: "a.ts" }]) {
      expect(data.section(asked)).toBe(zip(asked));
    }
    showSymbol(analyzed, "Box.constructor");
    expect(section("Quién instancia la clase")).toContain("make");
  });

  const OVERLOADS = `/** Abre por nombre. */
export function open(name: string): void;
/**
 * Abre por número.
 *
 * @deprecated usa el nombre
 * @example
 * open(1);
 * @throws {RangeError} si no está
 */
export function open(id: number): void;
/** @throws {RangeError} si no está */
export function open(key: unknown): void {}
`;

  it("42: each overload keeps its comment, its examples and its deprecation", async () => {
    showSymbol(await analyze({ "a.ts": OVERLOADS }), "open");
    expect(page()).toContain("Abre por nombre.");
    expect(page()).toContain("Abre por número.");
    expect(page()).toContain("Obsoleto: usa el nombre");
    expect(section("Ejemplos")).toContain("open(1);");
    expect(screen.getAllByText("si no está")).toHaveLength(1);
  });

  it("43: the card shows @remarks, and says what inherits its documentation", async () => {
    const analyzed = await analyze({
      "a.ts": `/**
 * @fileoverview
 * @remarks Detalle del módulo.
 */

/** Resumen.
 *
 * @remarks Detalle de la función.
 */
export function f() {}

export class Box {
  /** @inheritDoc */
  g() {}
}
`,
    });
    showSymbol(analyzed, "f");
    expect(page()).toContain("Detalle de la función.");
    cleanup();
    showModule(analyzed, "a.ts");
    expect(page()).toContain("Detalle del módulo.");
    cleanup();
    showSymbol(analyzed, "Box.g");
    expect(page()).toContain("Hereda la documentación (@inheritDoc).");
    expect(page()).not.toContain("Sin documentar");
    cleanup();
    showSymbol(analyzed, "Box");
    expect(section("Miembros")).toContain("Hereda la documentación (@inheritDoc).");
    expect(section("Miembros")).not.toContain("Sin documentar");
  });

  it("101: overloads far apart show each stretch and the true number of lines", async () => {
    const gap = Array.from({ length: 30 }, (_, at) => `  v${at} = ${at};`).join("\n");
    const analyzed = await analyze({
      "a.ts": `export class A {\n  f(a: string): void;\n${gap}\n  f(a: unknown) {}\n}\n`,
    });
    showSymbol(analyzed, "A.f");
    expect(page()).toContain("Línea 2");
    expect(page()).toContain("Línea 33");
    expect(page()).not.toContain("Líneas 2 a 33");
    expect(page()).toContain("2 líneas");
    expect(page()).not.toContain("32 líneas");
  });

  it("139: the search finds a summary that is not on the first overload", async () => {
    const analyzed = await analyze({
      "a.py": `from typing import overload


@overload
def f(a: int) -> None: ...


def f(a):
    """Zarandea el valor."""
`,
      "B.cs": `public class B {
  public void G(int a) {}
  /// <summary>Tritura el valor.</summary>
  public void G(string a) {}
}
`,
    });
    const { model } = analyzed.project;
    const found = await buildSearchIndex(searchDocuments(model));
    expect(found.search("zarandea").map(({ name }) => name)).toEqual(["f"]);
    expect(found.search("tritura").map(({ name }) => name)).toEqual(["B.G"]);
    const functions = await loadFunctions(analyzed.project, false);
    expect(functions.index.search("zarandea").map(({ name }) => name)).toEqual(["f"]);
  });

  it("4: a static method and an instance one with the same name are two results", async () => {
    const analyzed = await analyze({
      "a.ts": `export class Money {
  static of(a: number) {}
  of(a: string): void;
  of(a: unknown) {}
}
`,
    });
    const found = await buildSearchIndex(searchDocuments(analyzed.project.model));
    const hits = found.search("Money.of").filter(({ name }) => name === "Money.of");
    expect(hits).toHaveLength(2);
  });

  it("140: a module is found by its @fileoverview", async () => {
    const analyzed = await analyze({
      "a.ts": "/** @fileoverview Cuadra la contabilidad. */\n\nexport const a = 1;\n",
    });
    const { model } = analyzed.project;
    const found = await buildSearchIndex(searchDocuments(model, buildReference(model).modules));
    expect(found.search("contabilidad").map(({ path }) => path)).toEqual(["a.ts"]);
  });

  it("141: the summary counts overloads as one symbol, as the reference does", async () => {
    const analyzed = await analyze({ "a.ts": OVERLOADS });
    expect(analyzed.project.model.symbols).toHaveLength(3);
    expect(summarizeModel(analyzed.project.model).symbols).toBe(1);
  });

  it("147: a fenced example is shown without its fences", async () => {
    const analyzed = await analyze({
      "a.ts":
        "/**\n * F.\n *\n * @example\n * ```ts\n * f();\n * ```\n */\nexport function f() {}\n",
    });
    showSymbol(analyzed, "f");
    expect(section("Ejemplos")).toContain("f();");
    expect(section("Ejemplos")).not.toContain("```");
  });

  it("170: a cut summary does not break an emoji", async () => {
    const analyzed = await analyze({
      "a.ts": `/** ${"a".repeat(199)}\u{1F600} */\nexport function f() {}\n`,
    });
    const functions = await loadFunctions(analyzed.project, false);
    for (const summary of [
      ...searchDocuments(analyzed.project.model).map((hit) => hit.summary),
      ...functions.index.search("f").map((hit) => hit.summary),
    ]) {
      expect(summary.isWellFormed()).toBe(true);
    }
  });
});

/** Un almacén con un worker de mentira: cada análisis da un proyecto nuevo. */
function memory(save: ProjectStorage["save"]) {
  let next = 0;
  const supervisor = {
    open: () => Promise.resolve({ status: "done", inventory: {} }),
    analyze: () =>
      Promise.resolve({ status: "done", project: { model: {}, sources: [] }, restarts: 0 }),
    cancel: () => {},
    cancelExport: () => {},
    forgetDiagram: () => {},
    progress: () => ({ avoided: [] }),
  } as unknown as Supervisor;
  const storage = { newId: () => `id-${++next}`, save } as unknown as ProjectStorage;
  const store = createProjectStore(() => supervisor, storage);
  const open = () => store.open("zip", () => Promise.resolve({} as never));
  const analyzed = async () => {
    await open();
    await store.analyze();
    await vi.waitFor(() => expect(store.getSave()).not.toBe("saving"));
    return store.getOwner() as number;
  };
  return { store, open, analyzed };
}

const full = () => Promise.resolve({ ok: false as const, reason: "quota" as const });

describe("review 3.9: what is kept in memory", () => {
  it("L1: a review does not take the place of an analysis that was not saved", async () => {
    const { store, open, analyzed } = memory(full);
    const first = await analyzed();
    await open();
    await open();
    expect(store.holds(first)).toBe(true);
  });

  it("L1: nor does one that the disk gives back", async () => {
    let saves = 0;
    const { store, open, analyzed } = memory(() =>
      saves++ === 0 ? full() : Promise.resolve({ ok: true }),
    );
    const first = await analyzed();
    await analyzed();
    await open();
    expect(store.holds(first)).toBe(true);
  });

  it("L1: a download that fails puts nothing aside", async () => {
    const { store, analyzed } = memory(full);
    const first = await analyzed();
    await analyzed();
    await store.open("github", () => Promise.reject(new Error("sin red")));
    expect(store.holds(first)).toBe(true);
  });

  it("L4: with many files gone, they stop being tried again and again", async () => {
    let reads = 0;
    const gone = {
      size: 6,
      arrayBuffer: () => {
        reads += 1;
        return Promise.reject(new DOMException("no está", "NotFoundError"));
      },
    };
    const handle = createHandler({
      parser: createCodeParser(nodeHost),
      post: () => {},
      now: () => 0,
      hash: sha256,
    });
    await handle({
      type: "inventory",
      jobId: "1:1",
      input: {
        kind: "files",
        origin: { kind: "folder", folderName: "demo" },
        files: Array.from({ length: 100 }, (_, at) => ({ path: `d${at}/.gitignore`, data: gone })),
        omittedFolders: [],
      },
    });
    // Tres con sus 40 lecturas y las 97 siguientes con 14.
    expect(reads).toBeGreaterThanOrEqual(1400);
    expect(reads).toBeLessThan(1600);
  });
});
